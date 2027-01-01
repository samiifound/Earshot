package io.github.samiifound.earshot;

import java.io.BufferedOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Waits for Earshot on a PC in the same Wi-Fi network to connect, and then tells it when something
 * changes here. It only answers someone who knows the key, and nothing leaves the network.
 * wifi_sync.py is the other end, and describes the messages.
 */
final class SyncServer {
    static final int PORT = 47815;
    private static final byte[] HELLO = ascii("EARSHOT2");
    private static final int TIMEOUT = 5000;
    private static final int QUIET = 120000; // the PC asks more often than this if it is there
    private static final int MOST_VISITORS = 4;
    private static final int BIGGEST = 1 << 20;

    interface Exchange {
        /** Takes what the PC sent and returns the answer, or null to give none. */
        byte[] exchange(byte[] received);

        /** The PC is no longer connected. */
        void onLeft();
    }

    private final Seal seal;
    private final Exchange exchange;
    private final int port;
    private final Set<Visit> visits = Collections.synchronizedSet(new HashSet<Visit>());
    private final ExecutorService outbox = Executors.newSingleThreadExecutor();
    private volatile DatagramSocket asked;
    private volatile ServerSocket visited;
    private volatile boolean running = true;

    SyncServer(byte[] key, int port, Exchange exchange) {
        this.seal = new Seal(key);
        this.port = port;
        this.exchange = exchange;
    }

    static byte[] ascii(String text) {
        return text.getBytes(StandardCharsets.US_ASCII);
    }

    void start() {
        new Thread("sync") {
            @Override
            public void run() {
                try {
                    visited = new ServerSocket(0);
                    asked = new DatagramSocket(null);
                    asked.setReuseAddress(true);
                    asked.bind(new InetSocketAddress(port));
                    if (running) receiveVisits();
                    while (running) answerQuestion();
                } catch (IOException | RuntimeException e) {
                    // The network went away, or stop() closed the sockets.
                } finally {
                    running = false;
                    close();
                }
            }
        }.start();
    }

    void stop() {
        running = false;
        close();
        outbox.shutdown();
    }

    boolean isRunning() {
        return running;
    }

    boolean hasVisitor() {
        return !visits.isEmpty();
    }

    /** Something changed on this phone, so the PC should ask for it. */
    void tellNews() {
        if (outbox.isShutdown()) return;
        for (final Visit visit : visitors()) {
            outbox.execute(new Runnable() {
                @Override
                public void run() {
                    visit.say('n');
                }
            });
        }
    }

    private List<Visit> visitors() {
        synchronized (visits) {
            return new ArrayList<>(visits);
        }
    }

    private void close() {
        DatagramSocket questions = asked;
        ServerSocket door = visited;
        if (questions != null) questions.close();
        try {
            if (door != null) door.close();
        } catch (IOException e) {
            // Nothing is left to close then.
        }
        for (Visit visit : visitors()) visit.end();
    }

    /** "Is there anyone who knows this key?" */
    private void answerQuestion() throws IOException {
        DatagramPacket packet = new DatagramPacket(new byte[256], 256);
        asked.receive(packet);
        byte[] data = Arrays.copyOf(packet.getData(), packet.getLength());
        if (data.length != 56 || !Arrays.equals(HELLO, Arrays.copyOf(data, 8))) return;
        byte[] ask = Arrays.copyOfRange(data, 8, 24);
        byte[] tag = Arrays.copyOfRange(data, 24, 56);
        if (!MessageDigest.isEqual(tag, seal.tag(ascii("find"), ask))) return;
        byte[] here = ByteBuffer.allocate(2).putShort((short) visited.getLocalPort()).array();
        byte[] answer = Seal.join(HELLO, here, seal.tag(ascii("here"), ask, here));
        try {
            asked.send(new DatagramPacket(answer, answer.length, packet.getSocketAddress()));
        } catch (IOException e) {
            if (!running) throw e; // otherwise only this answer got lost
        }
    }

    private void receiveVisits() {
        new Thread("sync visits") {
            @Override
            public void run() {
                while (running) {
                    try {
                        Visit visit = new Visit(visited.accept());
                        if (visits.size() < MOST_VISITORS) visit.start();
                        else visit.end();
                    } catch (IOException e) {
                        if (visited.isClosed()) return; // otherwise only this visit failed
                    }
                }
            }
        }.start();
    }

    /** One PC, for as long as it stays connected. */
    private final class Visit extends Thread {
        private final Socket socket;
        private final DataOutputStream out;

        Visit(Socket socket) throws IOException {
            super("sync visit");
            this.socket = socket;
            out = new DataOutputStream(new BufferedOutputStream(socket.getOutputStream()));
        }

        @Override
        public void run() {
            try {
                socket.setTcpNoDelay(true);
                socket.setSoTimeout(TIMEOUT);
                serve(new DataInputStream(socket.getInputStream()));
            } catch (IOException | RuntimeException e) {
                // It left, or stop() closed the socket.
            } finally {
                end();
                if (visits.remove(this)) exchange.onLeft();
            }
        }

        void end() {
            try {
                socket.close();
            } catch (IOException e) {
                // Then it was closed already.
            }
        }

        synchronized void say(int word) {
            try {
                out.write(word);
                out.flush();
            } catch (IOException e) {
                end();
            }
        }

        private synchronized void answer(byte[] reply) throws IOException {
            out.write('a');
            out.writeInt(reply.length);
            out.write(reply);
            out.flush();
        }

        private void serve(DataInputStream in) throws IOException {
            byte[] challenge = seal.randomBytes(16);
            out.write(challenge);
            out.flush();
            for (int round = 1; running; ) {
                int word = in.read();
                if (word == 'p') {
                    say('o');
                    continue;
                }
                if (word != 'r') return;
                int size = in.readInt();
                if (size < 0 || size > BIGGEST) return;
                byte[] sealed = new byte[size];
                in.readFully(sealed);
                byte[] count = ByteBuffer.allocate(4).putInt(round++).array();
                byte[] occasion = Seal.join(challenge, count);
                byte[] received = seal.open(Seal.join(ascii("from the PC"), occasion), sealed);
                byte[] answer = received == null ? null : exchange.exchange(received);
                if (answer == null) return;
                byte[] start = Arrays.copyOf(sealed, Seal.START);
                answer(seal.close(Seal.join(ascii("from the phone"), occasion, start), answer));
                socket.setSoTimeout(QUIET); // it proved that it knows the key
                visits.add(this);
            }
        }
    }
}
