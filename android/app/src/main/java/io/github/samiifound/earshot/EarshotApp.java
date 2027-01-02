package io.github.samiifound.earshot;

import android.Manifest;
import android.app.AlarmManager;
import android.app.Application;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioDeviceInfo;
import android.media.AudioManager;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.format.DateFormat;
import android.util.Log;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.Date;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** What the app knows about the earbuds, shared by the screen, the notification and the tile. */
public class EarshotApp extends Application implements Link.Listener {
    static final String STATUS_CHANNEL = "status";
    static final String ALERT_CHANNEL = "alerts";
    private static final String UPDATE_CHANNEL = "updates";
    private static final int ALERT_LOW = 2;
    private static final int ALERT_AWAY = 3;
    private static final int ALERT_CHARGE = 4;
    private static final int ALERT_UPDATE = 5;
    private static final int DOES_NOT_KNOW = 1; // to a setting the buds don't have
    private static final int VERY_LOW = 10;
    private static final long AWAY_AFTER = 15000;
    // The buds report a changed level themselves. This is only in case that got lost.
    private static final long BATTERY_EVERY = 120000;
    private static final long BATTERY_EVERY_CLOSED = 900000;
    private static final long LISTEN_EVERY = 10000;
    private static final long LISTEN_EVERY_CLOSED = 30000;
    private static final long LONGEST_SONG_GAP = 900000; // between two looks, while the phone dozes
    private static final long ASK_WORN_EVERY = 20000;
    private static final long ASK_WORN_EVERY_CLOSED = 180000;
    private static final long LONGEST_DOZE = 3 * 3600 * 1000;
    private static final long WANTED_TIME = 20000;
    private static final long RING_TIME = 30000;
    private static final long EQ_EVERY = 4000;
    private static final long DAY = 86400000;
    private static final List<String> ANSWERS_ONLY = Arrays.asList("worn", "eqId", "eqChanged");
    static final List<String> OPTIONS =
            Arrays.asList("background", "lowAlert", "awayAlert", "lastSeenOn", "reminder", "welcomed");
    private static final List<String> OFF_AT_FIRST =
            Arrays.asList("awayAlert", "lastSeenOn", "welcomed");

    interface Watcher {
        void onChanged();
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final List<Watcher> watchers = new ArrayList<>();
    private final Equalizer equalizer = new Equalizer();
    private SharedPreferences saved;
    private String crashReport; // null once it has been dealt with
    private boolean startCrashed; // the last time, or this time
    private boolean broken; // this time it couldn't start at all
    private boolean careful; // go on without the parts that depend most on the phone
    private BluetoothAdapter adapter;
    private TimeLeft timeLeft;
    private ListeningLog listening;
    private LastSeen lastSeen;
    private Map<String, Integer> touchLock; // while on, the gestures to put back
    private boolean lockChanging;
    private long listenedAt;
    private boolean wasPlaying;
    private long wornAt; // when they were last known to be in an ear, or 0
    private long askedWornAt; // or when they last played sound
    private Updates updates;
    private ModelFiles modelFiles;
    private String wantedNoise; // chosen on the widget before the buds were there
    private long wantedAt;
    private boolean ringing;
    private int sendingCurves; // meanwhile the buds may still report the one they had
    private boolean testingHearing;
    private int ownVolume = -1; // from before the hearing test, or -1 if it is unchanged
    private boolean noRoomForEq;
    private SyncData sync;
    private SyncServer server;
    private String serverKey;
    private WifiManager.MulticastLock hearsQuestions;
    private Link link;
    private volatile boolean open; // the app is on screen

    private boolean connected;
    private boolean left; // the buds themselves ended the connection, not a hiccup
    private String mode = "OFF";
    private String lastCancelling = "ANC_MAX";
    private Battery battery = new Battery();
    private final Map<String, Object> controls = new LinkedHashMap<>();
    private final Map<String, Integer> gestures = new LinkedHashMap<>();
    private final Map<String, String> firmware = new LinkedHashMap<>();
    private List<Protocol.Device> devices = Collections.emptyList();
    private String equalizerStatus = "off";
    private int alertedAt = 100; // the level of the last low-battery alert

    static EarshotApp of(Context context) {
        return (EarshotApp) context.getApplicationContext();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        saved = getSharedPreferences("earshot", MODE_PRIVATE);
        LastCrash.watch(saved);
        crashReport = LastCrash.report(this, saved, getString(R.string.version));
        String version = getString(R.string.version);
        if (!version.equals(saved.getString("started_version", null))) { // what crashed was the old one
            saved.edit().putString("started_version", version).remove("flat").commit();
            forgetCrashQuietly();
            getSystemService(NotificationManager.class).cancel(ALERT_UPDATE);
        }
        startCrashed = crashReport != null && LastCrash.startFailed(saved);
        if (startCrashed) {
            LastCrash.clearDrawingCaches(this);
            if (LastCrash.isInTheSystem(crashReport)) saved.edit().putBoolean("flat", true).apply();
        }
        try {
            begin();
        } catch (RuntimeException | LinkageError e) {
            Log.e("Earshot", "Couldn't start", e);
            LastCrash.write(saved, e);
            crashReport = LastCrash.report(this, saved, getString(R.string.version));
            startCrashed = true;
            broken = true;
        }
    }

    private void begin() {
        lastCancelling = saved.getString("last_cancelling", lastCancelling);
        BluetoothManager manager = getSystemService(BluetoothManager.class);
        adapter = manager == null ? null : manager.getAdapter();
        link = new Link(adapter, this);
        timeLeft = new TimeLeft(new TimeLeft.Store() {
            @Override
            public float load(String key, float fallback) {
                return saved.getFloat("drain_" + key, fallback);
            }

            @Override
            public void save(String key, float value) {
                saved.edit().putFloat("drain_" + key, value).apply();
            }
        });

        listening = new ListeningLog(new ListeningLog.Store() {
            @Override
            public String load() {
                return saved.getString("listening", "");
            }

            @Override
            public void save(String text) {
                saved.edit().putString("listening", text).apply();
            }
        });
        updates = new Updates(this, getString(R.string.version), new Runnable() {
            @Override
            public void run() {
                tellUpdate();
                changed();
            }
        });
        modelFiles = new ModelFiles(new File(getFilesDir(), "models"), new ModelFiles.BuiltIn() {
            @Override
            public InputStream open(String name) throws IOException {
                return getAssets().open(name);
            }
        }, ModelFiles.SOURCE);
        lastSeen = new LastSeen(this, saved, new Runnable() {
            @Override
            public void run() {
                changed();
            }
        });
        touchLock = loadTouchLock();
        sync = new SyncData(new SyncData.Store() {
            @Override
            public String load() {
                return saved.getString("sync", "");
            }

            @Override
            public void save(String text) {
                saved.edit().putString("sync", text).apply();
            }
        });
        planReminder();

        NotificationManager notifications = getSystemService(NotificationManager.class);
        NotificationChannel status = new NotificationChannel(STATUS_CHANNEL,
                getString(R.string.channel_status), NotificationManager.IMPORTANCE_LOW);
        status.setShowBadge(false);
        notifications.createNotificationChannel(status);
        notifications.createNotificationChannel(new NotificationChannel(ALERT_CHANNEL,
                getString(R.string.channel_alerts), NotificationManager.IMPORTANCE_DEFAULT));
        notifications.createNotificationChannel(new NotificationChannel(UPDATE_CHANNEL,
                getString(R.string.channel_updates), NotificationManager.IMPORTANCE_DEFAULT));
        main.postDelayed(askBattery, BATTERY_EVERY);

        // The rest of the Bluetooth news is in the manifest. Android only sends these to a running app.
        IntentFilter news = new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED);
        news.addAction(BluetoothDevice.ACTION_BOND_STATE_CHANGED);
        registerReceiver(new BluetoothReceiver(), news);
    }

