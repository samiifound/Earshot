package io.github.samiifound.earshot;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What is known about each model of earbuds, going by its Bluetooth name.
 *
 * <p>Earshot is made for the realme Buds Air 7. Other models speak the same language, but they have
 * fewer or other settings, so for those the pages show what the buds report and what Features lists.
 * The Windows app has the same list in models.py.
 */
final class Models {
    private static final Pattern BRANDS = pattern("\\b(realme|dizo|oppo|oneplus|nord)\\b");
    private static final Pattern KINDS = pattern("buds|\\benco\\b|\\bbullets\\b|\\bwireless\\b");
    private static final Pattern AIR_7 = pattern("\\bbuds\\s*air\\s*7\\b(?!\\s*pro)");
    // Their noise modes have other numbers; see NoiseTable
    private static final Pattern OTHER_NOISE = pattern("\\b(oppo|oneplus|nord|enco|bullets)\\b");
    // CMF and Nothing speak another language. Their phones and watches have the same brand names.
    private static final Pattern NOTHING = pattern("\\b(cmf|nothing)\\b.*\\b(buds|ear|headphone|neckband)\\b"
            + "|^ear \\((2|stick)\\)$|^(buds|neckband) pro$");
    private static final Pattern ONE_LEVEL =
            pattern("\\b(buds\\s*t(200x?|300|500)|wireless\\s*3)\\b(?!\\s*pro)");
    // These list some settings, but refuse to change them.
    private static final Pattern NO_IN_EAR = pattern("\\bbuds\\s*t(200x?|310)\\b");
    private static final Pattern NO_HI_RES = pattern("\\bbuds\\s*t310\\b");
    private static final Pattern NO_SPATIAL =
            pattern("\\benco\\s*buds3\\s*pro\\b(?!\\s*\\+)");
    private static final Pattern NO_SMART = pattern("\\bbuds\\s*(t310|n1)\\b");

    // The settings of the Buds Air 7, by the names the pages use
    private static final List<String> USUAL = Arrays.asList(
            "ancMode", "windNoise", "voiceEnhancement", "volumeEnhancer", "spatialAudio",
            "gameMode", "hiRes", "inEar", "autoAnswer", "dualEnabled");
    static final List<String> EXTRA_KEYS = Arrays.asList(
            "bassBoost", "smartVolume", "conversation", "headGestures", "sleepPause", "findPhone",
            "lostAlert", "swiftPair", "beepVolume");

    // The Buds Air 7 list a single tap too, but don't have it.
    private static final Map<String, List<Integer>> AIR_7_TOUCHES = new LinkedHashMap<>();

    static {
        AIR_7_TOUCHES.put("double", Arrays.asList(1, 6, 5, 4, 0));
        AIR_7_TOUCHES.put("triple", Arrays.asList(6, 5, 11, 12, 4, 17, 0));
        AIR_7_TOUCHES.put("hold", Arrays.asList(8, 4, 17, 0));
    }

    private static final List<String> LEVELS =
            Arrays.asList("ANC_MILD", "ANC_MODERATE", "ANC_MAX", "ANC_SMART");

    /** How OPPO and OnePlus buds number their noise modes. Each number is a bit in a mask. */
    static final class NoiseTable {
        private final Map<String, Integer> write = new LinkedHashMap<>();
        private final Map<Integer, String> read = new HashMap<>(); // often another bit than was sent
        private final int[] cycle; // where off, transparency and cancelling are in the cycle

        private NoiseTable(int... cycle) {
            this.cycle = cycle;
        }

        private NoiseTable writes(String mode, int bit) {
            write.put(mode, bit);
            return this;
        }

        private NoiseTable reads(String mode, int... bits) {
            for (int bit : bits) read.put(bit, mode);
            return this;
        }

        int maskFor(String mode) {
            return 1 << write.get(mode);
        }

        /** The mode in the app's own terms, or null. */
        String modeOf(int mask) {
            return mask == 0 ? null : read.get(Integer.numberOfTrailingZeros(mask));
        }

        boolean hasCycle() {
            return cycle.length > 0;
        }

        /** From the buds' mask to ancCycleMask on the pages. */
        int cycleForPages(int mask) {
            int out = 0;
            for (int i = 0; i < cycle.length; i++) if ((mask >> cycle[i] & 1) != 0) out |= CYCLE[i];
            return out;
        }

        /** The other way. Modes the app has no name for stay as they are in {@code now}. */
        int cycleForBuds(int wanted, int now) {
            int out = now;
            for (int i = 0; i < cycle.length; i++) {
                out = (wanted & CYCLE[i]) != 0 ? out | 1 << cycle[i] : out & ~(1 << cycle[i]);
            }
            return out;
        }
    }

    private static final int[] CYCLE = {0x01, 0x02, 0x08};

