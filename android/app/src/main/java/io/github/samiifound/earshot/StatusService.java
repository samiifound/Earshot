package io.github.samiifound.earshot;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.Log;
import java.util.ArrayList;
import java.util.List;

/**
 * Keeps the connection while the app is closed, and shows the battery and the noise modes in a
 * notification. It goes away by itself soon after the earbuds disconnect.
 */
public class StatusService extends Service implements EarshotApp.Watcher {
    private static final int ID = 1;
    private static final long GRACE = 45000;
    private static final String SET_NOISE = "io.github.samiifound.earshot.SET_NOISE";
    private static final String MODE = "mode";

    private final Handler main = new Handler(Looper.getMainLooper());
    private EarshotApp app;
    private String shown = "";
    private boolean ending;
    private boolean isShown; // the notification
    private static StatusService running;

    /**
     * An ordinary start, although the service then shows a notification. After startForegroundService
     * Android closes the whole app if the notification can't be shown, for example because the app
     * was closed at that moment. This way only the notification is missing.
     */
    static void start(Context context) {
        if (running != null && running.isShown) {
            running.onChanged();
            return;
        }
        try {
            context.startService(new Intent(context, StatusService.class));
        } catch (RuntimeException e) { // Android decides when apps may start one from the background
            Log.i("Earshot", "Couldn't start the notification: " + e.getMessage());
        }
    }

    static void stop() {
        if (running != null) running.finish();
    }

    /** From here on, a new start makes a new notification. */
    private void finish() {
        isShown = false;
        stopSelf();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = this;
        app = EarshotApp.of(this);
        app.watch(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(ID, build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            } else {
                startForeground(ID, build());
            }
        } catch (RuntimeException e) {
            Log.w("Earshot", "Couldn't show the notification", e);
            isShown = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        isShown = true;
        if (intent != null && SET_NOISE.equals(intent.getAction())) {
            app.setNoise(intent.getStringExtra(MODE), null);
        }
        shown = "";
        onChanged();
        return START_NOT_STICKY;
    }

    @Override
    public void onChanged() {
        if (app.isConnected()) {
            ending = false;
            main.removeCallbacks(end);
        } else if (!ending) {
            ending = true;
            main.postDelayed(end, GRACE);
        }
        String now = title() + text() + app.mode();
        if (now.equals(shown)) return;
        shown = now;
        if (isShown) getSystemService(NotificationManager.class).notify(ID, build());
    }

    private final Runnable end = new Runnable() {
        @Override
        public void run() {
            ending = false;
            finish();
        }
    };

    private String title() {
        return app.deviceName();
    }

    private String text() {
        if (!app.isConnected()) return getString(R.string.status_disconnected);
        Battery battery = app.battery();
        List<String> parts = new ArrayList<>();
        if (battery.left != null) parts.add(getString(R.string.status_left, battery.left));
        if (battery.right != null) parts.add(getString(R.string.status_right, battery.right));
        if (battery.box != null) parts.add(getString(R.string.status_case, battery.box));
        return parts.isEmpty() ? getString(R.string.status_connected) : String.join("  ", parts);
    }

    private Notification build() {
        Notification.Builder builder = new Notification.Builder(this, EarshotApp.STATUS_CHANNEL)
                .setSmallIcon(R.drawable.ic_mark)
                .setColor(getColor(R.color.signal))
                .setContentTitle(title())
                .setContentText(text())
                .setContentIntent(app.openApp())
                .setCategory(Notification.CATEGORY_STATUS)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setOngoing(true);
        if (app.isConnected() && app.canSetNoise()) {
            builder.setSubText(getString(Modes.label(app.mode())));
            builder.addAction(action(1, app.lastCancelling(), R.string.mode_cancelling));
            builder.addAction(action(2, "TRANSPARENCY", R.string.mode_transparency));
            builder.addAction(action(3, "OFF", R.string.mode_off));
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        }
        return builder.build();
    }

    private Notification.Action action(int code, String mode, int label) {
        Intent intent = new Intent(this, StatusService.class).setAction(SET_NOISE).putExtra(MODE, mode);
        PendingIntent pending = PendingIntent.getService(this, code, intent,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Icon icon = Icon.createWithResource(this, R.drawable.ic_mark);
        return new Notification.Action.Builder(icon, getString(label), pending).build();
    }

    @Override
    public void onDestroy() {
        running = null;
        isShown = false;
        app.unwatch(this);
        main.removeCallbacks(end);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
