package online.alisterbank.admin;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;

final class AdminUpdater {
    private static final long MAX_BYTES = 25L * 1024 * 1024;
    private final AdminActivity activity;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean cancelled;

    AdminUpdater(AdminActivity activity) { this.activity = activity; }

    void cancel() {
        cancelled = true;
        worker.shutdownNow();
    }

    void openInstaller(int build, String sha256, Runnable success, Runnable failure) {
        if (build <= BuildConfig.VERSION_CODE || !sha256.matches("[0-9a-f]{64}")) {
            failure.run();
            return;
        }
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            new android.app.AlertDialog.Builder(activity)
                .setTitle("Allow Alister Admin updates")
                .setMessage("Allow installs from Alister Admin in Android Settings. Then reopen the app and tap Update now.")
                .setPositiveButton("Open Settings", (dialog, which) -> activity.startActivity(new Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName()))))
                .setNegativeButton("Cancel", null)
                .show();
            success.run();
            return;
        }
        worker.submit(() -> {
            try {
                File apk = download(build, sha256);
                activity.runOnUiThread(() -> {
                    if (cancelled) return;
                    Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName() + ".receipts", apk);
                    Intent intent = new Intent(Intent.ACTION_VIEW)
                        .setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    try {
                        activity.startActivity(intent);
                        success.run();
                    } catch (android.content.ActivityNotFoundException e) {
                        failure.run();
                    }
                });
            } catch (Exception e) {
                if (!cancelled) activity.runOnUiThread(failure);
            }
        });
    }

    private File download(int build, String sha256) throws Exception {
        File directory = new File(activity.getCacheDir(), "updates");
        if (!directory.isDirectory() && !directory.mkdirs()) throw new IOException("Updates directory");
        File apk = new File(directory, "Alister-Admin-" + build + ".apk");
        File partial = File.createTempFile("alister-update-", ".tmp.apk", directory);
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        URL url = new URL(Panel.ORIGIN + "/admin/releases/" + apk.getName());
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(18000);
        try {
            if (connection.getResponseCode() != 200 || connection.getContentLengthLong() > MAX_BYTES) {
                throw new IOException("APK not available");
            }
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(partial)) {
                byte[] bytes = new byte[32768];
                long received = 0;
                for (int length; (length = in.read(bytes)) != -1;) {
                    received += length;
                    if (cancelled || received > MAX_BYTES) throw new IOException("Download stopped");
                    out.write(bytes, 0, length);
                    digest.update(bytes, 0, length);
                }
            }
            byte[] expected = new byte[32];
            for (int i = 0; i < expected.length; i++) {
                expected[i] = (byte) Integer.parseInt(sha256.substring(i * 2, i * 2 + 2), 16);
            }
            if (!MessageDigest.isEqual(digest.digest(), expected)) throw new SecurityException("APK checksum mismatch");

            PackageManager manager = activity.getPackageManager();
            int flag = PackageManager.GET_SIGNING_CERTIFICATES;
            PackageInfo archive = manager.getPackageArchiveInfo(partial.getAbsolutePath(), flag);
            PackageInfo installed = manager.getPackageInfo(activity.getPackageName(), flag);
            if (archive == null || !installed.packageName.equals(archive.packageName)
                    || archive.getLongVersionCode() != build || archive.signingInfo == null
                    || installed.signingInfo == null || !Arrays.equals(
                        archive.signingInfo.getApkContentsSigners(), installed.signingInfo.getApkContentsSigners())) {
                throw new SecurityException("APK package or signature mismatch");
            }
            if (!partial.renameTo(apk)) throw new IOException("Could not stage update");
            return apk;
        } finally {
            connection.disconnect();
            partial.delete();
        }
    }
}
