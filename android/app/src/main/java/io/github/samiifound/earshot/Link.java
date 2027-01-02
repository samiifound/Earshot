package io.github.samiifound.earshot;

import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothSocket;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.util.Log;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * The Bluetooth connection to the earbuds. Everything that waits runs on one background thread, in
 * order. News is delivered on the main thread.
 */
@SuppressLint("MissingPermission") // EarshotApp.missing() is checked before every connection
final class Link {
    private static final String TAG = "Earshot";
    private static final UUID CONTROL_SERVICE =
            UUID.fromString("0000079A-D102-11E1-9B23-00025B00A5A5");
    private static final UUID SERIAL_SERVICE = // what many realme buds use
            UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private static final UUID NOTHING_SERVICE = // CMF and Nothing
            UUID.fromString("AEAC4A03-DFF5-498F-843A-34487CF133EB");
    private static final int STUCK_TRIES = 4; // failed ones in a row, while the phone is connected
    private static final int[] QUICK_RETRIES = {500, 1000, 2000}; // ms, while the phone is connected
    private static final int GREETING_TIME = 300; // ms for an answer, before going on without it
    private static final int[] RETRY_SECONDS = {3, 6, 12, 24, 45, 60};

    interface Listener {
        void onLink(boolean connected);

        void onMessage(Protocol.Message message);

        /** {@link #isStuck} changed. */
        void onStuck();

        /** Whether it is worth trying to connect right now. */
        boolean mayConnect();

        /** Whether to keep trying after the usual attempts, because the app is open. */
        boolean isWaiting();

        /** The channel that worked last time, or null. */
        String lastChannel();

        void onChannel(String name);
    }

    /** Something to do on the background thread, with the result handed back on the main one. */
    abstract static class Job {
        abstract boolean run();

        void done(boolean ok) {}
    }

    private static final int MOST_ANSWERS = 6; // of one kind, in a report
    private static final int MOST_CHANGES = 20;

    volatile Protocol protocol = new Protocol(); // the language of these buds
    private final BluetoothAdapter adapter;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private final ArrayBlockingQueue<Protocol.Message> answers = new ArrayBlockingQueue<>(16);
    private volatile int awaited = -1;
    private volatile BluetoothSocket socket;
    private volatile boolean connected;
    private volatile String address;
    private volatile String product; // their number, as they report it
    private volatile int cycleMask; // as the buds have it, with modes the app has no name for
    private volatile String model; // the name the buds give themselves
    private final Map<Integer, List<String>> heard = new TreeMap<>(); // answers, for a report
    private final List<String> changes = new CopyOnWriteArrayList<>(); // tried, for a report
    private final List<String> tries = new CopyOnWriteArrayList<>(); // on the way, for a report
    private int attempts;
    private int failed;
    private volatile boolean stuck;
    private Future<?> next;

    Link(BluetoothAdapter adapter, Listener listener) {
        this.adapter = adapter;
        this.listener = listener;
    }

    boolean isConnected() {
        return connected;
    }

    boolean isCurrent(BluetoothDevice device) {
        return device != null && device.getAddress().equals(address);
    }

    void submit(final Job job) {
        worker.execute(new Runnable() {
            @Override
            public void run() {
                boolean ok = false;
                try {
                    ok = job.run();
                } catch (RuntimeException e) {
                    Log.w(TAG, "A request to the earbuds failed", e);
                }
                final boolean result = ok;
                main.post(new Runnable() {
                    @Override
                    public void run() {
                        job.done(result);
                    }
                });
            }
        });
    }

    // Connection

    /** Tries to connect now, and starts the count of attempts again. */
    synchronized void wake() {
        attempts = 0;
        schedule(0);
    }

    /** Tries again in a moment, unless {@link #rest} is called first. */
    synchronized void wakeSoon() {
        attempts = 0;
        schedule(RETRY_SECONDS[0] * 1000);
    }

    synchronized void rest() {
        if (next != null) next.cancel(false);
        next = null;
    }

    private synchronized void schedule(int milliseconds) {
        if (next != null) next.cancel(false);
        next = worker.schedule(new Runnable() {
            @Override
            public void run() {
                attempt();
            }
        }, milliseconds, TimeUnit.MILLISECONDS);
    }

