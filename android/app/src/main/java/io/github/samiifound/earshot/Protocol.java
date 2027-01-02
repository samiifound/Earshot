package io.github.samiifound.earshot;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The Bluetooth messages of realme, OPPO and OnePlus earbuds (OPOv1, as used by HeyMelody).
 *
 * <p>A message: AA | length | 00 00 | command (2) | sequence | payload length (2) | payload. Numbers
 * are little-endian. The length counts everything after itself.
 */
class Protocol {
    static final int SYNC = 0xAA;

    static final int HELLO = 0x0100;
    static final int ASK_PRODUCT = 0x0103;
    static final int ASK_FIRMWARE = 0x0105;
    static final int ASK_BATTERY = 0x0106;
    static final int ASK_GESTURES = 0x0108;
    static final int ASK_WORN = 0x0109;
    static final int ASK_COLOR = 0x010B;
    static final int ASK_NOISE = 0x010C;
    static final int ASK_FEATURES = 0x010D;
    static final int ASK_EQ = 0x010F;
    static final int ASK_VOLUME_ENHANCER = 0x0110;
    static final int ASK_DEVICES = 0x0112;
    static final int ASK_EQ_PRESETS = 0x0122;
    static final int ASK_BEEP = 0x0130;
    static final int RING = 0x0400;
    static final int SET_GESTURE = 0x0401;
    static final int SET_FEATURE = 0x0403;
    static final int SET_NOISE = 0x0404;
    static final int SELECT_EQ = 0x0406;
    static final int SET_VOLUME_ENHANCER = 0x0407;
    static final int DEVICE_ACTION = 0x040B;
    static final int SET_BEEP = 0x0427;
    static final int SET_EQ_PRESET = 0x0418;
    static final int AUTH = 0x8500;

    static final int NEWS = 0x0204; // sent by the buds on their own when something changes
    static final int EQ_CHANGED = 0x0504;
    static final int ABILITIES = 0x8100;
    static final int PRODUCT = 0x8103;
    static final int FIRMWARE = 0x8105;
    static final int BATTERY = 0x8106;
    static final int GESTURES = 0x8108;
    static final int WORN = 0x8109;
    static final int COLOR = 0x810B;
    static final int NOISE = 0x810C;
    static final int FEATURES = 0x810D;
    static final int EQ = 0x810F;
    static final int VOLUME_ENHANCER = 0x8110;
    static final int DEVICES = 0x8112;
    static final int EQ_PRESETS = 0x8122;
    static final int BEEP = 0x8130;
    static final int RING_SET = 0x8400;
    static final int GESTURE_SET = 0x8401;
    static final int FEATURE_SET = 0x8403;
    static final int NOISE_SET = 0x8404;
    static final int EQ_SELECTED = 0x8406;
    static final int VOLUME_ENHANCER_SET = 0x8407;
    static final int EQ_PRESET_SET = 0x8418;
    static final int BEEP_SET = 0x8427;

    // The buds answer the greeting with a row of bits, one for each group of commands they know.
    private static final int[] CAN_RING = {5};
    private static final int[] CAN_SET_NOISE = {8};
    private static final int[] CAN_BEEP = {57};
    private static final int[] CAN_EQ = {10, 34};
    static final int[] EQ_HZ = {62, 250, 1000, 4000, 8000, 16000};
    static final int EQ_LIMIT = 6;

    static final int CYCLE_ALL = 0x0B; // off 1, transparency 2, noise cancelling 8
    static final List<String> SIDES = Arrays.asList("left", "right");
    static final List<String> TOUCHES = 
            Arrays.asList("single", "double", "triple", "hold", "slide", "long");

    /** Noise modes by their code, named as the pages know them. */
    static final Map<Integer, String> MODES = new LinkedHashMap<>();

    /** Switches by their code, named as the pages know them. */
    static final Map<Integer, String> SWITCHES = new LinkedHashMap<>();
    // On other models only. They are asked for apart: some buds hang up on a long question.
    static final Map<Integer, String> EXTRAS = new LinkedHashMap<>();

