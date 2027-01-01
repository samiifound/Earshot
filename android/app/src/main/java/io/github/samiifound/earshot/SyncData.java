package io.github.samiifound.earshot;

import java.util.Arrays;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The settings shared with the PC, each with the time it was last changed, and what other devices
 * counted for Stats. sync_data.py does the same on the PC.
 */
final class SyncData {
    private static final List<String> VALUES = Arrays.asList("name", "color", "eq", "presets", "hearing");
    private static final int MOST_LOGS = 8;
    private static final String DAY = "\\d{4}-\\d\\d-\\d\\d";
    private static final String MONTH = "\\d{4}-\\d\\d";

    interface Store {
        String load();

        void save(String text);
    }

    private final Store store;
    private JSONObject saved;

    SyncData(Store store) {
        this.store = store;
        try {
            saved = new JSONObject(store.load());
        } catch (JSONException e) {
            saved = new JSONObject();
        }
    }

    /** The key in hex, or null if there is no sync. */
    String key() {
        return saved.has("key") ? saved.optString("key") : null;
    }

    /** The name of the PC and the time of the last sync, or null before the first one. */
    JSONObject partner() {
        return saved.optJSONObject("partner");
    }

    /** Starts over with a new key, or ends the sync with null. What came from others goes too. */
    void begin(String key) {
        saved = new JSONObject();
        try {
            if (key != null) saved.put("key", key).put("id", UUID.randomUUID().toString());
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        store.save(saved.toString());
    }

    private JSONObject part(String name) throws JSONException {
        JSONObject part = saved.optJSONObject(name);
        if (part == null) saved.put(name, part = new JSONObject());
        return part;
    }

    /**
     * Call when someone changes a setting. The time is in seconds. A change always counts as later
     * than the one before it, even if the clock of the device that made that one is ahead.
     */
    void note(String name, Object value, double when) {
        if (key() == null) return;
        try {
            JSONArray before = part("values").optJSONArray(name);
            if (before != null) when = Math.max(when, before.getDouble(0) + 0.001);
            part("values").put(name, new JSONArray().put(when).put(value));
        } catch (JSONException e) {
            throw new IllegalStateException(e);
        }
        store.save(saved.toString());
    }

    /**
     * Takes in what is newer. The PC wins a tie, so both end up the same. Returns the settings that
     * changed here.
     */
    JSONObject merge(JSONObject theirs, double now) throws JSONException {
        String from = theirs.getString("id");
        JSONObject changed = new JSONObject();
        JSONObject mine = part("values");
        JSONObject values = theirs.getJSONObject("values");
        for (String name : VALUES) {
            JSONArray entry = values.optJSONArray(name);
            if (entry == null || entry.length() != 2) continue;
            // A clock far ahead must not win forever.
            double when = Math.min(entry.getDouble(0), now + 60);
            JSONArray kept = mine.optJSONArray(name);
            if (kept != null && kept.getDouble(0) > when) continue;
            if (kept == null || !same(kept.get(1), entry.get(1))) changed.put(name, entry.get(1));
            mine.put(name, new JSONArray().put(when).put(entry.get(1)));
        }
        JSONObject logs = theirs.getJSONObject("logs");
        JSONObject known = part("logs");
        for (Iterator<String> keys = logs.keys(); keys.hasNext(); ) {
            String who = keys.next();
            if (who.equals(saved.optString("id"))) continue;
            JSONObject log = clean(logs.optJSONObject(who));
            JSONObject old = known.optJSONObject(who);
            if (log == null || (old == null && known.length() >= MOST_LOGS)) continue;
            if (old == null || who.equals(from) || heard(log) > heard(old)) known.put(who, log);
        }
        saved.put("partner", new JSONObject()
                .put("name", theirs.optString("name", "PC"))
                .put("time", Math.round(now * 1000)));
        store.save(saved.toString());
        return changed;
    }

    /** Numbers may come back as 3 or 3.0, and the order of the names in an object doesn't matter. */
    static boolean same(Object a, Object b) {
        if (a instanceof Number && b instanceof Number) {
            return ((Number) a).doubleValue() == ((Number) b).doubleValue();
        }
        if (a instanceof JSONArray && b instanceof JSONArray) {
            JSONArray first = (JSONArray) a;
            JSONArray second = (JSONArray) b;
            boolean equal = first.length() == second.length();
            for (int i = 0; equal && i < first.length(); i++) equal = same(first.opt(i), second.opt(i));
            return equal;
        }
        if (a instanceof JSONObject && b instanceof JSONObject) {
            JSONObject first = (JSONObject) a;
            JSONObject second = (JSONObject) b;
            if (first.length() != second.length()) return false;
            for (Iterator<String> keys = first.keys(); keys.hasNext(); ) {
                String key = keys.next();
                if (!same(first.opt(key), second.opt(key))) return false;
            }
            return true;
        }
        return a == null ? b == null : a.equals(b);
    }

    private static JSONObject clean(JSONObject log) throws JSONException {
        if (log == null) return null;
        String name = log.optString("name");
        return new JSONObject()
                .put("name", name.substring(0, Math.min(60, name.length())))
                .put("days", rows(log.optJSONObject("days"), DAY, 3))
                .put("drain", rows(log.optJSONObject("drain"), MONTH, 4))
                .put("worn", spans(log.optJSONObject("worn")));
    }

    private static JSONObject spans(JSONObject table) throws JSONException {
        JSONObject good = new JSONObject();
        if (table == null) return good;
        for (Iterator<String> keys = table.keys(); keys.hasNext(); ) {
            String day = keys.next();
            JSONArray row = table.optJSONArray(day);
            boolean fits = day.matches(DAY) && row != null && row.length() % 2 == 0;
            for (int i = 0, last = 0; fits && i < row.length(); i++) {
                int minute = row.optInt(i, -1);
                fits = minute >= last && minute <= 24 * 60;
                last = minute;
            }
            if (fits) good.put(day, row);
        }
        return good;
    }

    private static JSONObject rows(JSONObject table, String pattern, int width) throws JSONException {
        JSONObject good = new JSONObject();
        if (table == null) return good;
        for (Iterator<String> keys = table.keys(); keys.hasNext(); ) {
            String key = keys.next();
            JSONArray row = table.optJSONArray(key);
            boolean fits = key.matches(pattern) && row != null && row.length() == width;
            for (int i = 0; fits && i < width; i++) {
                double value = row.optDouble(i, -1);
                fits = value >= 0 && value < 1e7;
            }
            if (fits) good.put(key, row);
        }
        return good;
    }

    private static double heard(JSONObject log) {
        double total = 0;
        JSONObject days = log.optJSONObject("days");
        for (Iterator<String> keys = days.keys(); keys.hasNext(); ) {
            JSONArray row = days.optJSONArray(keys.next());
            for (int i = 0; i < row.length(); i++) total += row.optDouble(i);
        }
        JSONObject worn = log.optJSONObject("worn");
        if (worn == null) return total;
        for (Iterator<String> keys = worn.keys(); keys.hasNext(); ) {
            JSONArray row = worn.optJSONArray(keys.next());
            for (int i = 0; i + 1 < row.length(); i += 2) {
                total += (row.optInt(i + 1) - row.optInt(i)) * 60;
            }
        }
        return total;
    }

    /** Everything to send, with this phone's own listening. */
    JSONObject bundle(String name, JSONObject own) throws JSONException {
        JSONObject logs = new JSONObject(part("logs").toString());
        logs.put(saved.optString("id"), own.put("name", name));
        return new JSONObject()
                .put("id", saved.optString("id")).put("name", name)
                .put("values", part("values")).put("logs", logs);
    }

    /** What this phone counted, in the form that is sent. */
    static JSONObject log(ListeningLog listening) throws JSONException {
        JSONObject worn = new JSONObject();
        for (Map.Entry<String, List<Integer>> day : listening.worn().entrySet()) {
            worn.put(day.getKey(), new JSONArray(day.getValue()));
        }
        return new JSONObject().put("days", table(listening.days()))
                .put("drain", table(listening.drain())).put("worn", worn);
    }

    private static JSONObject table(Map<String, float[]> rows) throws JSONException {
        JSONObject table = new JSONObject();
        for (Map.Entry<String, float[]> entry : rows.entrySet()) {
            JSONArray row = new JSONArray();
            for (float value : entry.getValue()) row.put(Math.round(value * 10.0) / 10.0);
            table.put(entry.getKey(), row);
        }
        return table;
    }

    /** What the other devices counted. */
    List<JSONObject> others() {
        List<JSONObject> others = new ArrayList<>();
        JSONObject logs = saved.optJSONObject("logs");
        if (logs == null) return others;
        for (Iterator<String> keys = logs.keys(); keys.hasNext(); ) {
            others.add(logs.optJSONObject(keys.next()));
        }
        return others;
    }

    /** This phone's rows with those of the other devices added. table is "days" or "drain". */
    TreeMap<String, float[]> withOthers(String table, Map<String, float[]> own) {
        TreeMap<String, float[]> total = new TreeMap<>();
        for (Map.Entry<String, float[]> row : own.entrySet()) {
            total.put(row.getKey(), row.getValue().clone());
        }
        JSONObject logs = saved.optJSONObject("logs");
        if (logs == null) return total;
        for (Iterator<String> who = logs.keys(); who.hasNext(); ) {
            JSONObject rows = logs.optJSONObject(who.next()).optJSONObject(table);
            for (Iterator<String> keys = rows.keys(); keys.hasNext(); ) {
                String key = keys.next();
                JSONArray row = rows.optJSONArray(key);
                float[] sum = total.get(key);
                if (sum == null) total.put(key, sum = new float[row.length()]);
                for (int i = 0; i < sum.length; i++) sum[i] += (float) row.optDouble(i);
            }
        }
        return total;
    }
}