    private void attempt() {
        if (connected || !listener.mayConnect()) return;
        Future<?> current;
        synchronized (this) {
            current = next;
        }
        boolean done = connect();
        noteResult(done);
        synchronized (this) {
            if (done) { // but it can have been lost again, before anyone asked for another try
                if (!connected && next == current && current != null) schedule(RETRY_SECONDS[0] * 1000);
                return;
            }
            if (failed > 0 && failed <= QUICK_RETRIES.length) { // they have only just arrived
                schedule(QUICK_RETRIES[failed - 1]);
                return;
            }
            if (attempts >= RETRY_SECONDS.length && !listener.isWaiting()) return;
            int wait = RETRY_SECONDS[Math.min(attempts, RETRY_SECONDS.length - 1)];
            attempts++;
            schedule(wait * 1000);
        }
    }

    private void noteResult(boolean done) {
        BluetoothDevice device = done ? null : findBuds();
        failed = device != null && isInUse(device) ? failed + 1 : 0;
        boolean isStuck = failed >= STUCK_TRIES;
        if (isStuck == stuck) return;
        stuck = isStuck;
        main.post(new Runnable() {
            @Override
            public void run() {
                listener.onStuck();
            }
        });
    }

    /** The buds are connected to this phone, but they don't let Earshot in. */
    boolean isStuck() {
        return stuck;
    }

    /** The paired earbuds, or null: the ones in use if there are more, and else a Buds Air 7. */
    BluetoothDevice findBuds() {
        BluetoothDevice best = null;
        int bestScore = 0;
        try {
            for (BluetoothDevice device : adapter.getBondedDevices()) {
                int score = score(device);
                if (score > bestScore) {
                    best = device;
                    bestScore = score;
                }
            }
        } catch (SecurityException e) {
            return null; // the permission was taken away meanwhile
        }
        return best;
    }

    static int score(BluetoothDevice device) {
        String name = device.getName();
        int score = Models.isAir7(name) ? 5 : Models.isSupported(name) ? 1 : 0;
        if (score > 0 && isInUse(device)) score += 10;
        ParcelUuid[] services = device.getUuids();
        if (services != null) {
            for (ParcelUuid service : services) {
                if (service.getUuid().equals(CONTROL_SERVICE)) return score + 2;
            }
        }
        return score;
    }

    /** Whether the phone itself is connected to it. Android has no public way to ask. */
    static boolean isInUse(BluetoothDevice device) {
        try {
            return Boolean.TRUE.equals(BluetoothDevice.class.getMethod("isConnected").invoke(device));
        } catch (ReflectiveOperationException | RuntimeException e) {
            return false;
        }
    }

    private boolean connect() {
        BluetoothDevice device = findBuds();
        if (device == null) return false;
        product = null;
        model = Models.isSupported(device.getName()) ? device.getName() : null;
        tries.clear();
        boolean isNothing = Models.isNothing(model);
        protocol = isNothing ? new NothingProtocol() : new Protocol();
        if (isNothing) return tryChannel(device, NOTHING_SERVICE, "control");
        boolean usesSerial = Models.usesSerial(model);
        boolean serialFirst = usesSerial && "serial".equals(listener.lastChannel());
        if (serialFirst && tryChannel(device, SERIAL_SERVICE, "serial")) return true;
        if (tryChannel(device, CONTROL_SERVICE, "control")) return true;
        return usesSerial && !serialFirst && tryChannel(device, SERIAL_SERVICE, "serial");
    }

    private boolean tryChannel(BluetoothDevice device, UUID service, String name) {
        BluetoothSocket opened = open(device, service, true);
        if (opened == null) opened = open(device, service, false);
        if (opened == null) {
            tries.add(name + ": no connection");
            return false;
        }
        synchronized (heard) {
            heard.clear();
        }
        socket = opened;
        address = device.getAddress();
        startReading(opened);
        // Something else may be listening on a general channel, so there the buds have to answer.
        boolean mustAnswer = service.equals(SERIAL_SERVICE);
        if (!sayHello(mustAnswer ? 1500 : GREETING_TIME) && mustAnswer) {
            tries.add(name + ": no answer");
            leave(opened);
            return false;
        }
        synchronized (this) {
            connected = socket == opened; // or it was lost meanwhile
        }
        if (connected) {
            listener.onChannel(name);
            main.post(new Runnable() { // the app doesn't have to wait for all the answers
                @Override
                public void run() {
                    if (connected) listener.onLink(true);
                }
            });
            askEverything();
            tries.add(name + (connected ? ": connected" : ": lost"));
            return true;
        }
        tries.add(name + ": lost");
        return false;
    }