    static {
        MODES.put(0x01, "OFF");
        MODES.put(0x02, "TRANSPARENCY");
        MODES.put(0x04, "ANC_MILD");
        MODES.put(0x08, "ANC_MAX");
        MODES.put(0x10, "ANC_MODERATE");
        MODES.put(0x20, "ANC_SMART");

        SWITCHES.put(0x04, "inEar");
        SWITCHES.put(0x06, "gameMode");
        SWITCHES.put(0x08, "autoAnswer");
        SWITCHES.put(0x09, "voiceEnhancement");
        SWITCHES.put(0x11, "dualEnabled");
        SWITCHES.put(0x18, "hiRes");
        SWITCHES.put(0x1A, "windNoise");
        SWITCHES.put(0x1B, "spatialAudio");

        EXTRAS.put(0x16, "lostAlert");
        EXTRAS.put(0x1C, "smartVolume");
        EXTRAS.put(0x1D, "bassBoost");
        EXTRAS.put(0x26, "findPhone");
        EXTRAS.put(0x32, "conversation");
        EXTRAS.put(0x37, "swiftPair");
        EXTRAS.put(0x3A, "sleepPause");
        EXTRAS.put(0x3B, "headGestures");
    }

    private static final byte[] AUTH_TOKEN = bytes(0x00, 0xB5, 0x50, 0xA0, 0x69); // same for all
    private static final int TOUCH_AREA = 0x01;
    // Every touch action the app has a name for; see GESTURE_LABELS in state.js.
    private static final byte[] SWIPE_ACTIONS = {0x0A, 0x07}; // tracks and volume
    private static final byte[] TOUCH_ACTIONS =
            bytes(0x1F, 0x1B, 0x1A, 0x11, 0x0D, 0x0C, 0x0B, 0x08, 0x06, 0x05, 0x04, 0x03, 0x01, 0x00);

    /** One message from the buds. Values the app understands are in {@code values}. */
    static final class Message {
        final int command;
        final byte[] payload;
        final Map<String, Object> values = new LinkedHashMap<>();

        Message(int command, byte[] payload) {
            this.command = command;
            this.payload = payload;
        }

        /** The product id of the earbuds, or null if this isn't that answer. */
        String product() {
            if (command != PRODUCT || payload.length < 3 || payload[0] != 0) return null;
            if (payload.length == 3) return String.format("%02X%02X", payload[2], payload[1]);
            return String.format("%02X%02X%02X", payload[3], payload[2], payload[1]);
        }

        /** The mask in an answer about noise control: 1 for the mode, 2 for the cycle. Or 0. */
        int noiseMask(int what) {
            int start = command == NOISE || command == NEWS && payload.length > 0 && payload[0] == 3
                    ? 1 : payload.length;
            if (start + 2 >= payload.length || payload[start] != what || payload[start + 1] != 1) {
                return 0;
            }
            int mask = 0;
            for (int i = 0; i < 4 && start + 2 + i < payload.length; i++) {
                mask |= (payload[start + 2 + i] & 0xFF) << 8 * i;
            }
            return mask;
        }

        boolean isRefusal() {
            return payload.length > 0 && payload[0] != 0;
        }
    }

    /** An equalizer preset saved on the buds. */
    static final class Preset {
        int id;
        boolean selected;
        String name;
        int[] gains;
    }

    /** Another phone or computer the buds are paired with. */
    static final class Device {
        String name;
        String address;
        String code; // the address in the order the buds sent it
        boolean connected;
        boolean isThisDevice;
        boolean isPlaying;
    }

    private int sequence;

    static byte[] bytes(int... values) {
        byte[] out = new byte[values.length];
        for (int i = 0; i < values.length; i++) out[i] = (byte) values[i];
        return out;
    }

    static int keyOf(Map<Integer, String> names, String name) {
        for (Map.Entry<Integer, String> entry : names.entrySet()) {
            if (entry.getValue().equals(name)) return entry.getKey();
        }
        throw new IllegalArgumentException(name);
    }

    // Messages to the buds

    synchronized byte[] build(int command, byte... payload) {
        sequence = sequence % 255 + 1;
        int size = payload.length;
        byte[] out = new byte[9 + size];
        byte[] head = bytes(SYNC, 7 + size, 0, 0, command, command >> 8, sequence, size, size >> 8);
        System.arraycopy(head, 0, out, 0, 9);
        System.arraycopy(payload, 0, out, 9, size);
        return out;
    }

