package io.github.samiifound.earshot;

/** The names of the noise modes outside the pages. */
final class Modes {
    private Modes() {}

    static int label(String mode) {
        switch (mode) {
            case "ANC_MILD":
                return R.string.mode_mild;
            case "ANC_MODERATE":
                return R.string.mode_moderate;
            case "ANC_MAX":
                return R.string.mode_max;
            case "ANC_SMART":
                return R.string.mode_smart;
            case "ANC_ADAPTIVE":
                return R.string.mode_adaptive;
            case "TRANSPARENCY":
                return R.string.mode_transparency;
            default:
                return R.string.mode_noise_off;
        }
    }
}