    private static NoiseTable levelled() {
        return new NoiseTable(0, 2, 1)
                .writes("OFF", 0).writes("TRANSPARENCY", 2).writes("ANC_MILD", 6)
                .writes("ANC_MAX", 4).writes("ANC_SMART", 7)
                .reads("OFF", 0, 3).reads("TRANSPARENCY", 2, 8, 9)
                .reads("ANC_MAX", 1, 4).reads("ANC_MODERATE", 5).reads("ANC_MILD", 6)
                .reads("ANC_SMART", 7).reads("ANC_ADAPTIVE", 11, 12, 13, 14);
    }

    private static NoiseTable early() {
        return new NoiseTable()
                .writes("OFF", 0).writes("TRANSPARENCY", 1).writes("ANC_MILD", 2)
                .writes("ANC_MAX", 3)
                .reads("OFF", 0).reads("TRANSPARENCY", 1).reads("ANC_MILD", 2)
                .reads("ANC_MAX", 3).reads("ANC_SMART", 4);
    }

    private static final NoiseTable TWO_LEVELS = levelled();
    private static final NoiseTable LEVELLED = levelled().writes("ANC_MODERATE", 5);
    private static final NoiseTable ADAPTIVE =
            levelled().writes("ANC_MODERATE", 5).writes("ANC_ADAPTIVE", 11);
    private static final NoiseTable PLAIN = new NoiseTable(1, 2, 0)
            .writes("ANC_MAX", 0).writes("OFF", 1).writes("TRANSPARENCY", 2)
            .reads("ANC_MAX", 0).reads("OFF", 1).reads("TRANSPARENCY", 2, 3);
    private static final NoiseTable EARLY = early();
    private static final NoiseTable EARLY_SMART = early().writes("ANC_SMART", 4);

    /** By product id, which the buds report themselves. models.py has their names. */
    private static final Map<String, NoiseTable> NOISE_TABLES = new HashMap<>();

    static {
        register(LEVELLED,
            "062014", "063014", "063414", "063C14", "064014", "064414", "066414", "066814",
            "067014", "063C10", "065C10", "066010", "066810", "067410", "067C10", "069C10",
            "06C410", "06D810");
        register(ADAPTIVE,
            "065414", "067814", "068C10", "06C010", "06BC10", "06EC10");
        register(TWO_LEVELS,
            "067414", "06C810", "06E810");
        register(PLAIN,
            "050C14", "062414", "062814", "064C14", "065014", "050C10", "062010", "063810",
            "064010", "065010", "069010", "06A010", "06F010");
        register(EARLY,
            "061014", "061410");
        register(EARLY_SMART,
            "060C14");
    }

    private static void register(NoiseTable table, String... products) {
        for (String product : products) NOISE_TABLES.put(product, table);
    }

    private Models() {}

    private static Pattern pattern(String text) {
        return Pattern.compile(text, Pattern.CASE_INSENSITIVE);
    }

    private static boolean has(Pattern pattern, String name) {
        return name != null && pattern.matcher(name).find();
    }

    static boolean isAir7(String name) {
        return has(AIR_7, name);
    }

    static boolean isSupported(String name) {
        return isAir7(name) || has(BRANDS, name) && has(KINDS, name) || isNothing(name);
    }

    static boolean isNothing(String name) {
        return has(NOTHING, name);
    }

    /** CMF and Nothing. Empty for a number that isn't known. */
    private static List<String> nothingLevels(String product) {
        if (!Features.of(product).contains("ancMode")) return Collections.emptyList();
        switch (product) {
            case "B185": // CMF Buds 2a
            case "B193": // CMF Buds Neo
            case "B168": // CMF Buds
                return Collections.singletonList("ANC_ADAPTIVE");
            case "B163": // CMF Buds Pro
                return LEVELS.subList(0, 3);
            case "B181": // Nothing ear (1)
                return Arrays.asList("ANC_MILD", "ANC_MAX");
            default:
                return Arrays.asList("ANC_MILD", "ANC_MODERATE", "ANC_MAX", "ANC_ADAPTIVE");
        }
    }

    /** Many realme buds use the general serial channel. OPPO and OnePlus have their own. */
    private static boolean refuses(String name, String setting) {
        switch (setting) {
            case "spatialAudio":
                return has(NO_SPATIAL, name);
            case "inEar":
                return has(NO_IN_EAR, name);
            case "hiRes":
                return has(NO_HI_RES, name);
            default:
                return false;
        }
    }

    /** How a touch that worked is kept among the settings. A refused action adds its number. */
    static String touchNote(String touch) {
        return "touch:" + touch;
    }

    /** The touches of this model and what each can do, or null if nothing is known about it. */
    static Map<String, List<Integer>> touches(String name, String product) {
        return name == null || isAir7(name) ? AIR_7_TOUCHES : Touches.of(product);
    }