    byte[] hello() {
        return build(HELLO);
    }

    byte[] auth() {
        return build(AUTH, AUTH_TOKEN);
    }

    byte[] askBattery() {
        return build(ASK_BATTERY);
    }

    byte[] askProduct() {
        return build(ASK_PRODUCT);
    }

    byte[] askFirmware() {
        return build(ASK_FIRMWARE);
    }

    byte[] askColor() {
        return build(ASK_COLOR);
    }

    byte[] askNoise() {
        return build(ASK_NOISE, bytes(0x01, 0x01));
    }

    byte[] askNoiseCycle() {
        return build(ASK_NOISE, bytes(0x02, 0x01));
    }

    /** Swipes: only other models have them. */
    byte[] askGestures(boolean withSwipes) {
        ByteArrayOutputStream actions = new ByteArrayOutputStream();
        actions.write(TOUCH_ACTIONS.length + (withSwipes ? SWIPE_ACTIONS.length : 0));
        actions.write(TOUCH_ACTIONS, 0, TOUCH_ACTIONS.length);
        if (withSwipes) actions.write(SWIPE_ACTIONS, 0, SWIPE_ACTIONS.length);
        return build(ASK_GESTURES, actions.toByteArray());
    }

    byte[] askFeatures() {
        byte[] payload = new byte[SWITCHES.size() + 1];
        payload[0] = (byte) SWITCHES.size();
        int at = 1;
        for (int code : SWITCHES.keySet()) payload[at++] = (byte) code;
        return build(ASK_FEATURES, payload);
    }

    /** Null if there is nothing to ask. */
    byte[] askExtras(Set<String> names) {
        ByteArrayOutputStream codes = new ByteArrayOutputStream();
        for (Map.Entry<Integer, String> extra : EXTRAS.entrySet()) {
            if (names.contains(extra.getValue())) codes.write(extra.getKey());
        }
        if (codes.size() == 0) return null;
        byte[] payload = new byte[codes.size() + 1];
        payload[0] = (byte) codes.size();
        System.arraycopy(codes.toByteArray(), 0, payload, 1, codes.size());
        return build(ASK_FEATURES, payload);
    }

    /** For buds with a question for each setting. Null for the others. */
    byte[] askSwitch(String name) {
        return null;
    }

    byte[] askBeep() {
        return build(ASK_BEEP);
    }

    byte[] setBeep(int level) {
        return build(SET_BEEP, bytes(level));
    }

    byte[] askVolumeEnhancer() {
        return build(ASK_VOLUME_ENHANCER);
    }

    byte[] askDevices() {
        return build(ASK_DEVICES);
    }

    byte[] setNoise(String mode) {
        return build(SET_NOISE, bytes(0x01, 0x01, keyOf(MODES, mode)));
    }

    /** For OPPO and OnePlus buds, which number their modes as bits in a mask. */
    byte[] setNoiseMask(int mask) {
        return mask(0x01, mask);
    }

    byte[] setNoiseCycleMask(int mask) {
        return mask(0x02, mask);
    }

    /** As few bytes as the mask needs. */
    private byte[] mask(int what, int mask) {
        byte[] all = bytes(what, 0x01, mask, mask >> 8, mask >> 16, mask >> 24);
        int used = 3;
        for (int i = 3; i < all.length; i++) if (all[i] != 0) used = i + 1;
        return build(SET_NOISE, Arrays.copyOf(all, used));
    }

    byte[] setNoiseCycle(int mask) {
        return build(SET_NOISE, bytes(0x02, 0x01, mask & CYCLE_ALL));
    }

    byte[] setGesture(String side, String touch, int action) {
        int sideCode = SIDES.indexOf(side) + 1;
        int touchCode = TOUCHES.indexOf(touch) + 1;
        if (sideCode == 0 || touchCode == 0) throw new IllegalArgumentException(side + ":" + touch);
        return build(SET_GESTURE, bytes(0x01, sideCode, TOUCH_AREA, touchCode, action));
    }

    byte[] setSwitch(String name, boolean on) {
        if (name.equals("volumeEnhancer")) return build(SET_VOLUME_ENHANCER, bytes(on ? 1 : 0));
        Map<Integer, String> names = EXTRAS.containsValue(name) ? EXTRAS : SWITCHES;
        return build(SET_FEATURE, bytes(keyOf(names, name), on ? 1 : 0));
    }

