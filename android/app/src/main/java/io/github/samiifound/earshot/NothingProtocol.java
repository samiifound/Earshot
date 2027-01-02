package io.github.samiifound.earshot;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The Bluetooth messages of CMF and Nothing earbuds and headphones, in terms of Protocol.
 *
 * <p>A message: 55 60 01 | command (2) | payload length (2) | sequence | payload | CRC-16 (2).
 * Numbers are little-endian. Questions are C0xx and their answers 40xx, settings are F0xx and the
 * answers to those 70xx, and news is E0xx.
 *
 * <p>The rest of the app asks for things as it does with other earbuds. Whatever these don't have
 * becomes an empty message, which is never sent. The Windows app has the same in
 * nothing_protocol.py.
 */
final class NothingProtocol extends Protocol {
    private static final int CHECKED = 0x20; // in the second byte: a checksum follows the payload
    private static final int MOST = 1024; // a longer payload isn't the start of a real message
    private static final int ANSWER = 0x8000; // an answer's number is this much lower

    private static final int ASK_MODEL = 0xC01C;
    private static final int ASK_LEVELS = 0xC007;
    private static final int ASK_MODE = 0xC01E;
    private static final int SET_MODE = 0xF00F;
    private static final int LEVELS_NEWS = 0xE001;
    private static final int MODE_NEWS = 0xE003;
    private static final int IN_EAR = 1; // its number in a list of settings

    private static final Map<Integer, String> NOISE = new LinkedHashMap<>();
    private static final Map<Integer, String> QUESTIONS = new LinkedHashMap<>();
    private static final Map<Integer, String> COMMANDS = new LinkedHashMap<>();

    static {
        NOISE.put(1, "ANC_MAX");
        NOISE.put(2, "ANC_MODERATE");
        NOISE.put(3, "ANC_MILD");
        NOISE.put(4, "ANC_ADAPTIVE");
        NOISE.put(5, "OFF");
        NOISE.put(7, "TRANSPARENCY");

        QUESTIONS.put(0xC00E, "inEar");
        QUESTIONS.put(0xC041, "gameMode");
        QUESTIONS.put(0xC04E, "bassBoost");
        QUESTIONS.put(0xC04F, "spatialAudio");

        COMMANDS.put(0xF004, "inEar");
        COMMANDS.put(0xF040, "gameMode");
        COMMANDS.put(0xF051, "bassBoost");
        COMMANDS.put(0xF052, "spatialAudio");
    }

    private int sequence;
    private volatile int bassLevel = 6; // as they report it, to send along

    // Messages to the buds

    /** Only the questions that both kinds have. The others are below. */
    @Override
    byte[] build(int command, byte... payload) {
        if (command == ASK_PRODUCT) return message(ASK_MODEL);
        if (command == ASK_BATTERY) return message(ASK_LEVELS);
        return new byte[0];
    }

    private synchronized byte[] message(int command, int... payload) {
        sequence = sequence % 255 + 1;
        int size = payload.length;
        byte[] out = new byte[10 + size];
        byte[] head = bytes(0x55, 0x60, 0x01, command, command >> 8, size, size >> 8, sequence);
        System.arraycopy(head, 0, out, 0, 8);
        System.arraycopy(bytes(payload), 0, out, 8, size);
        int sum = checksum(out, 0, 8 + size);
        out[8 + size] = (byte) sum;
        out[9 + size] = (byte) (sum >> 8);
        return out;
    }

    private static int checksum(byte[] data, int start, int end) {
        int crc = 0xFFFF;
        for (int i = start; i < end; i++) {
            crc ^= data[i] & 0xFF;
            for (int bit = 0; bit < 8; bit++) crc = (crc & 1) != 0 ? crc >> 1 ^ 0xA001 : crc >> 1;
        }
        return crc;
    }

    @Override
    byte[] askNoise() {
        return message(ASK_MODE);
    }

    @Override
    byte[] setNoise(String mode) {
        return NOISE.containsValue(mode) ? message(SET_MODE, 1, keyOf(NOISE, mode), 0) : new byte[0];
    }

    @Override
    byte[] askExtras(Set<String> names) {
        return null; // askSwitch does that
    }

    @Override
    byte[] askSwitch(String name) {
        return QUESTIONS.containsValue(name) ? message(keyOf(QUESTIONS, name)) : null;
    }

    @Override
    byte[] setSwitch(String name, boolean on) {
        switch (name) {
            case "inEar":
                return message(keyOf(COMMANDS, name), 1, IN_EAR, on ? 1 : 0);
            case "gameMode":
                return message(keyOf(COMMANDS, name), on ? 1 : 2, 0);
            case "bassBoost":
                return message(keyOf(COMMANDS, name), on ? 1 : 0, bassLevel);
            case "spatialAudio":
                return message(keyOf(COMMANDS, name), on ? 1 : 0);
            default:
                return new byte[0];
        }
    }