    /** Closes a channel that turned out to be the wrong one. The app never heard of it. */
    private void leave(BluetoothSocket opened) {
        synchronized (this) {
            if (socket == opened) socket = null;
        }
        close(opened);
    }

    private BluetoothSocket open(BluetoothDevice device, UUID service, boolean secure) {
        BluetoothSocket candidate = null;
        try {
            candidate = secure
                    ? device.createRfcommSocketToServiceRecord(service)
                    : device.createInsecureRfcommSocketToServiceRecord(service);
            candidate.connect();
            return candidate;
        } catch (IOException | RuntimeException e) {
            Log.i(TAG, "Couldn't connect: " + e.getMessage());
            close(candidate);
            return null;
        }
    }

    /** Whether they answer. Right after connecting, they can miss the first one. */
    private boolean sayHello(int patience) {
        return ask(protocol.hello(), Protocol.ABILITIES, GREETING_TIME) != null
                || ask(protocol.hello(), Protocol.ABILITIES, patience) != null;
    }

    /** Asks for all that the app shows, the battery first. */
    private void askEverything() {
        send(protocol.auth());
        if (ask(protocol.askBattery(), Protocol.BATTERY, GREETING_TIME) == null) {
            send(protocol.askBattery()); // the token may have kept them busy
        }
        // The number decides how the next answers are read.
        if (!isKnown()) ask(protocol.askProduct(), Protocol.PRODUCT);
        if (Models.isNothing(model)) { // only ask for what this model has
            if (!Models.noiseLevels(model, product).isEmpty()) send(protocol.askNoise());
            for (String name : Features.of(product)) {
                byte[] question = protocol.askSwitch(name);
                if (question == null) continue;
                pause(100);
                send(question);
            }
            return;
        }
        byte[][] questions = {
            protocol.askNoise(),
            protocol.askWorn(),
            protocol.askGestures(!isKnown()),
            protocol.askNoiseCycle(),
            protocol.askFeatures(),
            protocol.askVolumeEnhancer(),
            protocol.askDevices(),
            protocol.askFirmware(),
            protocol.askColor(),
            protocol.askProduct(),
        };
        for (byte[] question : questions) {
            send(question);
            if (!isKnown()) pause(50); // some buds take only one question at a time
        }
    }