    /** action: 0 disconnects, 1 connects, 2 forgets. */
    byte[] deviceAction(String code, int action) {
        byte[] payload = new byte[8];
        payload[0] = 0x01;
        for (int i = 0; i < 6; i++) {
            payload[i + 1] = (byte) Integer.parseInt(code.substring(i * 2, i * 2 + 2), 16);
        }
        payload[7] = (byte) action;
        return build(DEVICE_ACTION, payload);
    }

    byte[] askWorn() {
        return build(ASK_WORN);
    }

    byte[] ring(boolean on) {
        return build(RING, bytes(on ? 1 : 0));
    }

    byte[] askEqualizer() {
        return build(ASK_EQ);
    }

    byte[] askPresets() {
        return build(ASK_EQ_PRESETS);
    }

    byte[] selectEqualizer(int id) {
        return build(SELECT_EQ, bytes(id));
    }

    /** Saves and selects a preset, or makes a new one if there is no id yet. */
    byte[] setPreset(Integer id, String name, int[] gains) {
        byte[] text = name.getBytes(StandardCharsets.UTF_8);
        byte[] payload = new byte[6 + text.length + gains.length * 3];
        byte[] head = bytes(id == null ? 1 : 2, -EQ_LIMIT, EQ_LIMIT, id == null ? 0 : id, text.length);
        System.arraycopy(head, 0, payload, 0, 5);
        System.arraycopy(text, 0, payload, 5, text.length);
        int at = 5 + text.length;
        payload[at++] = (byte) gains.length;
        for (int i = 0; i < gains.length; i++) {
            payload[at++] = (byte) EQ_HZ[i];
            payload[at++] = (byte) (EQ_HZ[i] >> 8);
            payload[at++] = (byte) gains[i];
        }
        return build(SET_EQ_PRESET, payload);
    }

    // Messages from the buds

    Reader reader() {
        return new Reader();
    }

    /** Collects bytes as they arrive and hands out the messages that are complete. */
    static class Reader {
        private byte[] pending = new byte[0];

        List<Message> add(byte[] received, int count) {
            byte[] data = Arrays.copyOf(pending, pending.length + count);
            System.arraycopy(received, 0, data, pending.length, count);
            List<Message> messages = new ArrayList<>();
            int start = 0;
            while (start < data.length) {
                if ((data[start] & 0xFF) != SYNC) {
                    start++;
                    continue;
                }
                // From 128 up the length takes more bytes: 7 bits each, low bits first.
                int length = 0;
                int shift = 0;
                int at = start + 1;
                boolean complete = false;
                while (at < data.length && shift < 21) {
                    int value = data[at++] & 0xFF;
                    length |= (value & 0x7F) << shift;
                    shift += 7;
                    if (value < 0x80) {
                        complete = true;
                        break;
                    }
                }
                if (!complete) {
                    if (shift < 21) break; // the length itself hasn't fully arrived
                    start++; // not a real message
                    continue;
                }
                if (at + length > data.length) break;
                if (length >= 7) messages.add(decode(data, at, length));
                start = at + length;
            }
            pending = Arrays.copyOfRange(data, start, data.length);
            return messages;
        }
    }

    static int at(byte[] data, int index) {
        return data[index] & 0xFF;
    }

    private static byte[] from(byte[] data, int start) {
        return Arrays.copyOfRange(data, Math.min(start, data.length), data.length);
    }

