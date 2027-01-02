package io.github.samiifound.earshot;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Counts how long the earbuds are worn and play sound each day, and how long a charge really lasts.
 * Everything stays on this phone, unless it is synced with a PC.
 */
final class ListeningLog {
    private static final int KEEP_DAYS = 400;
    private static final int KEEP_MONTHS = 24;
    private static final float SAVE_EVERY = 120; // seconds of listening
    private static final int SAVE_WORN_EVERY = 5; // minutes
    private static final float ENOUGH_DROP = 15; // percent used before battery life means anything
    private static final float BIGGEST_STEP = 5; // percent; more is a freshly reported earbud

    private static final int MIDNIGHT = 24 * 60;
    private static final String WORN = "worn-"; // starts the lines about it

    interface Store {
        String load();

        void save(String text);
    }

    private final Store store;
    /** By date: seconds with noise cancelling, transparency, and neither. */
    private final TreeMap<String, float[]> days = new TreeMap<>();
    /** By month: seconds and percent used with noise control on, then with it off. */
    private final TreeMap<String, float[]> drain = new TreeMap<>();
    /** By date: the minutes of the day in an ear, as start, end, start, end. */
    private final TreeMap<String, List<Integer>> worn = new TreeMap<>();
    private String lastKey;
    private float lastLevel;
    private float unsaved;

    ListeningLog(Store store) {
        this.store = store;
        for (String line : store.load().split("\n")) {
            // Android adds spaces to saved text that ends with a line break.
            if (line.trim().isEmpty()) continue;
            String[] words = line.split(" ");
            if (line.startsWith(WORN)) {
                readWorn(words);
                continue;
            }
            // An empty line may have no words at all, so their number has to be checked first.
            boolean isDay = words.length == 4 && words[0].length() == 10;
            boolean isMonth = words.length == 5 && words[0].length() == 7;
            if (!isDay && !isMonth) continue;
            float[] row = new float[words.length - 1];
            try {
                for (int i = 0; i < row.length; i++) row[i] = Float.parseFloat(words[i + 1]);
            } catch (NumberFormatException e) {
                continue;
            }
            (isDay ? days : drain).put(words[0], row);
        }
    }

    private void readWorn(String[] words) {
        List<Integer> spans = new ArrayList<>();
        try {
            for (int i = 1; i < words.length; i++) spans.add(Integer.valueOf(words[i]));
        } catch (NumberFormatException e) {
            return;
        }
        if (spans.size() % 2 == 0) worn.put(words[0].substring(WORN.length()), spans);
    }

    private static float[] row(TreeMap<String, float[]> table, String key, int width) {
        float[] row = table.get(key);
        if (row == null) table.put(key, row = new float[width]);
        return row;
    }

    /** Counts a stretch of listening. The date is like 2026-12-28. True after saving. */
    boolean add(float seconds, String mode, Battery battery, String date) {
        int kind = mode.startsWith("ANC_") ? 0 : mode.equals("TRANSPARENCY") ? 1 : 2;
        row(days, date, 3)[kind] += seconds;
        addDrain(seconds, date.substring(0, 7), mode.equals("OFF") ? 2 : 0, battery);
        unsaved += seconds;
        if (unsaved < SAVE_EVERY) return false;
        save();
        return true;
    }

    /** They were in an ear from one time to another, in milliseconds. True after saving. */
    boolean wear(long from, long to) {
        Calendar day = Calendar.getInstance();
        day.setTimeInMillis(from);
        Calendar end = Calendar.getInstance();
        end.setTimeInMillis(to);
        String last = dateOf(end);
        boolean news = false;
        while (dateOf(day).compareTo(last) <= 0) {
            boolean ends = dateOf(day).equals(last);
            news |= addWorn(dateOf(day), minuteOf(day), ends ? minuteOf(end) + 1 : MIDNIGHT);
            day.add(Calendar.DATE, 1);
            day.set(Calendar.HOUR_OF_DAY, 0);
            day.set(Calendar.MINUTE, 0);
        }
        if (news) save();
        return news;
    }

    private static int minuteOf(Calendar time) {
        return time.get(Calendar.HOUR_OF_DAY) * 60 + time.get(Calendar.MINUTE);
    }