    private static void pause(long milliseconds) {
        try {
            Thread.sleep(milliseconds);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    /** The name the earbuds give themselves, or null if it doesn't say which model they are. */
    String model() {
        return model;
    }

    String product() {
        return product;
    }

    int cycleMask() {
        return cycleMask;
    }

    /** A Buds Air 7, or buds whose own name isn't known. */
    boolean isKnown() {
        return model == null || Models.isAir7(model);
    }

    /** What the buds are called, or null if they aren't paired. */
    String budsName() {
        BluetoothDevice device = findBuds();
        return device == null ? null : device.getName();
    }

    /**
     * What a tester sends: how the connection went and what the buds answered. It leaves out
     * addresses and the names of other devices.
     */
    String report() {
        BluetoothDevice device = findBuds();
        StringBuilder text = new StringBuilder("Buds: ");
        text.append(device == null ? "not found" : device.getName());
        text.append(", ").append(product == null ? "no number" : product);
        text.append("\nPhone says: ");
        text.append(device != null && isInUse(device) ? "connected" : "not connected");
        for (String line : tries) text.append("\nTried ").append(line);
        for (String line : changes) text.append("\nSet ").append(line);
        synchronized (heard) {
            for (Map.Entry<Integer, List<String>> entry : heard.entrySet()) {
                for (String answer : entry.getValue()) {
                    text.append(String.format("\n%04X: ", entry.getKey())).append(answer);
                }
            }
        }
        return text.toString();
    }

    /** Remembers for a report which setting someone tried, and what the buds said. */
    void noteChange(String name, Object value, Protocol.Message answer) {
        changes.add(name + " " + value + ": " + (answer == null ? "no answer" : hex(answer.payload)));
        if (changes.size() > MOST_CHANGES) changes.remove(0);
    }

    private static String hex(byte[] bytes) {
        StringBuilder text = new StringBuilder();
        for (byte value : bytes) text.append(String.format("%02x", value));
        return text.toString();
    }

    /** Closes the connection. Safe to call from any thread. */
    void drop() {
        BluetoothSocket old;
        synchronized (this) {
            old = socket;
            socket = null;
            if (old == null) return;
            connected = false;
        }
        close(old);
        main.post(new Runnable() {
            @Override
            public void run() {
                if (!connected) listener.onLink(false);
            }
        });
    }

    private static void close(BluetoothSocket socket) {
        if (socket == null) return;
        try {
            socket.close();
        } catch (IOException | RuntimeException e) {
            Log.i(TAG, "Couldn't close: " + e.getMessage());
        }
    }

    // Messages

    private void startReading(final BluetoothSocket source) {
        new Thread("earbuds") {
            @Override
            public void run() {
                Protocol.Reader reader = protocol.reader();
                byte[] buffer = new byte[512];
                try {
                    InputStream in = source.getInputStream();
                    int count;
                    while (source == socket && (count = in.read(buffer)) >= 0) {
                        read(reader, buffer, count);
                    }
                } catch (IOException | RuntimeException e) { // some phones close it while it is read
                    Log.i(TAG, "The connection ended: " + e.getMessage());
                }
                if (source == socket) drop();
            }
        }.start();
    }

    private void read(Protocol.Reader reader, byte[] buffer, int count) {
        try {
            for (Protocol.Message message : reader.add(buffer, count)) handle(message);
        } catch (RuntimeException e) { // a message this app doesn't understand
            Log.w(TAG, "Skipped a message", e);
        }
    }

    private void handle(final Protocol.Message message) {
        if (message.command >= 0x8000 && message.command != Protocol.DEVICES) {
            synchronized (heard) {
                List<String> answers = heard.get(message.command);
                if (answers == null) heard.put(message.command, answers = new ArrayList<>());
                String answer = hex(message.payload);
                answers.remove(answer);
                answers.add(answer);
                if (answers.size() > MOST_ANSWERS) answers.remove(0);
            }
        }
        if (message.product() != null) product = message.product();
        if (!isKnown()) readNoise(message);
        if (message.command == awaited) answers.offer(message);
        // Other models can have more bands, so their equalizer stays on the phone.
        if (!isKnown()) message.values.remove("canEq");
        boolean canEq = Boolean.TRUE.equals(message.values.get("canEq"));
        if (isKnown() && (canEq || message.command == Protocol.EQ_CHANGED)) {
            send(protocol.askPresets());
        }
        if (message.values.isEmpty()) return;
        main.post(new Runnable() {
            @Override
            public void run() {
                listener.onMessage(message);
            }
        });
    }

    /** Puts the noise mode of OPPO and OnePlus buds into the app's own terms. */
    private void readNoise(Protocol.Message message) {
        Models.NoiseTable table = Models.noiseTable(product);
        if (table == null && !Models.noiseLevels(model, product).isEmpty()) return; // realme or CMF
        message.values.remove("ancMode");
        message.values.remove("ancCycleMask");
        if (table == null) return;
        String mode = table.modeOf(message.noiseMask(1));
        if (mode != null) message.values.put("ancMode", mode);
        int cycle = message.noiseMask(2);
        if (cycle != 0 && table.hasCycle()) {
            cycleMask = cycle;
            message.values.put("ancCycleMask", table.cycleForPages(cycle));
        }
    }

    boolean send(byte[] message) {
        BluetoothSocket current = socket;
        if (current == null) return false;
        if (message.length == 0) return true; // a question these buds don't know
        try {
            current.getOutputStream().write(message);
            return true;
        } catch (IOException | RuntimeException e) {
            Log.i(TAG, "Couldn't send: " + e.getMessage());
            drop();
            return false;
        }
    }

    /** Whether the buds answered and agreed. Only for jobs on the background thread. */
    boolean isAccepted(byte[] message, int answer) {
        Protocol.Message reply = ask(message, answer);
        return reply != null && !reply.isRefusal();
    }

    /** Sends a message and waits for its answer, or null. Only for jobs on the background thread. */
    Protocol.Message ask(byte[] message, int answer) {
        return ask(message, answer, 1500);
    }

    private Protocol.Message ask(byte[] message, int answer, int patience) {
        if (message.length == 0) return null;
        answers.clear();
        awaited = answer;
        try {
            return send(message) ? answers.poll(patience, TimeUnit.MILLISECONDS) : null;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return null;
        } finally {
            awaited = -1;
        }
    }
}