    private static Message decode(byte[] data, int start, int length) {
        int command = at(data, start + 2) | at(data, start + 3) << 8;
        int size = Math.min(at(data, start + 5) | at(data, start + 6) << 8, length - 7);
        byte[] payload = Arrays.copyOfRange(data, start + 7, start + 7 + size);
        Message message = new Message(command, payload);
        Map<String, Object> values = message.values;

        if (command == NEWS) {
            decodeNews(payload, values);
        } else if (command == BATTERY) {
            decodeBattery(payload, values);
        } else if (command == EQ_CHANGED) {
            values.put("eqChanged", true);
        } else if (command == WORN && payload.length > 0 && payload[0] == 0) {
            decodePlaces(payload, values);
        } else if (payload.length < 2 || payload[0] != 0) {
            return message; // the answers below start with a status
        } else if (command == ABILITIES) {
            values.put("canRing", hasBits(payload, CAN_RING));
            values.put("canSetNoise", hasBits(payload, CAN_SET_NOISE));
            values.put("canEq", hasBits(payload, CAN_EQ));
            values.put("canBeep", hasBits(payload, CAN_BEEP));
        } else if (command == EQ) {
            values.put("eqId", at(payload, 1));
        } else if (command == EQ_PRESETS) {
            values.put("eqPresets", decodePresets(from(payload, 2), at(payload, 1)));
        } else if (command == FIRMWARE) {
            values.put("firmware", decodeFirmware(payload));
        } else if (command == COLOR) {
            values.put("colorId", at(payload, 1));
        } else if (command == NOISE) {
            if (payload.length >= 4 && payload[3] != 0) decodeNoise(at(payload, 1), at(payload, 3), values);
        } else if (command == GESTURES) {
            decodeGestures(from(payload, 2), at(payload, 1), values);
        } else if (command == FEATURES) {
            for (int i = 0; i < at(payload, 1) && 3 + i * 2 < payload.length; i++) {
                int code = at(payload, 2 + i * 2);
                String name = SWITCHES.containsKey(code) ? SWITCHES.get(code) : EXTRAS.get(code);
                if (name != null) values.put(name, payload[3 + i * 2] != 0);
            }
        } else if (command == BEEP) {
            values.put("beepVolume", at(payload, 1));
        } else if (command == VOLUME_ENHANCER) {
            values.put("volumeEnhancer", payload[1] != 0);
        } else if (command == DEVICES) {
            values.put("devices", decodeDevices(from(payload, 1)));
        }
        return message;
    }

    private static boolean hasBits(byte[] payload, int[] bits) {
        for (int bit : bits) {
            int place = 1 + bit / 8;
            if (place >= payload.length || (payload[place] >> bit % 8 & 1) == 0) return false;
        }
        return true;
    }

    /** For each: selected, lowest, highest, id, name length, name, count, then the bands. */
    private static List<Preset> decodePresets(byte[] data, int count) {
        List<Preset> presets = new ArrayList<>();
        int at = 0;
        for (int i = 0; i < count && at + 5 <= data.length; i++) {
            int nameEnd = at + 5 + at(data, at + 4);
            if (nameEnd >= data.length) break;
            int bands = nameEnd + 1;
            int end = bands + at(data, nameEnd) * 3;
            if (end > data.length) break;
            Preset preset = new Preset();
            preset.id = at(data, at + 3);
            preset.selected = data[at] == 1;
            preset.name = new String(data, at + 5, nameEnd - at - 5, StandardCharsets.UTF_8);
            preset.gains = new int[(end - bands) / 3];
            for (int b = 0; b < preset.gains.length; b++) preset.gains[b] = data[bands + b * 3 + 2];
            presets.add(preset);
            at = end;
        }
        return presets;
    }

    private static void decodeNews(byte[] payload, Map<String, Object> values) {
        int kind = payload.length > 0 ? at(payload, 0) : 0;
        if (kind == 0x01 && payload.length >= 3) {
            decodeBattery(from(payload, 1), values);
        } else if (kind == 0x02) {
            decodePlaces(payload, values);
        } else if (kind == 0x03 && payload.length >= 4) {
            decodeNoise(at(payload, 1), at(payload, 3), values);
        } else if (kind == 0x06 && payload.length >= 2) {
            values.put("devices", decodeDevices(from(payload, 1)));
        }
    }

    private static void decodeNoise(int kind, int value, Map<String, Object> values) {
        if (kind == 0x01) {
            String mode = MODES.get(value);
            values.put("ancMode", mode == null ? "OFF" : mode);
        } else if (kind == 0x02) {
            values.put("ancCycleMask", value & CYCLE_ALL);
        }
    }

    /** Part and place for each, from the third byte. Bit 0: out of the case, bit 1: in an ear. */
    private static void decodePlaces(byte[] payload, Map<String, Object> values) {
        boolean worn = false;
        Boolean[] docked = new Boolean[2]; // left and right, null for one that wasn't mentioned
        for (int i = 2; i + 1 < payload.length; i += 2) {
            if (payload[i] != 1 && payload[i] != 2) continue;
            worn |= (payload[i + 1] & 2) != 0;
            docked[payload[i] - 1] = (payload[i + 1] & 1) == 0;
        }
        values.put("worn", worn);
        values.put("docked", docked);
    }

