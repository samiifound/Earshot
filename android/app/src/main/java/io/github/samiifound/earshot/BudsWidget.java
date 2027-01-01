package io.github.samiifound.earshot;

import android.annotation.TargetApi;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateUtils;
import android.util.Log;
import android.util.SizeF;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import java.util.LinkedHashMap;
import java.util.Map;

/** The home screen widget: the battery of each earbud and the case, and a slider for the noise mode. */
public class BudsWidget extends AppWidgetProvider {
    private static final String CHOOSE = "io.github.samiifound.earshot.CHOOSE_NOISE";
    private static final String MODE = "mode";
    private static final String CANCELLING = "ANC"; // the strength that was used last

    private static final int TALL = 170; // dp, from here the levels stand below their dials
    // In dp. The launcher takes the closest one that fits; Android allows no more than 16.
    private static final int[][] SIZES = {
        {250, 90},
        {250, TALL}, {300, TALL}, {360, TALL},
        {250, 210}, {300, 210}, {360, 210},
        {250, 255}, {300, 255}, {360, 255}, {440, 255},
        {250, 320}, {300, 320}, {360, 320}, {440, 320},
    };
    private static final int AROUND = 74; // dp of a tall widget that isn't tiles
    private static final int TEXT = 64; // dp of a tile below its dial
    private static final int BIGGEST = 116;

    private static String shown = "";

    /** Draws every widget again, if what they show has changed. */
    static void refresh(EarshotApp app) {
        Battery battery = app.battery();
        String now = app.isConnected() + app.mode() + battery.left + battery.right + battery.box
                + app.caseLevel() + caseLabel(app);
        if (now.equals(shown)) return;
        if (draw(app)) shown = now;
    }

    private static boolean draw(EarshotApp app) {
        try {
            drawAll(app);
            return true;
        } catch (RuntimeException e) { // the home screen doesn't answer; the next change tries again
            Log.w("Earshot", "Couldn't draw the widget", e);
            return false;
        }
    }