    private final Runnable askBattery = new Runnable() {
        @Override
        public void run() {
            if (connected) ask(link.protocol.askBattery());
            main.postDelayed(this, open ? BATTERY_EVERY : BATTERY_EVERY_CLOSED);
        }
    };

    /** Counts the time in an ear, and listening time while sound plays through the earbuds. */
    private final Runnable listen = new Runnable() {
        @Override
        public void run() {
            long now = SystemClock.elapsedRealtime();
            long passed = now - listenedAt;
            listenedAt = now;
            if (!connected) return;
            boolean playing = isPlaying();
            // The phone may doze between two looks while the music goes on.
            long longest = playing && wasPlaying ? LONGEST_SONG_GAP : LISTEN_EVERY_CLOSED * 3;
            wasPlaying = playing;
            if (playing && passed < longest) {
                String date = dateOf(new Date());
                if (listening.add(passed / 1000f, mode, battery, date)) {
                    if (server != null) server.tellNews();
                    if (open) changed();
                }
            } else {
                listening.pause();
            }
            long patience = open ? ASK_WORN_EVERY : ASK_WORN_EVERY_CLOSED;
            if (playing) wear();
            else if (now - askedWornAt >= patience) lookIfWorn();
            main.postDelayed(this, open ? LISTEN_EVERY : LISTEN_EVERY_CLOSED);
        }
    };

    private void lookIfWorn() {
        askedWornAt = SystemClock.elapsedRealtime();
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                // Buds that don't say count as worn: in the case they would disconnect.
                Protocol.Message answer = link.ask(link.protocol.askWorn(), Protocol.WORN);
                return answer == null || !Boolean.FALSE.equals(answer.values.get("worn"));
            }