    /** What each touch didn't take. Null for a touch that has refused twice and never worked. */
    static Map<String, Object> refusedTouches(Set<String> reported, Set<String> refused) {
        Map<String, List<Integer>> found = new LinkedHashMap<>();
        for (String note : refused) {
            if (!note.startsWith("touch:")) continue;
            String[] parts = note.split(":");
            if (!found.containsKey(parts[1])) found.put(parts[1], new ArrayList<Integer>());
            found.get(parts[1]).add(Integer.parseInt(parts[2]));
        }
        Map<String, Object> touches = new LinkedHashMap<>();
        for (Map.Entry<String, List<Integer>> touch : found.entrySet()) {
            boolean works = reported.contains(touchNote(touch.getKey()));
            boolean isGone = touch.getValue().size() > 1 && !works;
            touches.put(touch.getKey(), isGone ? JSONObject.NULL : new JSONArray(touch.getValue()));
        }
        return touches;
    }

    /** What this model has, and the Buds Air 7 doesn't. */
    static Set<String> extras(String product) {
        Set<String> extras = new TreeSet<>(Features.of(product));
        extras.retainAll(EXTRA_KEYS);
        return extras;
    }

    /** Which settings the pages show for these buds. */
    static final class Shown {
        boolean isOpen; // nothing to go by yet, or nothing to leave out
        final Set<String> has = new TreeSet<>(); // the usual ones
        final Set<String> listed = new TreeSet<>(); // shown before the buds say anything about them
        final Set<String> extras = new TreeSet<>(); // the ones only other models have
        final Set<String> trying = new TreeSet<>(); // added on the Experimental features page
        final List<String> offer = new ArrayList<>(); // what can be added there
    }

    static Shown shown(
            String name, String product, Set<String> reported, Set<String> trying,
            Set<String> refused) {
        Shown shown = new Shown();
        boolean isKnown = name == null || isAir7(name);
        for (String setting : isKnown ? Collections.<String>emptySet() : Features.of(product)) {
            if (!refused.contains(setting) && !refuses(name, setting)) shown.listed.add(setting);
        }
        shown.isOpen = isKnown
                || reported.isEmpty() && shown.listed.isEmpty() && !isNothing(name);
        for (String setting : reported) {
            if (!setting.startsWith("touch:") && !refuses(name, setting)) shown.has.add(setting);
        }
        if (reported.isEmpty() && touches(name, product) != null) shown.has.add("gestures");
        for (String setting : shown.listed) {
            (EXTRA_KEYS.contains(setting) ? shown.extras : shown.has).add(setting);
        }
        if (shown.isOpen) shown.has.addAll(USUAL);
        if (reported.contains("beepVolume")) shown.extras.add("beepVolume");
        for (String setting : USUAL) {
            boolean isPossible = !setting.equals("ancMode") || !noiseLevels(name, product).isEmpty();
            if (isPossible && !shown.has.contains(setting)) shown.offer.add(setting);
        }
        for (String extra : EXTRA_KEYS) if (!shown.extras.contains(extra)) shown.offer.add(extra);
        if (isNothing(name)) shown.offer.clear(); // they can't be asked for anything else
        for (String setting : shown.offer) {
            if (!trying.contains(setting)) continue;
            shown.trying.add(setting);
            (EXTRA_KEYS.contains(setting) ? shown.extras : shown.has).add(setting);
        }
        return shown;
    }

    static boolean usesSerial(String name) {
        return !isAir7(name) && !has(OTHER_NOISE, name);
    }

    static NoiseTable noiseTable(String product) {
        return product == null ? null : NOISE_TABLES.get(product);
    }

    /** Empty where the numbers of the modes aren't known: a wrong one could switch to any mode. */
    static List<String> noiseLevels(String name, String product) {
        NoiseTable table = noiseTable(product);
        if (table != null) {
            List<String> levels = new ArrayList<>(LEVELS);
            levels.add("ANC_ADAPTIVE");
            levels.retainAll(table.write.keySet());
            return levels;
        }
        if (isNothing(name)) return nothingLevels(product);
        if (has(OTHER_NOISE, name)) return Collections.emptyList();
        if (has(ONE_LEVEL, name)) return Collections.singletonList("ANC_MAX");
        return has(NO_SMART, name) ? LEVELS.subList(0, 3) : LEVELS;
    }

    /** The mode to send for this one, or null if the buds shouldn't get any. */
    static String nearest(String name, String product, String mode) {
        List<String> levels = noiseLevels(name, product);
        if (levels.isEmpty()) return null;
        if (!mode.startsWith("ANC_") || levels.contains(mode)) return mode;
        return levels.contains("ANC_MAX") ? "ANC_MAX" : levels.get(0);
    }
}
