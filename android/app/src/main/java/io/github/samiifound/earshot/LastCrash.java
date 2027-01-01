package io.github.samiifound.earshot;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.util.Log;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.DateFormat;
import java.util.Date;

/** Remembers why the app stopped, so that it can be reported. Nothing is sent anywhere. */
final class LastCrash {
    private static final String TEXT = "crash";
    private static final String SEEN = "crash_seen_at";
    private static final String STARTING = "starting";
    private static final int LONGEST = 6000;
    private static final int LONGEST_TRACE = 2500;
    private static final int MOST_TO_READ = 4 << 20;
    private static final String IN_THE_SYSTEM = "reason " + 5; // ApplicationExitInfo.REASON_CRASH_NATIVE

    private LastCrash() {}

    /** Whether the app never got as far as a working screen last time, or never said so. */
    static boolean startFailed(SharedPreferences saved) {
        return saved.getBoolean(STARTING, true);
    }

    static void setStarting(SharedPreferences saved, boolean isStarting) {
        saved.edit().putBoolean(STARTING, isStarting).commit(); // at once: a crash may be next
    }

    /** Whether it happened in a part of Android, such as the one that draws in 3D. */
    static boolean isInTheSystem(String report) {
        return report.contains(IN_THE_SYSTEM);
    }

    /** Throws away what Android keeps to draw faster. It makes these again when it needs them. */
    static void clearDrawingCaches(Context context) {
        delete(context.getCodeCacheDir());
        delete(new File(context.getCacheDir(), "WebView"));
        delete(new File(context.getDataDir(), "app_webview/Default/GPUCache"));
    }

    private static void delete(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File each : inside) delete(each);
        if (!file.delete()) Log.i("Earshot", "Kept " + file);
    }

    static void write(SharedPreferences saved, Throwable error) {
        saved.edit().putString(TEXT, shorten(Log.getStackTraceString(error))).commit();
    }

    /** Writes down the error of a crash before Android closes the app. */
    static void watch(final SharedPreferences saved) {
        final Thread.UncaughtExceptionHandler system = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            @Override
            public void uncaughtException(Thread thread, Throwable error) {
                try {
                    write(saved, error);
                } finally {
                    if (system != null) system.uncaughtException(thread, error);
                }
            }
        });
    }

    private static String shorten(String text) {
        return text.length() > LONGEST ? text.substring(0, LONGEST) : text;
    }

    /** What to report about the last crash, or null if there was none since the last look. */
    static String report(Context context, SharedPreferences saved, String version) {
        String error = saved.getString(TEXT, "");
        String reason = "";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ActivityManager manager = context.getSystemService(ActivityManager.class);
            for (ApplicationExitInfo exit
                    : manager.getHistoricalProcessExitReasons(context.getPackageName(), 0, 8)) {
                boolean isCrash = exit.getReason() == ApplicationExitInfo.REASON_CRASH
                        || exit.getReason() == ApplicationExitInfo.REASON_CRASH_NATIVE
                        || exit.getReason() == ApplicationExitInfo.REASON_ANR
                        || exit.getReason() == ApplicationExitInfo.REASON_INITIALIZATION_FAILURE;
                if (!isCrash || exit.getTimestamp() <= saved.getLong(SEEN, 0)) continue;
                reason += DateFormat.getDateTimeInstance().format(new Date(exit.getTimestamp()))
                        + ", reason " + exit.getReason() + ": " + exit.getDescription() + "\n";
            }
        }
        if (error.isEmpty() && reason.isEmpty()) return null;
        return "Earshot " + version + ", Android " + Build.VERSION.RELEASE + ", "
                + Build.MANUFACTURER + " " + Build.MODEL + "\n" + reason + error;
    }

    /** What Android itself wrote down about the last crash. Takes a moment. */
    static String trace(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return "";
        try {
            ActivityManager manager = context.getSystemService(ActivityManager.class);
            for (ApplicationExitInfo exit
                    : manager.getHistoricalProcessExitReasons(context.getPackageName(), 0, 8)) {
                boolean isNative = exit.getReason() == ApplicationExitInfo.REASON_CRASH_NATIVE;
                if (!isNative && exit.getReason() != ApplicationExitInfo.REASON_ANR) continue;
                try (InputStream in = exit.getTraceInputStream()) {
                    if (in == null) continue;
                    String text = read(in);
                    return "\n" + (isNative ? names(text) : mainThread(text));
                }
            }
        } catch (IOException | RuntimeException e) {
            Log.i("Earshot", "No trace: " + e.getMessage());
        }
        return "";
    }

    private static String read(InputStream in) throws IOException {
        StringBuilder text = new StringBuilder();
        byte[] piece = new byte[8192];
        int count;
        while (text.length() < MOST_TO_READ && (count = in.read(piece)) >= 0) {
            text.append(new String(piece, 0, count, StandardCharsets.ISO_8859_1));
        }
        return text.toString();
    }

    static String mainThread(String text) {
        int start = Math.max(0, text.indexOf("\"main\""));
        return text.substring(start, Math.min(text.length(), start + LONGEST_TRACE));
    }

    /** The readable parts that say where it was. The rest of the file is numbers. */
    static String names(String text) {
        StringBuilder names = new StringBuilder();
        String last = "";
        for (String part : text.split("[^\\x20-\\x7e]+")) {
            boolean tells = part.startsWith("SIG") || part.contains(".so") || part.contains("::")
                    || part.startsWith("_Z") || part.toLowerCase(java.util.Locale.ROOT).contains("abort");
            if (part.length() < 5 || !tells || part.equals(last)) continue;
            last = part;
            names.append(part).append('\n');
            if (names.length() > LONGEST_TRACE) break;
        }
        return names.toString();
    }

    static void forget(SharedPreferences saved) {
        saved.edit().remove(TEXT).putLong(SEEN, System.currentTimeMillis()).apply();
    }
}
