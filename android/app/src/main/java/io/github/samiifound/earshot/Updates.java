package io.github.samiifound.earshot;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Finds a newer release on GitHub, downloads its APK and hands it to Android to install. */
final class Updates {
    private static final String LATEST =
            "https://api.github.com/repos/samiifound/Earshot/releases/latest";
    private static final long CHECK_EVERY = 6 * 3600 * 1000;
    private static final int TIMEOUT = 15000;

    private final Context context;
    private final String version;
    private final Runnable onChange;
    private final Handler main = new Handler(Looper.getMainLooper());
    private long checkedAt = -CHECK_EVERY;
    private JSONObject found; // version, url, size and digest
    private Integer progress; // percent, while it downloads
    private boolean failed;

    Updates(Context context, String version, Runnable onChange) {
        this.context = context;
        this.version = version;
        this.onChange = onChange;
    }

    /** The version in a tag like v2.10.0, ready to compare. */
    static int[] numbers(String tag) {
        int[] numbers = new int[3];
        String[] parts = tag.replaceFirst("^\\D*", "").split("\\D+");
        for (int i = 0; i < Math.min(3, parts.length); i++) {
            if (!parts[i].isEmpty() && parts[i].length() < 7) numbers[i] = Integer.parseInt(parts[i]);
        }
        return numbers;
    }

    /** What to install from a release, or null if there is nothing newer in it. */
    static JSONObject newer(JSONObject release, String version) throws JSONException {
        int[] theirs = numbers(release.optString("tag_name"));
        int[] ours = numbers(version);
        int at = 0;
        while (at < 2 && theirs[at] == ours[at]) at++;
        JSONArray assets = release.optJSONArray("assets");
        if (theirs[at] <= ours[at] || assets == null) return null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            String url = asset.optString("browser_download_url");
            boolean isApp = asset.optString("name").toLowerCase(Locale.ROOT).endsWith(".apk");
            if (!isApp || !url.startsWith("https://github.com/")) continue;
            return new JSONObject()
                    .put("version", theirs[0] + "." + theirs[1] + "." + theirs[2])
                    .put("url", url).put("size", asset.optLong("size"))
                    .put("digest", asset.optString("digest"));
        }
        return null;
    }

    /** The newer version, or null. */
    String version() {
        return found == null ? null : found.optString("version");
    }

    JSONObject state() throws JSONException {
        return new JSONObject()
                .put("version", found == null ? JSONObject.NULL : found.get("version"))
                .put("size", found == null ? JSONObject.NULL : found.get("size"))
                .put("progress", progress == null ? JSONObject.NULL : progress)
                .put("failed", failed);
    }

    /** Call when the app opens or the earbuds connect. */
    void checkSometimes() {
        if (SystemClock.elapsedRealtime() - checkedAt >= CHECK_EVERY) check(null);
    }

    /** Asks GitHub. done hears false if there was no answer. */
    void check(final EarshotApp.Done done) {
        new Thread("update check") {
            @Override
            public void run() {
                JSONObject news = null;
                boolean answered = false;
                try {
                    HttpURLConnection connection = open(LATEST);
                    int code = connection.getResponseCode();
                    if (code == 200) {
                        news = newer(new JSONObject(read(connection)), version);
                    }
                    answered = code == 200 || code == 404; // 404: nothing has been released yet
                    connection.disconnect();
                } catch (IOException | JSONException e) {
                    Log.i("Earshot", "Couldn't look for an update: " + e.getMessage());
                }
                tell(news, answered, done);
            }
        }.start();
    }

    private void tell(final JSONObject news, final boolean answered, final EarshotApp.Done done) {
        main.post(new Runnable() {
            @Override
            public void run() {
                if (answered) {
                    checkedAt = SystemClock.elapsedRealtime();
                    found = news;
                    onChange.run();
                }
                if (done != null) done.done(answered);
            }
        });
    }

    private static HttpURLConnection open(String address) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(TIMEOUT);
        connection.setReadTimeout(TIMEOUT);
        connection.setRequestProperty("User-Agent", "Earshot");
        return connection;
    }

    private static String read(HttpURLConnection connection) throws IOException {
        ByteArrayOutputStream text = new ByteArrayOutputStream();
        try (InputStream in = connection.getInputStream()) {
            byte[] piece = new byte[8192];
            int count;
            while ((count = in.read(piece)) >= 0) text.write(piece, 0, count);
        }
        return text.toString(StandardCharsets.UTF_8.name());
    }

    /** Downloads the new version. Android then asks whether to install it. */
    void install() {
        if (found == null || progress != null) return;
        final JSONObject wanted = found;
        failed = false;
        show(0);
        new Thread("update") {
            @Override
            public void run() {
                boolean ok = false;
                try {
                    download(wanted);
                    ok = true;
                } catch (IOException | NoSuchAlgorithmException | RuntimeException e) {
                    Log.w("Earshot", "Couldn't update", e);
                }
                end(!ok);
            }
        }.start();
    }

    private void download(JSONObject wanted) throws IOException, NoSuchAlgorithmException {
        PackageInstaller installer = context.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(
                PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(context.getPackageName());
        int id = installer.createSession(params);
        boolean done = false;
        try (PackageInstaller.Session session = installer.openSession(id)) {
            copy(wanted, session);
            session.commit(PendingIntent.getBroadcast(context, id,
                    new Intent(context, UpdateReceiver.class), PendingIntent.FLAG_UPDATE_CURRENT
                            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                                    ? PendingIntent.FLAG_MUTABLE : 0)).getIntentSender());
            done = true;
        } finally {
            if (!done) installer.abandonSession(id);
        }
    }

    private void copy(JSONObject wanted, PackageInstaller.Session session)
            throws IOException, NoSuchAlgorithmException {
        long size = wanted.optLong("size");
        long written = 0;
        MessageDigest check = MessageDigest.getInstance("SHA-256");
        HttpURLConnection connection = open(wanted.optString("url"));
        try (InputStream in = connection.getInputStream();
                OutputStream out = session.openWrite("earshot", 0, size > 0 ? size : -1)) {
            byte[] piece = new byte[65536];
            int count;
            while ((count = in.read(piece)) >= 0) {
                out.write(piece, 0, count);
                check.update(piece, 0, count);
                written += count;
                if (size > 0) show((int) Math.min(99, written * 100 / size));
            }
            session.fsync(out);
        } finally {
            connection.disconnect();
        }
        if (size > 0 && written != size) throw new IOException("The download is incomplete");
        StringBuilder sum = new StringBuilder("sha256:");
        for (byte part : check.digest()) sum.append(String.format(Locale.ROOT, "%02x", part));
        String digest = wanted.optString("digest");
        if (digest.startsWith("sha256:") && !digest.equals(sum.toString())) {
            throw new IOException("The download is damaged");
        }
    }

    private void show(final int percent) {
        main.post(new Runnable() {
            @Override
            public void run() {
                if (progress != null && progress == percent) return;
                progress = percent;
                onChange.run();
            }
        });
    }

    private void end(final boolean hasFailed) {
        main.post(new Runnable() {
            @Override
            public void run() {
                progress = null;
                failed = hasFailed;
                onChange.run();
            }
        });
    }
}
