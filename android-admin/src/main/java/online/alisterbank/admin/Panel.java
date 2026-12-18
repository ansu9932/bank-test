package online.alisterbank.admin;

import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.util.Base64;
import android.webkit.*;
import androidx.core.content.FileProvider;
import androidx.webkit.*;
import org.json.JSONObject;
import java.io.*;
import java.security.Signature;
import java.util.Collections;

final class Panel {
    static final String ORIGIN = "https://alisterbank.online";
    private final AdminActivity activity;
    private final PhoneKeys keys;
    final WebView web;
    private final AdminUpdater updater;

    static boolean admin(String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        String path = uri.getEncodedPath();
        return "https".equals(uri.getScheme()) && "alisterbank.online".equals(uri.getEncodedAuthority())
                && path != null && ("/admin".equals(path) || path.startsWith("/admin/"))
                && !path.contains("..") && !path.contains("%") && !path.contains("\\");
    }

    @android.annotation.SuppressLint("SetJavaScriptEnabled")
    Panel(AdminActivity owner, PhoneKeys keys) {
        activity = owner;
        this.keys = keys;
        updater = new AdminUpdater(owner);
        web = new WebView(owner);
        web.setBackgroundColor(0xff101116);
        WebSettings settings = web.getSettings();
        settings.setUserAgentString(settings.getUserAgentString() + " AlisterAdmin/2.0 AlisterAndroidBuild/" + BuildConfig.VERSION_CODE);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !req.isForMainFrame() || !admin(req.getUrl().toString());
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (!admin(url) && activity.unlocked(Panel.this)) activity.lock();
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
                if (req.isForMainFrame() && activity.unlocked(Panel.this))
                    activity.failed("Can’t reach the panel. Check your connection and retry.");
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result, FileChooserParams params) {
                if (!allowed()) return false;
                activity.pick(result, params);
                return true;
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "AlisterAndroid", Collections.singleton(ORIGIN),
                (view, message, origin, main, reply) -> {
                    if (!main || !ORIGIN.equals(origin.toString()) || !allowed()
                            || message.getType() != WebMessageCompat.TYPE_STRING) return;
                    receive(message.getData(), reply);
                });
        } else {
            web.destroy();
            throw new IllegalStateException();
        }
    }

    private boolean allowed() { return activity.unlocked(this) && admin(web.getUrl()); }
    void destroy() {
        updater.cancel();
        web.stopLoading();
        web.clearHistory();
        web.destroy();
        WebStorage.getInstance().deleteAllData();
        CookieManager.getInstance().removeAllCookies(null);
    }

    private void respond(JavaScriptReplyProxy channel, int id, Object value) {
        if (!allowed()) return;
        try {
            JSONObject response = new JSONObject().put("id", id);
            if (value == null) response.put("error", "Verification cancelled");
            else response.put("result", value);
            if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) channel.postMessage(response.toString());
        } catch (Exception ignored) { /* Frame no longer exists. */ }
    }

    private void receive(String json, JavaScriptReplyProxy channel) {
        if (json == null || json.length() > 4200000) return;
        final JSONObject request;
        final int id;
        try {
            request = new JSONObject(json);
            id = request.getInt("id");
        } catch (Exception e) { return; }
        Runnable reject = () -> respond(channel,id,null);
        try {
            String kind = request.getString("kind");
            switch (kind) {
                case "identity" -> respond(channel,id,keys.identity());
                case "lock" -> {
                    respond(channel,id,true);
                    web.post(() -> { if (allowed()) activity.lock(); });
                }
                case "login" -> respond(channel,id,sign(request, true, keys.signer(true)));
                case "action" -> {
                    // Reject invalid requests before displaying a system prompt.
                    payload(request, false, System.currentTimeMillis());
                    String label = request.getString("path").equals("/api/admin/test-face-id")
                            ? "Test biometrics" : "Approve admin change";
                    activity.confirm(label, proof -> {
                        if (!allowed()) return;
                        try { respond(channel,id,sign(request,false,proof)); }
                        catch (Exception e) { reject.run(); }
                    }, reject);
                }
                case "installUpdate" -> updater.openInstaller(
                        request.getInt("build"), request.getString("sha256"),
                        () -> respond(channel, id, true), reject);
                case "shareTransaction" -> {
                    String png = request.getString("png");
                    activity.confirm("Share transaction image", proof -> {
                        if (!allowed()) return;
                        try {
                            byte[] data = Base64.decode(png, Base64.NO_WRAP);
                            proof.update(data);
                            proof.sign();
                            share(data);
                            respond(channel,id,true);
                        } catch (Exception e) { reject.run(); }
                    }, reject);
                }
                default -> reject.run();
            }
        } catch (Exception e) { reject.run(); }
    }

    private byte[] payload(JSONObject request, boolean login, long stamp) throws Exception {
        return RequestProof.message(login, request.getString("method"), request.getString("path"),
                request.getString("session"), request.getString("body"), keys.identity().getString("deviceId"), stamp);
    }

    private JSONObject sign(JSONObject request, boolean login, Signature proof) throws Exception {
        long stamp = System.currentTimeMillis();
        proof.update(payload(request, login, stamp));
        return new JSONObject().put("time", Long.toString(stamp)).put("signature", PhoneKeys.encode(proof.sign()));
    }

    static void cleanup(Context context) {
        File[] files = new File(context.getCacheDir(), "summaries").listFiles();
        if (files != null) for (File file : files)
            if (file.lastModified() < System.currentTimeMillis() - 3600000) file.delete();
    }

    private void share(byte[] data) throws Exception {
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, opts);
        if (data.length > 3145728 || opts.outWidth != 1080 || opts.outHeight != 1248
                || !"image/png".equals(opts.outMimeType)) throw new SecurityException();
        Bitmap image = BitmapFactory.decodeByteArray(data, 0, data.length);
        if (image == null) throw new IOException();
        File dir = new File(activity.getCacheDir(), "summaries");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException();
        cleanup(activity);
        File file = File.createTempFile("Transaction-", ".png", dir);
        try (OutputStream out = new FileOutputStream(file)) {
            if (!image.compress(Bitmap.CompressFormat.PNG,100,out)) throw new IOException();
        } finally { image.recycle(); }
        Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".receipts", file);
        Intent send = new Intent(Intent.ACTION_SEND).setType("image/png")
            .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newUri(activity.getContentResolver(), "Transaction", uri));
        activity.startActivity(Intent.createChooser(send, "Share transaction"));
    }
}
