package io.github.samiifound.earshot;

/** Battery levels in percent, or null where the buds haven't reported one. */
final class Battery {
    static final int LOW = 20;
    static final int EMPTY = 5;

    Integer left;
    Integer right;
    Integer box; // the charging case
    boolean chargingLeft;
    boolean chargingRight;
    boolean chargingBox;
    boolean dockedLeft; // in the case, whether or not they say that they are charging
    boolean dockedRight;

    /** The lower of the two earbuds, or null if neither is known. */
    Integer lowest() {
        if (left == null) return right;
        if (right == null) return left;
        return Math.min(left, right);
    }

    /** Not all buds say it: one that isn't full charges while it is in a case with power. */
    boolean isLeftCharging() {
        return chargingLeft || (dockedLeft && canCharge(left));
    }

    boolean isRightCharging() {
        return chargingRight || (dockedRight && canCharge(right));
    }

    private boolean canCharge(Integer level) {
        return level != null && level < 100 && box != null;
    }

    boolean isResting() {
        return chargingLeft || chargingRight || dockedLeft || dockedRight;
    }

    /** False when a lost connection has a plain reason: the buds are in the case, or empty. */
    boolean isBeingWorn() {
        if (left == null && right == null) return true; // nothing reported, so nothing to rule out
        int best = -1;
        if (left != null && !chargingLeft && !dockedLeft) best = left;
        if (right != null && !chargingRight && !dockedRight) best = Math.max(best, right);
        return best > EMPTY;
    }
}