    // Messages from the buds

    @Override
    Reader reader() {
        return new Reader() {
            private byte[] pending = new byte[0];

            @Override
            List<Message> add(byte[] received, int count) {
                byte[] data = Arrays.copyOf(pending, pending.length + count);
                System.arraycopy(received, 0, data, pending.length, count);
                List<Message> messages = new ArrayList<>();
                int start = 0;
                while (start < data.length) {
                    if (at(data, start) != 0x55) {
                        start++;
                        continue;
                    }
                    if (start + 8 > data.length) break;
                    int size = at(data, start + 5) | at(data, start + 6) << 8;
                    if (size > MOST) {
                        start++;
                        continue;
                    }
                    int body = start + 8 + size;
                    boolean isChecked = (at(data, start + 1) & CHECKED) != 0;
                    int end = body + (isChecked ? 2 : 0);
                    if (end > data.length) break;
                    if (isChecked
                            && checksum(data, start, body) != (at(data, body) | at(data, body + 1) << 8)) {
                        start++;
                        continue;
                    }
                    int command = at(data, start + 3) | at(data, start + 4) << 8;
                    messages.add(decode(command, Arrays.copyOfRange(data, start + 8, body)));
                    start = end;
                }
                pending = Arrays.copyOfRange(data, start, data.length);
                return messages;
            }
        };
    }

    /** Reads one message, as the answer that other earbuds would have given. */
    private Message decode(int command, byte[] payload) {
        if (command == SET_MODE - ANSWER) return new Message(NOISE_SET, bytes(0));
        if (COMMANDS.containsKey(command + ANSWER)) return new Message(FEATURE_SET, bytes(0));

        if (command == ASK_MODEL - ANSWER && payload.length >= 2) {
            return new Message(PRODUCT, bytes(0, payload[0], payload[1]));
        }
        if (command == ASK_LEVELS - ANSWER || command == LEVELS_NEWS) {
            Message message = new Message(command == LEVELS_NEWS ? NEWS : BATTERY, payload);
            decodeLevels(payload, message.values);
            return message;
        }
        if (command == ASK_MODE - ANSWER || command == MODE_NEWS) {
            Message message = new Message(command == MODE_NEWS ? NEWS : Protocol.NOISE, payload);
            if (payload.length >= 2 && payload[0] == 1 && NOISE.containsKey(at(payload, 1))) {
                message.values.put("ancMode", NOISE.get(at(payload, 1)));
            }
            return message;
        }
        String name = QUESTIONS.get(command + ANSWER);
        if (name == null) return new Message(command, payload);
        Message message = new Message(FEATURES, payload);
        Boolean on = decodeSwitch(name, payload);
        if (on != null) message.values.put(name, on);
        return message;
    }

    /** Count, then part and level for each. The top bit of a level means charging. */
    private static void decodeLevels(byte[] payload, Map<String, Object> values) {
        Battery battery = new Battery();
        boolean known = false;
        for (int i = 1; i + 1 < payload.length; i += 2) {
            int part = at(payload, i);
            int level = at(payload, i + 1) & 0x7F;
            boolean charging = (at(payload, i + 1) & 0x80) != 0;
            boolean isWhole = part == 6; // headphones
            if (level > 100 || !isWhole && (part < 2 || part > 4)) continue;
            known = true;
            if (part == 2 || isWhole) {
                battery.left = level;
                battery.chargingLeft = charging;
            }
            if (part == 3 || isWhole) {
                battery.right = level;
                battery.chargingRight = charging;
            }
            if (part == 4) {
                battery.box = level;
                battery.chargingBox = charging;
            }
        }
        if (known) values.put("battery", battery);
    }

    /** Null if they don't have it. */
    private Boolean decodeSwitch(String name, byte[] payload) {
        int value = -1;
        if (name.equals("inEar")) { // a count, then a number and a value for each setting
            for (int i = 1; i + 1 < payload.length; i += 2) {
                if (at(payload, i) == IN_EAR) value = at(payload, i + 1);
            }
        } else if (payload.length > 0) {
            value = at(payload, 0);
        }
        // At level 0 it would be on without doing anything.
        if (name.equals("bassBoost") && payload.length >= 2 && payload[1] != 0) {
            bassLevel = at(payload, 1);
        }
        if (value < 0 || value > (name.equals("gameMode") ? 2 : 1)) return null;
        return value == 1;
    }
}