    private static void drawAll(EarshotApp app) {
        AppWidgetManager manager = AppWidgetManager.getInstance(app);
        ComponentName widget = new ComponentName(app, BudsWidget.class);
        if (manager == null || manager.getAppWidgetIds(widget).length == 0) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Map<SizeF, RemoteViews> sizes = new LinkedHashMap<>();
            for (int[] size : SIZES) {
                RemoteViews views = views(app, size[1] >= TALL);
                if (size[1] >= TALL) setDials(views, size[0], size[1]);
                sizes.put(new SizeF(size[0], size[1]), views);
            }
            manager.updateAppWidget(widget, new RemoteViews(sizes));
            return;
        }
        for (int id : manager.getAppWidgetIds(widget)) {
            Bundle options = manager.getAppWidgetOptions(id);
            int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, TALL);
            manager.updateAppWidget(id, views(app, height >= TALL));
        }
    }

    /** As big as a tile of this widget has room for. */
    @TargetApi(Build.VERSION_CODES.S)
    private static void setDials(RemoteViews views, int width, int height) {
        int dial = Math.min(BIGGEST, Math.min(height - AROUND - TEXT, (width - 32) / 3 - 12));
        int[] dials = {R.id.widget_left_dial, R.id.widget_right_dial, R.id.widget_case_dial};
        int[] icons = {R.id.widget_left_icon, R.id.widget_right_icon, R.id.widget_case_icon};
        for (int i = 0; i < dials.length; i++) {
            setSize(views, dials[i], dial);
            setSize(views, icons[i], dial * 0.48f);
        }
    }

    @TargetApi(Build.VERSION_CODES.S)
    private static void setSize(RemoteViews views, int id, float size) {
        views.setViewLayoutWidth(id, size, TypedValue.COMPLEX_UNIT_DIP);
        views.setViewLayoutHeight(id, size, TypedValue.COMPLEX_UNIT_DIP);
    }

    private static RemoteViews views(EarshotApp app, boolean isTall) {
        Battery battery = app.battery();
        RemoteViews views = new RemoteViews(
                app.getPackageName(), isTall ? R.layout.widget_tall : R.layout.widget);
        setLevel(app, views, R.id.widget_left_ring, R.id.widget_left_low,
                R.id.widget_left_level, battery.left);
        setLevel(app, views, R.id.widget_right_ring, R.id.widget_right_low,
                R.id.widget_right_level, battery.right);
        setLevel(app, views, R.id.widget_case_ring, R.id.widget_case_low,
                R.id.widget_case_level, app.caseLevel());
        views.setTextViewText(R.id.widget_case_label, caseLabel(app));

        String mode = app.isConnected() ? app.mode() : "";
        setMode(app, views, 1, R.id.widget_cancelling, R.id.widget_cancelling_on,
                R.id.widget_cancelling_off, R.string.mode_cancelling, CANCELLING,
                mode.startsWith("ANC_"));
        setMode(app, views, 2, R.id.widget_transparency, R.id.widget_transparency_on,
                R.id.widget_transparency_off, R.string.mode_transparency, "TRANSPARENCY",
                mode.equals("TRANSPARENCY"));
        setMode(app, views, 3, R.id.widget_normal, R.id.widget_normal_on,
                R.id.widget_normal_off, R.string.mode_normal, "OFF", mode.equals("OFF"));
        views.setOnClickPendingIntent(R.id.widget, app.openApp());
        return views;
    }

    /** The case only reports while a bud is in it and the lid is open, so this says when it last did. */
    private static String caseLabel(EarshotApp app) {
        String name = app.getString(R.string.widget_case);
        boolean isOld = app.battery().box == null && app.caseLevel() != null;
        if (!isOld) return name;
        long time = app.caseSeenAt();
        int style = DateUtils.isToday(time) ? DateUtils.FORMAT_SHOW_TIME
                : DateUtils.FORMAT_SHOW_DATE | DateUtils.FORMAT_ABBREV_ALL | DateUtils.FORMAT_NO_YEAR;
        return DateUtils.formatDateTime(app, time, style);
    }

    private static void setLevel(Context context, RemoteViews views, int ring, int low, int text,
            Integer level) {
        int value = level == null ? 0 : level;
        boolean isLow = value <= Battery.LOW;
        views.setProgressBar(isLow ? low : ring, 100, value, false);
        views.setViewVisibility(ring, isLow ? View.INVISIBLE : View.VISIBLE);
        views.setViewVisibility(low, isLow ? View.VISIBLE : View.INVISIBLE);
        views.setTextViewText(text, level == null ? context.getString(R.string.widget_unknown)
                : context.getString(R.string.widget_level, level));
    }

    private static void setMode(Context context, RemoteViews views, int code, int stop, int on,
            int off, int name, String mode, boolean isChosen) {
        views.setViewVisibility(on, isChosen ? View.VISIBLE : View.INVISIBLE);
        views.setViewVisibility(off, isChosen ? View.INVISIBLE : View.VISIBLE);
        views.setContentDescription(stop, isChosen ? context.getString(name)
                : context.getString(R.string.widget_choose, context.getString(name)));
        Intent choose = new Intent(context, BudsWidget.class).setAction(CHOOSE).putExtra(MODE, mode);
        views.setOnClickPendingIntent(stop, PendingIntent.getBroadcast(context, code, choose,
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }

    @Override
    public void onAppWidgetOptionsChanged(
            Context context, AppWidgetManager manager, int id, Bundle options) {
        draw(EarshotApp.of(context)); // it has another size now
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        draw(EarshotApp.of(context));
        EarshotApp.of(context).connect();
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        String mode = intent.getStringExtra(MODE);
        if (!CHOOSE.equals(intent.getAction()) || mode == null) return;
        EarshotApp app = EarshotApp.of(context);
        app.setNoiseSoon(mode.equals(CANCELLING) ? app.lastCancelling() : mode);
    }
}
