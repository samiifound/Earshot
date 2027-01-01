package io.github.samiifound.earshot;

/**
 * Estimates how long the earbuds will last from how fast they drain. It starts from the rated drain
 * and learns the real one, with and without noise cancelling.
 */
final class TimeLeft {
    // Percent per hour, from realme's figures
    static final float RATED_NOISE_CONTROL = 100 / 7.5f;
    static final float RATED_OFF = 100 / 13f;
    private static final float SLOWEST = 4;
    private static final float FASTEST = 35;

    interface Store {
        float load(String key, float fallback);

        void save(String key, float value);
    }

    private final Store store;
    private long since;
    private float startLevel;
    private String startKey;
    private float learnedDrop;

    TimeLeft(Store store) {
        this.store = store;
    }

    private void reset() {
        startKey = null;
        learnedDrop = 0;
    }

    /** Minutes left for the left and right earbud, or null where that can't be known. */
    Integer[] update(boolean connected, Battery battery, String mode, long now) {
        Integer lowest = battery.lowest();
        if (!connected || lowest == null || battery.isResting()) {
            reset();
            return new Integer[] {null, null};
        }
        int sum = (battery.left == null ? 0 : battery.left) + (battery.right == null ? 0 : battery.right);
        float level = battery.left == null || battery.right == null ? sum : sum / 2f;
        float rate = level == 0 ? FASTEST : rate(mode.equals("OFF") ? "off" : "noise_control", level, now);
        return new Integer[] {minutes(battery.left, rate), minutes(battery.right, rate)};
    }

    private static Integer minutes(Integer level, float rate) {
        return level == null ? null : Math.max(1, Math.round(level / rate * 60));
    }

    private float rate(String key, float level, long now) {
        float known = store.load(key, key.equals("off") ? RATED_OFF : RATED_NOISE_CONTROL);
        if (!key.equals(startKey) || level > startLevel) {
            reset();
            since = now;
            startLevel = level;
            startKey = key;
        }
        float drop = startLevel - level;
        float hours = (now - since) / 3600000f;
        if (drop < 5 || hours < 0.25f) return known;

        float measured = Math.max(SLOWEST, Math.min(FASTEST, drop / hours));
        float rate = 0.65f * measured + 0.35f * known;
        if (drop - learnedDrop >= 10) {
            learnedDrop = drop;
            store.save(key, 0.3f * measured + 0.7f * known);
        }
        return rate;
    }
}