            @Override
            void done(boolean worn) {
                if (!connected) return;
                if (worn) wear();
                else wornAt = 0;
            }
        });
    }

    /** They are in an ear now. If they were at the last look too, so were they in between. */
    private void wear() {
        long now = System.currentTimeMillis();
        boolean goesOn = wornAt > 0 && now >= wornAt && now - wornAt < LONGEST_DOZE;
        boolean news = listening.wear(goesOn ? wornAt : now, now);
        wornAt = now;
        askedWornAt = SystemClock.elapsedRealtime();
        if (news && server != null) server.tellNews();
    }

    private boolean isPlaying() {
        return getSystemService(AudioManager.class).isMusicActive() && playsToEarbuds();
    }

    private boolean playsToEarbuds() {
        AudioManager audio = getSystemService(AudioManager.class);
        for (AudioDeviceInfo output : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) {
            if (output.getType() == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP) return true;
        }
        return false;
    }

    // Watching

    void watch(Watcher watcher) {
        watchers.add(watcher);
    }

    void unwatch(Watcher watcher) {
        watchers.remove(watcher);
    }

    private void changed() {
        for (Watcher watcher : new ArrayList<>(watchers)) watcher.onChanged();
        BudsWidget.refresh(this);
    }

    void setOpen(boolean isOpen) {
        open = isOpen;
        if (open) {
            connect();
            updates.checkSometimes();
            for (Runnable look : Arrays.asList(listen, askBattery)) { // more often from now on
                main.removeCallbacks(look);
                main.post(look);
            }
            askEqualizer.run();
        } else {
            if (testingHearing) testHearing(false);
            if (!option("background")) link.drop();
        }
        listenForSync();
        changed();
    }

    // Connection

    /** What stops the app from connecting: "permission", "bluetooth", "pairing" or null. */
    String missing() {
        if (adapter == null) return "unsupported";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)
                        != PackageManager.PERMISSION_GRANTED) return "permission";
        if (!adapter.isEnabled()) return "bluetooth";
        return link.findBuds() == null ? "pairing" : null;
    }

    @Override
    public boolean mayConnect() {
        return (open || option("background")) && missing() == null;
    }

    @Override
    public boolean isWaiting() {
        return open;
    }

    @Override
    public String lastChannel() {
        return saved.getString("channel", null);
    }

    @Override
    public void onChannel(String name) {
        if (!name.equals(lastChannel())) saved.edit().putString("channel", name).apply();
    }

    void connect() {
        if (!connected && !broken) link.wake();
    }

    void reconnect() {
        link.drop();
        link.wake();
        changed();
    }

    private void showStatus() {
        if (option("background") && !careful) StatusService.start(this);
    }

    /** Bluetooth news from Android, also while the app is closed. */
    void onBluetooth(String action, BluetoothDevice device) {
        if (broken) return;
        if (BluetoothDevice.ACTION_ACL_CONNECTED.equals(action)) {
            boolean isBuds = missing() == null && device != null && device.equals(link.findBuds());
            if (!isBuds) return;
            left = false;
            if (!open && !option("background")) return;
            showStatus();
            link.wake();
        } else if (BluetoothDevice.ACTION_ACL_DISCONNECTED.equals(action)) {
            if (!link.isCurrent(device)) return;
            // They were switched off or sent to another device. Trying again would pull them back.
            if (!open) link.rest();
            left = true;
            link.drop();
        } else {
            if (open && adapter != null && adapter.isEnabled()) link.wake();
            changed();
        }
    }

    @Override
    public void onLink(boolean isConnected) {
        if (connected == isConnected) return;
        connected = isConnected;
        if (connected) {
            left = false;
            lastSeen.stop();
            listenedAt = SystemClock.elapsedRealtime();
            wornAt = 0;
            askedWornAt = 0; // so the first look asks
            main.removeCallbacks(listen);
            main.postDelayed(listen, LISTEN_EVERY);
            boolean isFresh = SystemClock.elapsedRealtime() - wantedAt < WANTED_TIME;
            if (wantedNoise != null && isFresh) setNoise(wantedNoise, null);
            wantedNoise = null;
            main.removeCallbacks(alertAway);
            getSystemService(NotificationManager.class).cancel(ALERT_AWAY);
            updates.checkSometimes(); // the app itself may stay closed for weeks
            showStatus();
            for (int i = 1; i <= 3; i++) main.postDelayed(askGesturesAgain, i * 5000);
        } else {
            main.removeCallbacks(askGesturesAgain);
            main.removeCallbacks(listen);
            if (wornAt > 0) wear();
            wornAt = 0;
            wasPlaying = false;
            listening.pause();
            listening.save();
            if (option("lastSeenOn")) lastSeen.remember();
            boolean worn = battery.isBeingWorn();
            if (worn && !open && option("awayAlert")) main.postDelayed(alertAway, AWAY_AFTER);
            battery = new Battery();
            gestures.clear();
            devices = Collections.emptyList();
            ringing = false;
            alertedAt = 100;
            if (open || !left) link.wakeSoon();
        }
        applyEqualizer();
        listenForSync();
        changed();
    }

    /** The buds sometimes leave the first question about touch controls unanswered. */
    private final Runnable askGesturesAgain = new Runnable() {
        @Override
        public void run() {
            if (gestures.isEmpty()) refreshGestures();
        }
    };

    @Override
    public void onStuck() {
        changed();
    }

    /** The model of the buds used last, or null if it isn't known. */
    private String model() {
        return saved.getString("model", null);
    }

    private boolean isKnownModel() {
        return model() == null || Models.isAir7(model());
    }

    /** Their number, or null. OPPO and OnePlus buds need it for their noise modes. */
    private String product() {
        return saved.getString("product", null);
    }

    boolean canSetNoise() {
        return !Models.noiseLevels(model(), product()).isEmpty() && shown().has.contains("ancMode");
    }

    /** Remembers which settings these buds have. Another pair starts from nothing. */
    private void noteModel(Set<String> found) {
        String name = link.model();
        if (name == null) {
            if (model() != null) saved.edit().remove("model").remove("reported").remove("product").apply();
            return;
        }
        Set<String> reported = new TreeSet<>();
        if (name.equals(model())) {
            reported.addAll(saved.getStringSet("reported", Collections.<String>emptySet()));
        } else {
            controls.clear();
        }
        boolean isNew = !name.equals(model());
        String product = link.product() == null && !isNew ? product() : link.product();
        if (!isNew) {
            found.removeAll(saved.getStringSet("lacking", Collections.<String>emptySet()));
        }
        if (!reported.addAll(found) && !isNew && Objects.equals(product, product())) return;
        saved.edit().putString("model", name).putString("product", product)
                .putStringSet("reported", reported).apply();
        if (isNew) saved.edit().remove("lacking").apply();
    }

    /** They listed this setting, but then answered that they don't have it. */
    private void forget(String setting) {
        Set<String> lacking =
                new TreeSet<>(saved.getStringSet("lacking", Collections.<String>emptySet()));
        Set<String> reported =
                new TreeSet<>(saved.getStringSet("reported", Collections.<String>emptySet()));
        lacking.add(setting);
        reported.remove(setting);
        saved.edit().putStringSet("lacking", lacking).putStringSet("reported", reported).apply();
    }

    @Override
    public void onMessage(Protocol.Message message) {
        Map<String, Object> values = message.values;
        Set<String> found = new TreeSet<>(values.keySet());
        // They have it, even if they never say which mode is on.
        if (Boolean.TRUE.equals(values.get("canSetNoise"))) found.add("ancMode");
        noteModel(found);
        for (Map.Entry<String, Object> entry : values.entrySet()) {
            Object value = entry.getValue();
            if (value instanceof Battery) setBattery((Battery) value);
            else if (value instanceof String) setMode((String) value);
            else if (entry.getKey().equals("docked")) setDocked((Boolean[]) value);
            else if (entry.getKey().equals("gestures")) setGestures(castGestures(value));
            else if (entry.getKey().equals("firmware")) firmware.putAll(castFirmware(value));
            else if (entry.getKey().equals("devices")) devices = castDevices(value);
            else if (entry.getKey().equals("eqPresets")) onPresets(BudsEqualizer.cast(value));
            else if (ANSWERS_ONLY.contains(entry.getKey())) continue;
            else controls.put(entry.getKey(), value);
        }
        if (values.containsKey("canEq")) {
            saved.edit().putBoolean("can_eq", (Boolean) values.get("canEq")).apply();
        }
        if (message.product() != null || values.containsKey("canBeep")) {
            askExtras(Boolean.TRUE.equals(controls.get("canBeep")));
        }
        changed();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Integer> castGestures(Object value) {
        return (Map<String, Integer>) value;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, String> castFirmware(Object value) {
        return (Map<String, String>) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Protocol.Device> castDevices(Object value) {
        return (List<Protocol.Device>) value;
    }

    private void setMode(String next) {
        mode = next;
        if (!mode.startsWith("ANC_")) return;
        lastCancelling = mode;
        saved.edit().putString("last_cancelling", mode).apply();
    }

    // Settings on the earbuds. `done` hears whether they were accepted.

    interface Done {
        void done(boolean ok);
    }

    private void ask(final byte[]... messages) {
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                for (byte[] message : messages) if (!link.send(message)) return false;
                return true;
            }
        });
    }

    void refreshGestures() {
        ask(link.protocol.askGestures(!isKnownModel()), link.protocol.askNoiseCycle());
    }

    /** An earbud in the closed case doesn't report its firmware, so this asks again. */
    void refreshDetails() {
        ask(link.protocol.askFirmware(), link.protocol.askColor());
    }

    void refreshDevices() {
        ask(link.protocol.askFeatures(), link.protocol.askDevices());
    }

    /** The quick question, for a page that is on screen. */
    void lookAtDevices() {
        ask(link.protocol.askDevices());
    }

    void setNoise(String wanted, final Done done) {
        final String next = Models.nearest(model(), product(), wanted);
        if (next == null) {
            if (done != null) done.done(false);
            return;
        }
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                Models.NoiseTable table = Models.noiseTable(link.product());
                if (table == null && isKnownModel()) {
                    return link.send(link.protocol.setNoise(next));
                }
                if (table == null) {
                    Protocol.Message answer =
                            link.ask(link.protocol.setNoise(next), Protocol.NOISE_SET);
                    boolean refused = answer != null && answer.isRefusal();
                    if (refused || Models.isNothing(link.model())) {
                        link.send(link.protocol.askNoise());
                    }
                    return !refused;
                }
                // They refuse it while no bud is in an ear, and may choose another level themselves.
                byte[] message = link.protocol.setNoiseMask(table.maskFor(next));
                boolean accepted = link.isAccepted(message, Protocol.NOISE_SET);
                link.send(link.protocol.askNoise());
                return accepted;
            }

            @Override
            void done(boolean ok) {
                if (ok) setMode(next);
                if (done != null) done.done(ok);
                changed();
            }
        });
    }

    /** For the widget: connects first if it has to. */
    void setNoiseSoon(String next) {
        if (connected) {
            setNoise(next, null);
            return;
        }
        wantedNoise = next;
        wantedAt = SystemClock.elapsedRealtime();
        connect();
    }

    /** Cancelling, then transparency, then off. */
    void nextNoise() {
        if (mode.startsWith("ANC_")) setNoise("TRANSPARENCY", null);
        else setNoise(mode.equals("TRANSPARENCY") ? "OFF" : lastCancelling, null);
    }

    void setSwitch(String name, boolean on, Done done) {
        int answer = name.equals("volumeEnhancer")
                ? Protocol.VOLUME_ENHANCER_SET : Protocol.FEATURE_SET;
        change(name, on, link.protocol.setSwitch(name, on), answer, done);
    }

    /** CMF and Nothing say yes to settings they don't have, so those are read back. */
    private boolean isStored(String name, Object value) {
        byte[] question = link.protocol.askSwitch(name);
        Protocol.Message stored = question == null ? null : link.ask(question, Protocol.FEATURES);
        return stored == null || value.equals(stored.values.get(name));
    }

    /** Sends a setting. Other models than the Buds Air 7 can refuse it. */
    private void change(final String name, final Object value, final byte[] message,
            final int answerTo, final Done done) {
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                if (isKnownModel() && !Models.EXTRA_KEYS.contains(name)) return link.send(message);
                Protocol.Message answer = link.ask(message, answerTo);
                link.noteChange(name, value, answer);
                if (answer == null || !answer.isRefusal()) return isStored(name, value);
                if (answer.payload[0] == DOES_NOT_KNOW) forget(name);
                return false;
            }

            @Override
            void done(boolean ok) {
                if (ok) controls.put(name, value);
                else changed(); // the page may have lost this setting
                if (done != null) done.done(ok);
                changed();
            }
        });
    }

    /** True only if the buds really stored it: they answer, then the setting is read back. */
    void setGesture(final String side, final String touch, final int action, final Done done) {
        final String key = side + ":" + touch;
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                Protocol protocol = link.protocol;
                Protocol.Message answer =
                        link.ask(protocol.setGesture(side, touch, action), Protocol.GESTURE_SET);
                if (answer != null && answer.isRefusal()) {
                    if (answer.payload[0] == DOES_NOT_KNOW) noteTouch(touch, action, false);
                    return false;
                }
                Protocol.Message stored =
                        link.ask(protocol.askGestures(!isKnownModel()), Protocol.GESTURES);
                Object all = stored == null ? null : stored.values.get("gestures");
                if (all == null || !castGestures(all).containsKey(key)) return answer != null;
                boolean isKept = castGestures(all).get(key) == action;
                noteTouch(touch, action, isKept);
                return isKept;
            }

            @Override
            void done(boolean ok) {
                if (ok) gestures.put(key, action);
                done.done(ok);
                changed();
            }
        });
    }

    /** Remembers what a touch took and what it refused, for models Earshot knows little of. */
    private void noteTouch(String touch, int action, boolean isKept) {
        if (isKnownModel() || action == 0) return;
        String key = isKept ? "reported" : "lacking";
        Set<String> notes = kept(key);
        if (notes.add(isKept ? Models.touchNote(touch) : Models.touchNote(touch) + ":" + action)) {
            saved.edit().putStringSet(key, notes).apply();
        }
    }

    // Touch lock: every gesture set to nothing, and put back afterwards

    private void setGestures(Map<String, Integer> reported) {
        Map<String, List<Integer>> real = Models.touches(model(), product());
        for (Map.Entry<String, Integer> gesture : reported.entrySet()) {
            String touch = gesture.getKey().split(":")[1];
            if (real == null || real.containsKey(touch)) {
                gestures.put(gesture.getKey(), gesture.getValue());
            }
        }
        if (touchLock == null || lockChanging) return;
        // Another device set a gesture meanwhile, so the lock is over.
        for (int action : reported.values()) if (action != 0) keepTouchLock(null);
    }

    private Map<String, Integer> loadTouchLock() {
        try {
            JSONObject kept = new JSONObject(saved.getString("touch_lock", "{}"));
            Map<String, Integer> actions = new LinkedHashMap<>();
            for (Iterator<String> keys = kept.keys(); keys.hasNext(); ) {
                String key = keys.next();
                actions.put(key, kept.getInt(key));
            }
            return actions.isEmpty() ? null : actions;
        } catch (JSONException e) {
            return null;
        }
    }

    private void keepTouchLock(Map<String, Integer> actions) {
        touchLock = actions;
        SharedPreferences.Editor edit = saved.edit();
        if (actions == null) edit.remove("touch_lock").apply();
        else edit.putString("touch_lock", new JSONObject(actions).toString()).apply();
    }

    /** Writes the gestures and reads them back. Only for jobs on the background thread. */
    private boolean writeGestures(Map<String, Integer> actions) {
        Protocol protocol = link.protocol;
        for (Map.Entry<String, Integer> entry : actions.entrySet()) {
            String[] key = entry.getKey().split(":");
            Protocol.Message answer = link.ask(
                    protocol.setGesture(key[0], key[1], entry.getValue()), Protocol.GESTURE_SET);
            if (answer != null && answer.isRefusal()) return false;
        }
        Protocol.Message stored = link.ask(protocol.askGestures(!isKnownModel()), Protocol.GESTURES);
        Object all = stored == null ? null : stored.values.get("gestures");
        return all != null && castGestures(all).entrySet().containsAll(actions.entrySet());
    }

    void setTouchLock(final boolean on, final Done done) {
        final Map<String, Integer> kept = new LinkedHashMap<>(on ? gestures : orEmpty(touchLock));
        kept.values().removeAll(Collections.singleton(0));
        if (kept.isEmpty() || (on && touchLock != null)) {
            done.done(!on);
            return;
        }
        final Map<String, Integer> wanted = new LinkedHashMap<>(kept);
        if (on) {
            keepTouchLock(new LinkedHashMap<>(gestures)); // first, so they can't be lost halfway
            for (Map.Entry<String, Integer> entry : wanted.entrySet()) entry.setValue(0);
        }
        lockChanging = true;
        link.submit(new Link.Job() {
            private boolean undone;

            @Override
            boolean run() {
                if (writeGestures(wanted)) return true;
                undone = on && writeGestures(kept);
                return false;
            }

            @Override
            void done(boolean ok) {
                lockChanging = false;
                if (ok) gestures.putAll(wanted);
                if (on ? undone : ok) keepTouchLock(null);
                done.done(ok);
                changed();
            }
        });
    }

    private static Map<String, Integer> orEmpty(Map<String, Integer> map) {
        return map == null ? Collections.<String, Integer>emptyMap() : map;
    }

    void setNoiseCycle(final int mask, final Done done) {
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                Protocol protocol = link.protocol;
                Models.NoiseTable table = Models.noiseTable(link.product());
                byte[] message = table == null ? protocol.setNoiseCycle(mask)
                        : protocol.setNoiseCycleMask(table.cycleForBuds(mask, link.cycleMask()));
                Protocol.Message answer = link.ask(message, Protocol.NOISE_SET);
                if (answer != null && answer.isRefusal()) return false;
                Protocol.Message stored = link.ask(protocol.askNoiseCycle(), Protocol.NOISE);
                Object value = stored == null ? null : stored.values.get("ancCycleMask");
                return value == null ? answer != null : value.equals(mask);
            }

            @Override
            void done(boolean ok) {
                if (ok) controls.put("ancCycleMask", mask);
                done.done(ok);
                changed();
            }
        });
    }

    void deviceAction(final String code, final int action) {
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                if (!link.send(link.protocol.deviceAction(code, action))) return false;
                SystemClock.sleep(300);
                return link.send(link.protocol.askDevices());
            }
        });
    }

    // Settings on this phone

    boolean option(String name) {
        return saved.getBoolean(name, !OFF_AT_FIRST.contains(name));
    }

    /** The pages show each hint once, and ask here which ones they have shown. */
    void setHintSeen(String name, boolean isSeen) {
        Set<String> seen = kept("hints");
        if (isSeen) seen.add(name);
        else seen.remove(name);
        saved.edit().putStringSet("hints", seen).apply();
    }

    void setOption(String name, boolean on) {
        if (!OPTIONS.contains(name)) return;
        saved.edit().putBoolean(name, on).apply();
        if (name.equals("lastSeenOn") && !on) lastSeen.forget();
        if (name.equals("background")) {
            if (!on) StatusService.stop();
            else if (connected) showStatus();
        }
        if (name.equals("reminder")) planReminder();
        changed();
    }

    String deviceName() {
        String own = model() == null ? getString(R.string.buds_name) : model();
        return saved.getString("name", own);
    }

    void setDeviceName(String name) {
        String trimmed = name.trim();
        boolean isNone = trimmed.isEmpty() || trimmed.equals(getString(R.string.buds_name));
        if (isNone) saved.edit().remove("name").apply();
        else saved.edit().putString("name", trimmed).apply();
        share("name", deviceName());
        changed();
    }

    String themeChoice() {
        return saved.getString("theme", "auto");
    }

    void setThemeChoice(String choice) {
        if (Arrays.asList("auto", "dark", "light").contains(choice)) {
            saved.edit().putString("theme", choice).apply();
        }
    }

    /** A colour from color.js, or null to go by what the buds report. */
    /** Other earbuds to show in the app, with a name and a color, or null for the real ones. */
    void setBudLook(JSONObject look) {
        saved.edit().putString("look", look == null ? null : look.toString()).apply();
        changed();
    }

    void setBudColor(String color) {
        saved.edit().putString("color", color).apply();
        share("color", orNull(color));
        changed();
    }

    private JSONArray gains(String key) {
        try {
            JSONArray gains = new JSONArray(saved.getString(key, "null"));
            if (gains.length() == Equalizer.POINTS_HZ.length) return gains;
        } catch (JSONException e) {
            return null; // nothing saved yet
        }
        return null;
    }

    // Sound: the equalizer here or on the buds, and the hearing profile

    void setEqualizer(String preset, JSONArray gains) {
        useEqualizer(preset, gains);
        share("eq", sharedEqualizer());
    }

    void setOwnPresets(JSONArray presets) throws JSONException {
        useOwnPresets(presets);
        share("presets", ownPresets());
        changed();
    }

    private void useOwnPresets(JSONArray... lists) throws JSONException {
        saved.edit().putString("eq_own", OwnPresets.clean(lists).toString()).apply();
    }

    private JSONArray ownPresets() {
        try {
            return new JSONArray(saved.getString("eq_own", "[]"));
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    private void useEqualizer(String preset, JSONArray gains) {
        keepEqualizer(preset, gains);
        if (isEqOnBuds()) moveToBuds();
        applyEqualizer();
        changed();
    }

    private void keepEqualizer(String preset, JSONArray gains) {
        SharedPreferences.Editor edit = saved.edit();
        edit.putString("eq_preset", preset).putString("eq_gains", gains.toString());
        if (preset.equals("Custom")) edit.putString("eq_custom", gains.toString());
        edit.apply();
    }

    private float[] curve(String key) {
        float[] values = new float[Equalizer.POINTS_HZ.length];
        JSONArray gains = gains(key);
        for (int i = 0; gains != null && i < values.length; i++) {
            values[i] = (float) Math.max(-6, Math.min(6, gains.optDouble(i, 0)));
        }
        return values;
    }

    /**
     * Whether the buds do the work, so that this phone leaves the sound alone. That is the default,
     * until someone decides otherwise here or on another device.
     */
    private boolean isEqOnBuds() {
        return isKnownModel() && saved.getBoolean("eq_on_buds",
                saved.getBoolean("can_eq", false) && !noRoomForEq);
    }

    private boolean isEqDecided() {
        return saved.contains("eq_on_buds");
    }

    private void moveToBuds() {
        final boolean first = !isEqDecided();
        if (!first) saved.edit().putBoolean("eq_waiting", true).apply();
        sendCurve(curve("eq_gains"), true, new Done() {
            @Override
            public void done(boolean ok) {
                if (ok || !first || !connected) return;
                noRoomForEq = true; // until the next start
                applyEqualizer();
            }
        });
    }

    /** The buds don't say when another device changes the curve. */
    private final Runnable askEqualizer = new Runnable() {
        @Override
        public void run() {
            main.removeCallbacks(this);
            if (!open) return;
            if (connected) ask(link.protocol.askWorn()); // also tells whether they are in the case
            if (connected && isEqOnBuds()) ask(link.protocol.askPresets());
            main.postDelayed(this, EQ_EVERY);
        }
    };

    private void applyEqualizer() {
        boolean plain = testingHearing || isEqOnBuds();
        float[] values = plain ? new float[Equalizer.POINTS_HZ.length] : curve("eq_gains");
        equalizerStatus = equalizer.apply(values, testingHearing ? null : hearingGains(), connected);
    }

    private void sendCurve(float[] gains, final boolean keep, final Done done) {
        if (!connected) {
            if (done != null) done.done(false);
            return;
        }
        final int[] whole = BudsEqualizer.whole(gains);
        sendingCurves++;
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                Integer before = BudsEqualizer.before(link);
                if (before != null) saved.edit().putInt("eq_before", before).apply();
                return BudsEqualizer.store(link, whole);
            }

            @Override
            void done(boolean ok) {
                sendingCurves--;
                if (ok && keep) {
                    saved.edit().putBoolean("eq_on_buds", true)
                            .putBoolean("eq_waiting", false).apply();
                    applyEqualizer();
                }
                if (done != null) done.done(ok);
                changed();
            }
        });
    }

    void setEqOnBuds(boolean on, final Done done) {
        if (on) {
            sendCurve(curve("eq_gains"), true, done);
            return;
        }
        sendingCurves++;
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                int before = saved.getInt("eq_before", BudsEqualizer.OWN_SOUND);
                return link.isAccepted(
                        link.protocol.selectEqualizer(before), Protocol.EQ_SELECTED);
            }

            @Override
            void done(boolean ok) {
                sendingCurves--;
                if (ok) {
                    saved.edit().putBoolean("eq_on_buds", false).remove("eq_waiting").apply();
                    applyEqualizer();
                }
                done.done(ok);
                changed();
            }
        });
    }

    /** News of the presets on the buds, also when another device changed them. */
    private void onPresets(List<Protocol.Preset> presets) {
        if (sendingCurves > 0 || testingHearing) return;
        Protocol.Preset ours = BudsEqualizer.ours(presets);
        boolean used = ours != null && ours.selected;
        if (!used && !isEqDecided()) {
            // If nobody chose a sound here, the buds keep the one they have.
            boolean flat = Arrays.equals(BudsEqualizer.whole(curve("eq_gains")), new int[6]);
            if (!flat && !noRoomForEq) moveToBuds();
            return;
        }
        if (isEqOnBuds() && saved.getBoolean("eq_waiting", false)) {
            moveToBuds();
            return;
        }
        if (used != isEqOnBuds() || !isEqDecided()) saved.edit().putBoolean("eq_on_buds", used).apply();
        if (used && !Arrays.equals(BudsEqualizer.whole(curve("eq_gains")), ours.gains)) {
            String preset = BudsEqualizer.presetOf(ours.gains);
            JSONArray gains = new JSONArray();
            for (int gain : ours.gains) gains.put(gain);
            keepEqualizer(preset, preset.equals("Custom") ? gains : presetGains(preset));
        }
        applyEqualizer();
    }

    private static JSONArray presetGains(String preset) {
        JSONArray gains = new JSONArray();
        for (float gain : Equalizer.PRESETS.get(preset)) gains.put(Double.valueOf(Math.round(gain * 2) / 2.0));
        return gains;
    }

    /** The profile from hearing.js and whether it is on. */
    private JSONObject hearing() {
        try {
            return new JSONObject(saved.getString("hearing", "{}"));
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    private float[][] hearingGains() {
        JSONObject profile = hearing().optJSONObject("profile");
        if (profile == null || !hearing().optBoolean("on")) return null;
        float[][] gains = new float[2][Equalizer.HEARING_HZ.length];
        for (int ear = 0; ear < 2; ear++) {
            JSONArray row = profile.optJSONArray(ear == 0 ? "left" : "right");
            if (row == null || row.length() != gains[ear].length) return null;
            for (int i = 0; i < gains[ear].length; i++) {
                gains[ear][i] = (float) Math.max(0, Math.min(6, row.optDouble(i, 0)));
            }
        }
        return gains;
    }

    void setHearing(JSONObject profile, boolean on) {
        useHearing(profile, on);
        share("hearing", hearing());
        changed();
    }

    private void useHearing(JSONObject profile, boolean on) {
        try {
            JSONObject hearing = new JSONObject().put("profile", orNull(profile)).put("on", on);
            saved.edit().putString("hearing", hearing.toString()).apply();
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        applyEqualizer();
    }

    /** The test needs the plain sound. False if it doesn't go to the earbuds. */
    boolean testHearing(boolean on) {
        if (on && (!connected || !playsToEarbuds())) return false;
        testingHearing = on;
        if (!on) restoreVolume();
        applyEqualizer();
        if (isEqOnBuds()) {
            sendCurve(on ? new float[Equalizer.POINTS_HZ.length] : curve("eq_gains"), false, null);
        }
        return true;
    }

    /** Whether the volume suits the hearing test. */
    boolean isTestVolume() {
        AudioManager audio = getSystemService(AudioManager.class);
        double level = audio.getStreamVolume(AudioManager.STREAM_MUSIC);
        return Math.abs(level / audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC) - 0.5) <= 0.1;
    }

    boolean setTestVolume() {
        int before = getSystemService(AudioManager.class).getStreamVolume(AudioManager.STREAM_MUSIC);
        if (!setVolume(testVolume())) return false;
        ownVolume = before;
        return isTestVolume(); // some phones ignore apps that change the volume
    }

    private int testVolume() {
        AudioManager audio = getSystemService(AudioManager.class);
        return Math.round(audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC) / 2f);
    }

    /** Someone who changed the volume during the test keeps what they chose. */
    private void restoreVolume() {
        int now = getSystemService(AudioManager.class).getStreamVolume(AudioManager.STREAM_MUSIC);
        if (ownVolume >= 0 && now == testVolume()) setVolume(ownVolume);
        ownVolume = -1;
    }

    private boolean setVolume(int level) {
        try {
            getSystemService(AudioManager.class)
                    .setStreamVolume(AudioManager.STREAM_MUSIC, level, 0);
            return true;
        } catch (SecurityException e) { // Do not disturb can forbid it
            return false;
        }
    }

    // Find my buds

    void askWorn(final Done done) {
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                Protocol.Message answer = link.ask(link.protocol.askWorn(), Protocol.WORN);
                return answer != null && Boolean.TRUE.equals(answer.values.get("worn"));
            }

            @Override
            void done(boolean worn) {
                done.done(worn);
            }
        });
    }

    /** Plays a loud sound on both. It stops by itself after a while. */
    void ring(final boolean on, final Done done) {
        main.removeCallbacks(stopRinging);
        link.submit(new Link.Job() {
            @Override
            boolean run() {
                return link.isAccepted(link.protocol.ring(on), Protocol.RING_SET);
            }

            @Override
            void done(boolean ok) {
                if (ok) ringing = on;
                if (ok && on) main.postDelayed(stopRinging, RING_TIME);
                if (done != null) done.done(ok);
                changed();
            }
        });
    }

    private final Runnable stopRinging = new Runnable() {
        @Override
        public void run() {
            ring(false, null);
        }
    };

    // Sync with the PC

    /** Someone changed a setting that the PC should have too. */
    private void share(String name, Object value) {
        sync.note(name, value, now());
        if (server != null) server.tellNews();
    }

    private static double now() {
        return System.currentTimeMillis() / 1000.0;
    }

    private JSONObject sharedEqualizer() {
        try {
            return new JSONObject()
                    .put("preset", saved.getString("eq_preset", "Balanced"))
                    .put("custom", orNull(gains("eq_custom")));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Uses the code that the PC shows. False if it has a typing mistake. */
    void syncWith(final String code, final Done done) {
        new Thread("sync key") { // making the key takes a moment
            @Override
            public void run() {
                final byte[] key = Seal.keyOf(code);
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        if (key != null) beginSync(key);
                        done.done(key != null);
                    }
                });
            }
        }.start();
    }

    private void beginSync(byte[] key) {
        StringBuilder hex = new StringBuilder();
        for (byte part : key) hex.append(String.format("%02x", part));
        sync.begin(hex.toString());
        // Something that was chosen wins over something that was never touched.
        boolean chosen = !sharedEqualizer().optString("preset").equals("Balanced")
                || gains("eq_custom") != null;
        sync.note("name", deviceName(), saved.contains("name") ? 1 : 0);
        sync.note("color", orNull(saved.getString("color", null)), saved.contains("color") ? 1 : 0);
        sync.note("eq", sharedEqualizer(), chosen ? 1 : 0);
        sync.note("presets", ownPresets(), ownPresets().length() > 0 ? 1 : 0);
        sync.note("hearing", hearing(), hearing().isNull("profile") ? 0 : 1);
        listenForSync();
        changed();
    }

    void stopSync() {
        sync.begin(null);
        listenForSync();
        changed();
    }

    /** The PC does the asking. This phone only listens while the app is open, to save battery. */
    private void listenForSync() {
        final String key = sync.key();
        boolean wanted = key != null && open;
        if (wanted && server != null && server.isRunning() && key.equals(serverKey)) return;
        if (server != null) server.stop();
        server = null;
        serverKey = key;
        if (hearsQuestions == null && wanted) {
            WifiManager wifi = getSystemService(WifiManager.class);
            if (wifi != null) hearsQuestions = wifi.createMulticastLock("earshot");
            if (hearsQuestions != null) hearsQuestions.setReferenceCounted(false);
        }
        if (hearsQuestions != null && wanted) hearsQuestions.acquire();
        else if (hearsQuestions != null) hearsQuestions.release();
        if (!wanted) return;
        byte[] bytes = new byte[key.length() / 2];
        for (int i = 0; i < bytes.length; i++) {
            bytes[i] = (byte) Integer.parseInt(key.substring(i * 2, i * 2 + 2), 16);
        }
        server = new SyncServer(bytes, SyncServer.PORT, new SyncServer.Exchange() {
            @Override
            public byte[] exchange(final byte[] received) {
                FutureTask<byte[]> task = new FutureTask<>(new Callable<byte[]>() {
                    @Override
                    public byte[] call() throws JSONException {
                        return onSync(new String(received, StandardCharsets.UTF_8));
                    }
                });
                main.post(task);
                try {
                    return task.get(4, TimeUnit.SECONDS);
                } catch (InterruptedException | ExecutionException | TimeoutException e) {
                    Log.w("Earshot", "Couldn't sync", e);
                    return null;
                }
            }

            @Override
            public void onLeft() {
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        changed();
                    }
                });
            }
        });
        server.start();
    }

    private byte[] onSync(String received) throws JSONException {
        if (sync.key() == null) return null;
        boolean isFirst = sync.partner() == null;
        JSONArray own = ownPresets();
        JSONObject news = sync.merge(new JSONObject(received), now());
        useSynced(news);
        if (isFirst && news.has("presets") && own.length() > 0) { // both had some already
            useOwnPresets(ownPresets(), own);
            share("presets", ownPresets());
        }
        JSONObject answer = sync.bundle(Build.MODEL, SyncData.log(listening));
        changed();
        return answer.toString().getBytes(StandardCharsets.UTF_8);
    }

    /** Settings that were changed on the PC. */
    private void useSynced(JSONObject news) throws JSONException {
        if (!news.optString("name").trim().isEmpty()) {
            saved.edit().putString("name", news.getString("name")).apply();
        }
        if (news.has("color")) {
            String color = news.isNull("color") ? null : news.getString("color");
            saved.edit().putString("color", color).apply();
        }
        if (news.has("presets")) useOwnPresets(news.optJSONArray("presets"));
        JSONObject shared = news.optJSONObject("eq");
        if (shared != null) {
            JSONArray custom = shared.optJSONArray("custom");
            if (custom != null && custom.length() == Equalizer.POINTS_HZ.length) {
                saved.edit().putString("eq_custom", custom.toString()).apply();
            }
            String preset = shared.optString("preset");
            JSONArray own = gains("eq_custom");
            if (Equalizer.PRESETS.containsKey(preset)) useEqualizer(preset, presetGains(preset));
            else if (preset.equals("Custom") && own != null) useEqualizer(preset, own);
        }
        JSONObject heard = news.optJSONObject("hearing");
        if (heard != null) useHearing(heard.optJSONObject("profile"), heard.optBoolean("on"));
    }

    private JSONObject syncForPages() throws JSONException {
        JSONObject partner = sync.partner();
        return new JSONObject()
                .put("code", JSONObject.NULL)
                .put("name", partner == null ? JSONObject.NULL : partner.get("name"))
                .put("time", partner == null ? JSONObject.NULL : partner.get("time"))
                .put("live", server != null && server.hasVisitor())
                .put("waiting", sync.key() != null && partner == null);
    }

    // Charge reminder

    private int reminderHour() {
        return saved.getInt("reminder_hour", ChargeReminder.HOURS[1]);
    }

    void setReminderHour(int hour) {
        saved.edit().putInt("reminder_hour", hour).apply();
        planReminder();
        changed();
    }

    private void planReminder() {
        AlarmManager alarms = getSystemService(AlarmManager.class);
        PendingIntent remind = PendingIntent.getBroadcast(this, 0,
                new Intent(this, ReminderReceiver.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        alarms.cancel(remind);
        if (!option("reminder")) return;
        Calendar next = Calendar.getInstance();
        next.set(Calendar.HOUR_OF_DAY, reminderHour());
        next.set(Calendar.MINUTE, 0);
        next.set(Calendar.SECOND, 0);
        if (next.getTimeInMillis() <= System.currentTimeMillis()) next.add(Calendar.DATE, 1);
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next.getTimeInMillis(), remind);
    }

    /** Remembers the levels, because in the evening the buds are often put away. */
    private void keepLevels() {
        SharedPreferences.Editor edit = saved.edit();
        long time = System.currentTimeMillis();
        if (battery.lowest() != null) {
            edit.putInt("seen_buds", battery.lowest()).putLong("seen_buds_at", time);
        }
        if (battery.box != null) {
            int level = battery.chargingBox ? 100 : battery.box;
            edit.putInt("seen_case", level).putLong("seen_case_at", time);
            edit.putInt("case_level", battery.box);
        }
        edit.apply();
    }

    private Integer seenLevel(String part, long fresh) {
        long age = System.currentTimeMillis() - saved.getLong(part + "_at", 0);
        return age > fresh ? null : (Integer) saved.getInt(part, 0);
    }

    void remind() {
        if (broken) return;
        planReminder();
        Integer level = seenLevel("seen_buds", DAY);
        if (level == null || !option("reminder")) return;
        Integer box = seenLevel("seen_case", 2 * DAY);
        Map<String, float[]> days = sync.withOthers("days", listening.days());
        float[] minutes = new float[ChargeReminder.LOOK_BACK];
        Calendar day = Calendar.getInstance();
        for (int i = 0; i < minutes.length; i++) {
            float[] row = days.get(dateOf(day.getTime()));
            if (row != null) minutes[i] = (row[0] + row[1] + row[2]) / 60;
            day.add(Calendar.DATE, -1);
        }
        float life = ChargeReminder.RATED_LIFE;
        for (float[] row : sync.withOthers("drain", listening.drain()).values()) {
            Integer measured = ListeningLog.life(row, true);
            if (measured == null) measured = ListeningLog.life(row, false);
            if (measured != null) life = measured; // the last month comes last
        }
        Float usual = ChargeReminder.usual(minutes);
        ChargeReminder.Advice advice = ChargeReminder.advice(level, box, life, usual);
        if (advice == ChargeReminder.Advice.NONE) return;
        String left = ChargeReminder.inWords(ChargeReminder.left(level, box, life));
        String text = box == null ? getString(R.string.charge_buds, level, left)
                : getString(R.string.charge_both, box, level, left);
        if (usual != null) {
            text += " " + getString(R.string.charge_usual, ChargeReminder.inWords(usual));
        }
        alert(ALERT_CHARGE, getString(advice == ChargeReminder.Advice.CHARGE_CASE
                ? R.string.charge_case_title : R.string.charge_buds_title), text);
    }

    private static String dateOf(Date date) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(date);
    }

    // Alerts

    private void setBattery(Battery next) {
        // The case only tells its level while it is open, so they may have just been put in.
        if (battery.box == null && next.box != null) ask(link.protocol.askWorn());
        next.dockedLeft = battery.dockedLeft;
        next.dockedRight = battery.dockedRight;
        battery = next;
        keepLevels();
        Integer lowest = battery.lowest();
        if (lowest == null) return;
        if (battery.isResting() || lowest > Battery.LOW) {
            alertedAt = 100;
            return;
        }
        boolean isNews = alertedAt == 100 || (lowest <= VERY_LOW && alertedAt > VERY_LOW);
        if (!isNews || lowest == 0) return;
        alertedAt = lowest;
        if (!option("lowAlert")) return;
        Integer[] minutes = minutesLeft();
        Integer least = minutes[0] == null ? minutes[1]
                : minutes[1] == null ? minutes[0] : Integer.valueOf(Math.min(minutes[0], minutes[1]));
        String text = least == null ? getString(R.string.low_text)
                : getString(R.string.low_text_time, Math.max(5, Math.round(least / 5f) * 5));
        alert(ALERT_LOW, getString(R.string.low_title, deviceName(), lowest), text);
    }

    private void setDocked(Boolean[] docked) {
        if (docked[0] != null) battery.dockedLeft = docked[0];
        if (docked[1] != null) battery.dockedRight = docked[1];
    }

    private final Runnable alertAway = new Runnable() {
        @Override
        public void run() {
            if (connected || adapter == null || !adapter.isEnabled()) return;
            Date lost = new Date(System.currentTimeMillis() - AWAY_AFTER);
            String time = DateFormat.getTimeFormat(EarshotApp.this).format(lost);
            alert(ALERT_AWAY, getString(R.string.away_title, deviceName()),
                    getString(R.string.away_text, time));
        }
    };

    /** Says it once for each version. After that it only shows in the app. */
    private void tellUpdate() {
        String version = updates.version();
        if (version == null || version.equals(saved.getString("update_told", null))) return;
        saved.edit().putString("update_told", version).apply();
        Intent settings = new Intent(this, MainActivity.class)
                .putExtra(MainActivity.PAGE, "app_settings");
        PendingIntent open = PendingIntent.getActivity(this, ALERT_UPDATE, settings,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        alert(ALERT_UPDATE, UPDATE_CHANNEL, getString(R.string.update_title, version),
                getString(R.string.update_text), open);
    }

    private void alert(int id, String title, String text) {
        alert(id, ALERT_CHANNEL, title, text, openApp());
    }

    private void alert(int id, String channel, String title, String text, PendingIntent open) {
        try {
            getSystemService(NotificationManager.class).notify(id,
                    new android.app.Notification.Builder(this, channel)
                            .setSmallIcon(R.drawable.ic_mark)
                            .setColor(getColor(R.color.signal))
                            .setContentTitle(title)
                            .setContentText(text)
                            .setStyle(new android.app.Notification.BigTextStyle().bigText(text))
                            .setContentIntent(open)
                            .setAutoCancel(true)
                            .build());
        } catch (SecurityException e) {
            Log.i("Earshot", "Notifications aren't allowed");
        }
    }

    PendingIntent openApp() {
        return PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    // What the pages show. The names match `state` in state.js.

    boolean isConnected() {
        return connected;
    }

    String mode() {
        return mode;
    }

    String lastCancelling() {
        return lastCancelling;
    }

    Battery battery() {
        return battery;
    }

    private Integer[] minutesLeft() {
        return timeLeft.update(connected, battery, mode, SystemClock.elapsedRealtime());
    }

    /** The last level the case reported, or null. */
    Integer caseLevel() {
        return saved.contains("case_level") ? (Integer) saved.getInt("case_level", 0) : null;
    }

    long caseSeenAt() {
        return saved.getLong("seen_case_at", 0);
    }

    // After a crash

    /** Whether to show CrashActivity instead of the app. */
    boolean hasCrashedAtStart() {
        return startCrashed;
    }

    boolean isBroken() {
        return broken;
    }

    String crashReport() {
        return crashReport;
    }

    /** Someone saw the report and wants to go on. */
    void goOnCarefully() {
        careful = true;
        startCrashed = false;
        LastCrash.forget(saved); // the report stays in Settings until the app closes
    }

    /** Whether the page should do without 3D. */
    boolean isFlat() {
        return careful || saved.getBoolean("flat", false);
    }

    void setStarting(boolean isStarting) {
        LastCrash.setStarting(saved, isStarting);
    }

    /** For someone who tests a model that isn't known yet. */
    String report() {
        return "Earshot " + getString(R.string.version) + " on Android "
                + Build.VERSION.RELEASE + ", " + Build.MANUFACTURER + " " + Build.MODEL + "\n"
                + (link == null ? "" : link.report());
    }

    /** The report as an email, which someone still sends themselves. */
    Intent reportEmail() {
        String name = link == null ? null : link.budsName();
        String subject = getString(R.string.report_subject,
                name == null ? getString(R.string.report_no_buds) : name);
        return new Intent(Intent.ACTION_SENDTO,
                Uri.fromParts("mailto", getString(R.string.maker_email), null))
                .putExtra(Intent.EXTRA_EMAIL, new String[] {getString(R.string.maker_email)})
                .putExtra(Intent.EXTRA_SUBJECT, subject)
                .putExtra(Intent.EXTRA_TEXT, report());
    }

    void copyReport() {
        ClipData clip = ClipData.newPlainText(getString(R.string.app_name), report());
        getSystemService(ClipboardManager.class).setPrimaryClip(clip);
    }

    private Set<String> kept(String key) {
        return new TreeSet<>(saved.getStringSet(key, Collections.<String>emptySet()));
    }

    /** What the buds refused, because they don't have it. */
    private Set<String> lacking() {
        return kept("lacking");
    }

    private Models.Shown shown() {
        Set<String> trying = kept("experimental");
        trying.removeAll(lacking());
        return Models.shown(model(), product(), kept("reported"), trying, lacking());
    }

    /** Which settings to show although the buds don't say that they have them. */
    void setExperimental(Set<String> wanted) {
        Set<String> dropped = kept("experimental");
        dropped.removeAll(wanted);
        dropped.retainAll(Models.EXTRA_KEYS);
        Set<String> lacking = lacking();
        lacking.removeAll(wanted); // the owner wants to try them again
        saved.edit().putStringSet("experimental", wanted).putStringSet("lacking", lacking).apply();
        for (String extra : dropped) { // it would stay on, with nothing left to turn it off
            if (Boolean.TRUE.equals(controls.get(extra))) setSwitch(extra, false, null);
        }
        askExtras(false);
        changed();
    }

    /** The settings only other models have. */
    private void askExtras(boolean canBeep) {
        Set<String> wanted = Models.extras(product());
        wanted.addAll(kept("experimental"));
        byte[] question = link.protocol.askExtras(wanted);
        if (question != null) ask(question);
        if (canBeep || wanted.contains("beepVolume")) ask(link.protocol.askBeep());
    }

    void setBeepVolume(final int level, final Done done) {
        change("beepVolume", level, link.protocol.setBeep(level), Protocol.BEEP_SET, done);
    }

    private JSONObject modelForPages() throws JSONException {
        Set<String> reported =
                saved.getStringSet("reported", Collections.<String>emptySet());
        Models.Shown shown = shown();
        Set<String> refused = new TreeSet<>(lacking());
        refused.retainAll(shown.offer);
        Map<String, List<Integer>> touches = Models.touches(model(), product());
        return new JSONObject()
                .put("name", orNull(model()))
                .put("product", orNull(product()))
                .put("known", isKnownModel())
                .put("levels", new JSONArray(Models.noiseLevels(model(), product())))
                .put("has", shown.isOpen ? JSONObject.NULL : new JSONArray(shown.has))
                .put("listed", new JSONArray(shown.listed))
                .put("codec", isKnownModel() ? "LHDC" : orNull(Features.codec(product())))
                .put("extras", new JSONArray(shown.extras))
                .put("trying", new JSONArray(shown.trying))
                .put("offer", new JSONArray(shown.offer))
                .put("refused", new JSONArray(refused))
                .put("touches", touches == null ? JSONObject.NULL : new JSONObject(touches))
                .put("refusedTouches", new JSONObject(Models.refusedTouches(reported, lacking())));
    }

    /** For someone who wants to report it. */
    void copyCrash() {
        ClipData text = ClipData.newPlainText(getString(R.string.app_name), crashReport);
        getSystemService(ClipboardManager.class).setPrimaryClip(text);
        forgetCrash();
    }

    void forgetCrash() {
        forgetCrashQuietly();
        changed();
    }

    private void forgetCrashQuietly() {
        crashReport = null;
        LastCrash.forget(saved);
    }

    ModelFiles modelFiles() {
        return modelFiles;
    }

    Updates updates() {
        return updates;
    }

    LastSeen lastSeen() {
        return lastSeen;
    }

    /** Minutes, in the form listening.js reads. */
    private JSONObject listeningForPages() throws JSONException {
        JSONObject own = SyncData.log(listening);
        List<JSONObject> logs = sync.others();
        JSONArray devices = Stats.devices(own, logs);
        logs.add(own);
        JSONObject battery = new JSONObject();
        for (Map.Entry<String, float[]> month : sync.withOthers("drain", listening.drain()).entrySet()) {
            Integer noise = ListeningLog.life(month.getValue(), true);
            Integer off = ListeningLog.life(month.getValue(), false);
            if (noise == null && off == null) continue;
            battery.put(month.getKey(), new JSONObject().put("noise", orNull(noise)).put("off", orNull(off)));
        }
        return new JSONObject().put("today", dateOf(new Date()))
                .put("days", Stats.days(logs)).put("devices", devices).put("battery", battery);
    }

    private static Object orNull(Object value) {
        return value == null ? JSONObject.NULL : value;
    }

    JSONObject snapshot() {
        try {
            JSONObject state = new JSONObject(controls);
            state.put("connected", connected);
            boolean isStuck = link != null && link.isStuck();
            String missing = connected ? null : missing();
            state.put("missing", orNull(missing != null || connected ? missing : isStuck ? "stuck" : null));
            state.put("deviceName", deviceName());
            state.put("model", modelForPages());
            state.put("ancMode", mode);
            state.put("lastAncLevel", lastCancelling);
            state.put("battery", new JSONObject()
                    .put("left", orNull(battery.left))
                    .put("right", orNull(battery.right))
                    .put("case", orNull(battery.box))
                    .put("charging_left", battery.isLeftCharging())
                    .put("charging_right", battery.isRightCharging())
                    .put("charging_case", battery.chargingBox)
                    .put("docked_left", battery.dockedLeft)
                    .put("docked_right", battery.dockedRight));
            Integer[] minutes = minutesLeft();
            state.put("batteryEstimate", new JSONObject()
                    .put("left", orNull(minutes[0])).put("right", orNull(minutes[1])));
            state.put("gestures", new JSONObject(gestures));
            state.put("touchLock", touchLock == null ? JSONObject.NULL : new JSONObject(touchLock));
            state.put("listening", listeningForPages());
            state.put("lastSeen", orNull(lastSeen.get()));
            state.put("mayLocate", lastSeen.mayLocateAlways() ? "always"
                    : lastSeen.mayLocate() ? "open" : "no");
            state.put("firmware", new JSONObject(firmware));
            JSONArray list = new JSONArray();
            for (Protocol.Device device : devices) {
                list.put(new JSONObject()
                        .put("name", device.name)
                        .put("mac", device.address)
                        .put("mac_hex", device.code)
                        .put("connected", device.connected)
                        .put("is_this_device", device.isThisDevice)
                        .put("is_playing", device.isPlaying));
            }
            state.put("devices", list);
            state.put("budColor", orNull(saved.getString("color", null)));
            String look = saved.getString("look", null);
            state.put("budLook", look == null ? JSONObject.NULL : new JSONObject(look));
            state.put("eqPreset", saved.getString("eq_preset", "Balanced"));
            JSONArray gains = gains("eq_gains");
            state.put("eqGains", gains == null ? new JSONArray("[0,0,0,0,0,0]") : gains);
            state.put("eqCustomGains", orNull(gains("eq_custom")));
            state.put("eqOwn", ownPresets());
            state.put("eqStatus", equalizerStatus);
            state.put("eqOnBuds", isEqOnBuds());
            state.put("eqWaiting", isEqOnBuds() && saved.getBoolean("eq_waiting", false));
            state.put("hearing", orNull(hearing().optJSONObject("profile")));
            state.put("hearingOn", hearing().optBoolean("on"));
            state.put("abilities", new JSONObject()
                    .put("ring", Boolean.TRUE.equals(controls.get("canRing")))
                    .put("eq", Boolean.TRUE.equals(controls.get("canEq"))));
            state.put("ringing", ringing);
            state.put("sync", syncForPages());
            state.put("reminderHour", reminderHour());
            for (String option : OPTIONS) state.put(option, option(option));
            state.put("hintsSeen", new JSONArray(kept("hints")));
            state.put("themeOverride", themeChoice());
            state.put("update", updates.state());
            state.put("crashed", crashReport != null);
            state.put("version", getString(R.string.version));
            return state;
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
    }
}
