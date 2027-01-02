package io.github.samiifound.earshot;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/**
 * Which settings each model has.
 *
 * <p>By product number, which the buds report themselves. Buds don't always report everything they
 * have, so these show too, until the buds refuse one. Models that aren't here show what they
 * report. The Windows app has the same list in features.py.
 */
final class Features {
    private static final String[][] ROWS = {
        {
            "ancMode gameMode dualEnabled spatialAudio",
            "050812 051412 052052 064012 067052 069010 06A010 06F010"
        },
        {
            "ancMode bassBoost",
            "050C10 050C14"
        },
        {
            "gameMode dualEnabled",
            "050C12 065052 06A850"
        },
        {
            "spatialAudio bassBoost",
            "051014"
        },
        {
            "gameMode dualEnabled spatialAudio",
            "051812 051C52 064C10 065810 065854 065C12 066012 066054 067810 069850 06A450 "
                    + "06AC50 06B050 06B450 06F450"
        },
        {
            "gameMode voiceEnhancement",
            "060020"
        },
        {
            "inEar",
            "060C10"
        },
        {
            "ancMode inEar dualEnabled",
            "060C14"
        },
        {
            "gameMode",
            "061012 061412 061414 061814 061C14 062410 062810 062812 062C14 063010 063410 "
                    + "064410 064810 064814 068010 068810"
        },
        {
            "ancMode inEar gameMode",
            "061014 062012 063810 065010"
        },
        {
            "ancMode inEar hiRes",
            "061410"
        },
        {
            "voiceEnhancement",
            "061C10"
        },
        {
            "ancMode gameMode dualEnabled hiRes spatialAudio",
            "061C12"
        },
        {
            "ancMode inEar gameMode dualEnabled",
            "062010 064010"
        },
        {
            "ancMode inEar gameMode dualEnabled hiRes bassBoost smartVolume",
            "062014 063014 063414 064014"
        },
        {
            "ancMode gameMode spatialAudio",
            "062412"
        },
        {
            "ancMode gameMode bassBoost",
            "062414 062814"
        },
        {
            "ancMode windNoise inEar gameMode dualEnabled hiRes spatialAudio "
                    + "volumeEnhancer",
            "063012 066452"
        },
        {
            "ancMode inEar gameMode dualEnabled hiRes",
            "063412 063C10"
        },
        {
            "ancMode inEar gameMode hiRes",
            "063812"
        },
        {
            "ancMode windNoise gameMode dualEnabled spatialAudio bassBoost volumeEnhancer",
            "063C12"
        },
        {
            "ancMode inEar gameMode dualEnabled hiRes spatialAudio bassBoost smartVolume",
            "063C14 065414 066810"
        },
        {
            "gameMode volumeEnhancer",
            "064412"
        },
        {
            "ancMode inEar gameMode dualEnabled hiRes spatialAudio bassBoost",
            "064414"
        },
        {
            "ancMode inEar gameMode dualEnabled hiRes spatialAudio",
            "064812 065C10 066010 066812 066C12 067452 067852 067C10 069C10"
        },
        {
            "ancMode windNoise inEar gameMode hiRes spatialAudio",
            "064C12"
        },
        {
            "ancMode gameMode dualEnabled spatialAudio bassBoost",
            "064C14 065014"
        },
        {
            "ancMode gameMode dualEnabled hiRes spatialAudio bassBoost",
            "065452"
        },
        {
            "ancMode gameMode dualEnabled bassBoost",
            "065852"
        },
        {
            "ancMode inEar gameMode dualEnabled hiRes spatialAudio bassBoost swiftPair",
            "066414 066814 067414 06C410 06C810 06E810"
        },
        {
            "gameMode spatialAudio",
            "066C10 067010 068410"
        },
        {
            "ancMode inEar gameMode dualEnabled spatialAudio bassBoost swiftPair",
            "067014"
        },
        {
            "ancMode inEar gameMode dualEnabled hiRes smartVolume",
            "067410"
        },
        {
            "ancMode inEar gameMode dualEnabled hiRes bassBoost smartVolume swiftPair "
                    + "conversation sleepPause headGestures",
            "067814 06EC10"
        },
        {
            "ancMode inEar gameMode dualEnabled hiRes spatialAudio smartVolume",
            "068C10 06BC10 06C010"
        },
        {
            "inEar gameMode dualEnabled spatialAudio smartVolume",
            "06B810"
        },
        {
            "ancMode inEar gameMode dualEnabled spatialAudio swiftPair",
            "06D810"
        },
        {
            "inEar gameMode dualEnabled hiRes spatialAudio smartVolume swiftPair "
                    + "lostAlert",
            "06E010 06E410"
        },
        // CMF and Nothing
        {
            "ancMode gameMode",
            "B175 B181"
        },
        {
            "ancMode gameMode inEar",
            "B163 B155"
        },
        {
            "ancMode gameMode bassBoost",
            "B185 B198 B186"
        },
        {
            "ancMode gameMode inEar bassBoost",
            "B168 B171 B183 B162 B170"
        },
        {
            "ancMode gameMode spatialAudio bassBoost",
            "B179 B193 B164"
        },
        {
            "ancMode inEar gameMode spatialAudio bassBoost",
            "B187 B172 B184"
        },
        {
            "ancMode inEar gameMode spatialAudio",
            "B173 B190"
        },
        {
            "inEar gameMode",
            "B157"
        },
        {
            "gameMode",
            "B174"
        },
    };
    // The codec that high-definition audio stands for
    private static final String[][] CODECS = {
        {
            "LDAC",
            "061C12 063012 065452 065C10 066010"
        },
        {
            "LHDC",
            "061410 062014 063412 063414 063C10 063C14 064014 064812 064C12 065414 066414 "
                    + "066452 066810 066812 066814 066C12 067410 067C10 069C10 06BC10 06C410 06E010 "
                    + "06E410 06EC10"
        },
    };

    private static final Map<String, Set<String>> BY_PRODUCT = new HashMap<>();
    private static final Map<String, String> CODEC_OF = new HashMap<>();

    static {
        for (String[] row : ROWS) {
            Set<String> names = new LinkedHashSet<>(Arrays.asList(row[0].split(" ")));
            for (String product : row[1].split(" ")) BY_PRODUCT.put(product, names);
        }
        for (String[] row : CODECS) {
            for (String product : row[1].split(" ")) CODEC_OF.put(product, row[0]);
        }
    }

    private Features() {}

    static Set<String> of(String product) {
        Set<String> names = BY_PRODUCT.get(product);
        return names == null ? Collections.<String>emptySet() : names;
    }

    /** LDAC or LHDC, or null if it isn't known. */
    static String codec(String product) {
        return CODEC_OF.get(product);
    }
}