    /** [status], count, then part and level for each. The top bit of a level means charging. */
    private static void decodeBattery(byte[] payload, Map<String, Object> values) {
        int first = 0;
        if (payload.length >= 3 && payload[0] == 0 && payload[1] >= 1 && payload[1] <= 4) first = 2;
        else if (payload.length >= 1 && payload[0] >= 1 && payload[0] <= 4) first = 1;

        Battery battery = new Battery();
        boolean known = false;
        for (int i = first; i + 1 < payload.length; i += 2) {
            int part = at(payload, i);
            int level = at(payload, i + 1) & 0x7F;
            boolean charging = (at(payload, i + 1) & 0x80) != 0;
            if (level > 100 || part < 1 || part > 4) continue;
            known = true;
            if (part == 1 || part == 4) battery.left = level;
            if (part == 2 || part == 4) battery.right = level;
            if (part == 1) battery.chargingLeft = charging;
            if (part == 2) battery.chargingRight = charging;
            if (part == 3) {
                battery.box = level == 0 ? null : level;
                battery.chargingBox = charging;
            }
        }
        if (known) values.put("battery", battery);
    }

    /** Text: part, kind and version, over and over. Kind 2 is the version realme Link shows. */
    private static Map<String, String> decodeFirmware(byte[] payload) {
        List<String> parts = Arrays.asList("", "left", "right", "case");
        String text = new String(payload, 2, payload.length - 2, StandardCharsets.US_ASCII);
        String[] words = text.replaceAll("\\x00+$", "").split(",");
        Map<String, String> versions = new LinkedHashMap<>();
        for (int i = 0; i + 2 < words.length; i += 3) {
            boolean known = words[i].matches("[123]") && words[i + 1].equals("2");
            if (known) versions.put(parts.get(Integer.parseInt(words[i])), words[i + 2]);
        }
        return versions;
    }

    private static void decodeGestures(byte[] data, int count, Map<String, Object> values) {
        Map<String, Integer> gestures = new LinkedHashMap<>();
        for (int i = 0; i < count && i * 4 + 3 < data.length; i++) {
            int side = at(data, i * 4) - 1;
            int area = at(data, i * 4 + 1);
            int touch = at(data, i * 4 + 2) - 1;
            boolean known = side >= 0 && side < 2 && touch >= 0 && touch < TOUCHES.size() && area == TOUCH_AREA;
            if (known) gestures.put(SIDES.get(side) + ":" + TOUCHES.get(touch), at(data, i * 4 + 3));
        }
        if (!gestures.isEmpty()) values.put("gestures", gestures);
    }

    /** Count, then for each: address (6, reversed), size, state, flags, name length, name. */
    private static List<Device> decodeDevices(byte[] data) {
        List<Device> devices = new ArrayList<>();
        int count = data.length > 0 ? at(data, 0) : 0;
        int at = 1;
        for (int i = 0; i < count && at + 7 <= data.length; i++) {
            int size = at(data, at + 6);
            int entry = at + 7;
            if (size < 3 || entry + size > data.length) break;
            Device device = new Device();
            StringBuilder address = new StringBuilder();
            StringBuilder code = new StringBuilder();
            for (int b = 0; b < 6; b++) {
                address.append(b == 0 ? "" : ":").append(String.format("%02X", at(data, at + 5 - b)));
                code.append(String.format("%02x", at(data, at + b)));
            }
            device.address = address.toString();
            device.code = code.toString();
            device.connected = at(data, entry) == 0x02;
            device.isThisDevice = (at(data, entry + 1) & 0x01) != 0;
            device.isPlaying = (at(data, entry + 1) & 0x04) != 0;
            int nameSize = Math.min(at(data, entry + 2), size - 3);
            String name = new String(data, entry + 3, nameSize, StandardCharsets.UTF_8);
            device.name = name.replaceAll("\\x00+$", "");
            if (device.name.isEmpty()) device.name = "Unknown device";
            devices.add(device);
            at = entry + size;
        }
        return devices;
    }
}