    private static String dateOf(Calendar day) {
        return String.format(java.util.Locale.ROOT, "%04d-%02d-%02d", day.get(Calendar.YEAR),
                day.get(Calendar.MONTH) + 1, day.get(Calendar.DAY_OF_MONTH));
    }

    private boolean addWorn(String date, int start, int end) {
        List<Integer> spans = worn.get(date);
        if (spans == null) worn.put(date, spans = new ArrayList<>());
        int before = spans.isEmpty() ? -1 : spans.get(spans.size() - 1);
        addSpan(spans, start, end);
        int now = spans.get(spans.size() - 1);
        return now / SAVE_WORN_EVERY > before / SAVE_WORN_EVERY;
    }

    /** Adds a stretch that comes after the others, and joins it to the last one if they touch. */
    private static void addSpan(List<Integer> spans, int start, int end) {
        int last = spans.size() - 1;
        if (last >= 0 && start <= spans.get(last)) {
            spans.set(last, Math.max(spans.get(last), end));
        } else {
            spans.add(start);
            spans.add(end);
        }
    }

    /** The minutes that are in any of the lists. Two devices may have seen the same ones. */
    static int minutesIn(List<List<Integer>> lists) {
        List<int[]> spans = new ArrayList<>();
        for (List<Integer> list : lists) {
            for (int i = 0; i + 1 < list.size(); i += 2) {
                spans.add(new int[] {list.get(i), list.get(i + 1)});
            }
        }
        Collections.sort(spans, new Comparator<int[]>() {
            @Override
            public int compare(int[] a, int[] b) {
                return Integer.compare(a[0], b[0]);
            }
        });
        List<Integer> joined = new ArrayList<>();
        for (int[] span : spans) addSpan(joined, span[0], span[1]);
        int minutes = 0;
        for (int i = 0; i < joined.size(); i += 2) minutes += joined.get(i + 1) - joined.get(i);
        return minutes;
    }

    private void addDrain(float seconds, String month, int at, Battery battery) {
        Integer left = battery.left;
        Integer right = battery.right;
        if (battery.isResting() || (left == null && right == null)) {
            pause();
            return;
        }
        float level = left == null ? right : right == null ? left : (left + right) / 2f;
        String key = (left != null) + " " + (right != null) + " " + at;
        float drop = lastLevel - level;
        boolean follows = key.equals(lastKey);
        lastKey = key;
        lastLevel = level;
        if (!follows || drop < 0 || drop > BIGGEST_STEP) return;
        float[] row = row(drain, month, 4);
        row[at] += seconds;
        row[at + 1] += drop;
    }

    /** Nothing is playing. The battery used until the next sound doesn't count. */
    void pause() {
        lastKey = null;
    }

    void save() {
        unsaved = 0;
        while (days.size() > KEEP_DAYS) days.pollFirstEntry();
        while (worn.size() > KEEP_DAYS) worn.pollFirstEntry();
        while (drain.size() > KEEP_MONTHS) drain.pollFirstEntry();
        StringBuilder text = new StringBuilder();
        for (TreeMap<String, float[]> table : Arrays.asList(days, drain)) {
            for (Map.Entry<String, float[]> entry : table.entrySet()) {
                text.append(entry.getKey());
                for (float value : entry.getValue()) text.append(' ').append(value);
                text.append('\n');
            }
        }
        for (Map.Entry<String, List<Integer>> entry : worn.entrySet()) {
            text.append(WORN).append(entry.getKey());
            for (int minute : entry.getValue()) text.append(' ').append(minute);
            text.append('\n');
        }
        store.save(text.toString());
    }

    /** Seconds per kind for every day. */
    Map<String, float[]> days() {
        return days;
    }

    /** For every day, the minutes in an ear, as start, end, start, end. */
    Map<String, List<Integer>> worn() {
        return worn;
    }

    /** For every month, seconds and percent used with noise control on, then with it off. */
    Map<String, float[]> drain() {
        return drain;
    }

    /** The minutes a full charge lasted in a month, or null if too little was used to tell. */
    static Integer life(float[] row, boolean noiseControl) {
        int at = noiseControl ? 0 : 2;
        if (row == null || row[at + 1] < ENOUGH_DROP) return null;
        return Math.round(row[at] / row[at + 1] * 100 / 60);
    }
}
