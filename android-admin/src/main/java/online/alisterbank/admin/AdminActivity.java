package online.alisterbank.admin;

import android.app.*;
import android.content.*;
import android.hardware.biometrics.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.FrameLayout;
import java.security.Signature;
import java.util.Arrays;
import java.util.concurrent.*;
import java.util.function.Consumer;

public final class AdminActivity extends Activity {
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private FrameLayout root;
    private PhoneKeys keys;
    private PinScreen pin;
    private char[] first;
    private Panel panel;
    private CancellationSignal auth;
    private AlertDialog dialog;
    private boolean active, verifying;
    private ValueCallback<Uri[]> picker;
    private Uri[] picked;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        Panel.cleanup(this);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setDecorFitsSystemWindows(false);
        root = new FrameLayout(this);
        root.setBackgroundColor(0xff101116);
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                    | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher()
            .registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::back);
        try {
            keys = new PhoneKeys(getSharedPreferences("device", MODE_PRIVATE));
            lock();
        } catch (Exception e) {
            new AlertDialog.Builder(this).setMessage("Android Keystore is unavailable. Restart your phone and try again.")
                .setPositiveButton("Close", (d,w) -> finish()).setCancelable(false).show();
        }
    }

    @Override protected void onStart() { super.onStart(); active = true; }
    @Override protected void onPause() {
        // A quick switch, including the translucent share sheet, can resume
        // without ever reaching onStop. Protect the panel immediately.
        if (keys != null && pin == null && !verifying) lock();
        super.onPause();
    }
    @Override protected void onStop() {
        active = false;
        if (keys != null) lock();
        super.onStop();
    }
    @Override protected void onDestroy() {
        if (panel != null) panel.destroy();
        worker.shutdown();
        super.onDestroy();
    }
    // Only pre-33 systems call this legacy entry point. Newer releases
    // use the predictive back callback registered in onCreate.
    @android.annotation.SuppressLint("GestureBackNavigation")
    @Override public void onBackPressed() { back(); }
    private void back() {
        if (pin != null) finish();
        else if (panel != null && panel.web.canGoBack()) panel.web.goBack();
        else lock();
    }

    private void wipeFirst() {
        if (first != null) Arrays.fill(first, (char)0);
        first = null;
    }
    void lock() {
        wipeFirst();
        if (auth != null) auth.cancel();
        auth = null;
        verifying = false;
        if (dialog != null) dialog.dismiss();
        root.removeAllViews();
        if (panel != null) {
            if (picker == null) { panel.destroy(); panel = null; }
            else panel.web.onPause();
        }
        pin = new PinScreen(this, keys.setup(), this::entered);
        root.addView(pin);
    }
    boolean unlocked(Panel source) {
        return active && pin == null && panel == source && !isFinishing();
    }

    private void entered(char[] code) {
        final PinScreen screen = pin;
        final boolean setup = keys.setup();
        if (setup && first == null) {
            first = code;
            pin.reset("Confirm your PIN", "");
            return;
        }
        boolean match = !setup || Arrays.equals(first, code);
        wipeFirst();
        if (!match || getSystemService(BiometricManager.class).canAuthenticate(
                BiometricManager.Authenticators.BIOMETRIC_STRONG) != BiometricManager.BIOMETRIC_SUCCESS) {
            Arrays.fill(code, (char)0);
            pin.reset(setup ? "Set your PIN" : "Enter your PIN", match
                    ? "Set up a strong biometric in Android Settings, then retry." : "PINs didn’t match. Try again.");
            return;
        }
        worker.execute(() -> {
            try {
                boolean ok = keys.unlock(code);
                // Check for invalidation even when opening read-only pages.
                if (ok) keys.signer(false);
                runOnUiThread(() -> {
                    if (pin != screen || !active) return;
                    if (!ok) {
                        long delay = (keys.remaining() + 999) / 1000;
                        pin.reset("Enter your PIN", delay > 0 ? "Try again in " + delay + " seconds." : "Incorrect PIN. Try again.");
                    } else if (!getSharedPreferences("device", MODE_PRIVATE).getBoolean("verified", false)) {
                        confirm("Verify this phone", proof -> {
                            try {
                                proof.update(keys.identity().getString("deviceId").getBytes(java.nio.charset.StandardCharsets.UTF_8));
                                proof.sign();
                                getSharedPreferences("device", MODE_PRIVATE).edit().putBoolean("verified", true).apply();
                                open();
                            } catch (Exception e) { lock(); }
                        }, this::lock);
                    } else open();
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    if (pin == screen) pin.reset("Enter your PIN", "Device key unavailable. Check biometrics and re-enroll this phone.");
                });
            } finally { Arrays.fill(code, (char)0); }
        });
    }
    private void open() {
        if (!active || isFinishing()) return;
        root.removeAllViews();
        pin = null;
        if (panel != null && picker != null) {
            root.addView(panel.web);
            panel.web.onResume();
            ValueCallback<Uri[]> callback = picker;
            picker = null;
            callback.onReceiveValue(picked);
            picked = null;
            return;
        }
        try {
            panel = new Panel(this, keys);
            root.addView(panel.web);
            panel.web.loadUrl(Panel.ORIGIN + "/admin");
        } catch (Exception e) { failed("Update Android System WebView in Google Play and retry."); }
    }
    void failed(String reason) {
        picker = null;
        picked = null;
        lock();
        pin.reset("Enter your PIN", reason);
    }

    void confirm(String title, Consumer<Signature> success, Runnable cancel) {
        if (verifying || !active) { cancel.run(); return; }
        verifying = true;
        CancellationSignal current = new CancellationSignal();
        auth = current;
        try {
            BiometricPrompt prompt = new BiometricPrompt.Builder(this).setTitle(title)
                .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                .setConfirmationRequired(true)
                .setNegativeButton("Cancel", getMainExecutor(), (d,w) -> retry(current,title,success,cancel)).build();
            prompt.authenticate(new BiometricPrompt.CryptoObject(keys.signer(false)), current,
                getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationError(int code, CharSequence message) {
                        retry(current, title, success, cancel);
                    }
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                        if (auth != current || !active) return;
                        auth = null;
                        verifying = false;
                        Signature verified = result.getCryptoObject() == null ? null : result.getCryptoObject().getSignature();
                        if (verified != null) success.accept(verified); else cancel.run();
                    }
                });
        } catch (Exception e) { retry(current, title, success, cancel); }
    }

    private void retry(CancellationSignal current,String title,Consumer<Signature> success,Runnable cancel) {
        if (auth != current || !active) return;
        auth = null;
        dialog = new AlertDialog.Builder(this).setTitle("Verification incomplete")
                .setMessage("No action was taken.")
                .setPositiveButton("Retry", (d,w) -> { verifying = false; confirm(title, success, cancel); })
                .setNegativeButton("Cancel", (d,w) -> { verifying = false; cancel.run(); })
                .setCancelable(false).show();
    }

    void pick(ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        if (picker != null) { callback.onReceiveValue(null); return; }
        picker = callback;
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*")
            .addCategory(Intent.CATEGORY_OPENABLE)
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
        try { startActivityForResult(intent, 44); }
        catch (ActivityNotFoundException e) { picker = null; callback.onReceiveValue(null); }
    }
    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request != 44 || picker == null) return;
        java.util.List<Uri> files = new java.util.ArrayList<>();
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                ClipData clip = data.getClipData();
                for (int i = 0; i < clip.getItemCount(); i++) files.add(clip.getItemAt(i).getUri());
            } else files.add(data.getData());
        }
        files.removeIf(u -> u == null || !"content".equals(u.getScheme())
                || (getPackageName() + ".receipts").equals(u.getAuthority()));
        picked = files.isEmpty() ? null : files.toArray(new Uri[0]);
        if (pin == null) {
            ValueCallback<Uri[]> callback = picker;
            picker = null;
            callback.onReceiveValue(picked);
            picked = null;
        }
    }
}
