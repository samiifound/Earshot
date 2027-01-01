package io.github.samiifound.earshot;

import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The equalizer presets someone saved. own_presets.py does the same on the PC. */
final class OwnPresets {
    private static final int MOST = 12;
    private static final int LONGEST_NAME = 20;

    private OwnPresets() {}

    /** The usable presets of all lists. If two have the same name, the first one stays. */
    static JSONArray clean(JSONArray... lists) throws JSONException {
        JSONArray kept = new JSONArray();
        Set<String> names = new HashSet<>();
        names.add("custom");
        for (String name : Equalizer.PRESETS.keySet()) names.add(name.toLowerCase(Locale.ROOT));
        for (JSONArray list : lists) {
            for (int i = 0; list != null && i < list.length() && kept.length() < MOST; i++) {
                JSONObject preset = list.optJSONObject(i);
                if (preset == null) continue;
                String name = preset.optString("name").trim();
                if (name.length() > LONGEST_NAME) name = name.substring(0, LONGEST_NAME);
                JSONArray gains = cleanGains(preset.optJSONArray("gains"));
                if (name.isEmpty() || gains == null) continue;
                if (!names.add(name.toLowerCase(Locale.ROOT))) continue;
                kept.put(new JSONObject().put("name", name).put("gains", gains));
            }
        }
        return kept;
    }

    private static JSONArray cleanGains(JSONArray gains) throws JSONException {
        if (gains == null || gains.length() != Equalizer.POINTS_HZ.length) return null;
        JSONArray clean = new JSONArray();
        for (int i = 0; i < gains.length(); i++) {
            double gain = gains.optDouble(i);
            if (Double.isNaN(gain)) return null;
            clean.put(Math.max(-6, Math.min(6, gain)));
        }
        return clean;
    }
}
