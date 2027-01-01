package io.github.samiifound.earshot;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

/**
 * Shown instead of the app after it stopped while it was starting. It says what went wrong and uses
 * as little as possible, so that it opens even when nothing else does.
 */
public class CrashActivity extends Activity {
    private String report;
    private TextView details;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        final EarshotApp app = EarshotApp.of(this);
        if (!app.hasCrashedAtStart()) { // reopened later from the list of recent apps
            openApp();
            return;
        }
        report = String.valueOf(app.crashReport());

        LinearLayout column = new LinearLayout(this);
        column.setOrientation(LinearLayout.VERTICAL);
        column.setPadding(dp(24), dp(32), dp(24), dp(32));
        add(column, text(R.string.crash_title, 24, R.color.widget_text), 0);
        add(column, text(app.isBroken() ? R.string.crash_text_broken : R.string.crash_text, 16,
                R.color.widget_text_quiet), 12);
        add(column, button(R.string.crash_copy, new View.OnClickListener() {
            @Override
            public void onClick(View view) {
                copy();
            }
        }), 24);
        if (!app.isBroken()) {
            add(column, button(R.string.crash_open, new View.OnClickListener() {
                @Override
                public void onClick(View view) {
                    app.goOnCarefully();
                    openApp();
                }
            }), 8);
        }
        details = text(R.string.app_name, 12, R.color.widget_text_quiet);
        details.setTypeface(Typeface.MONOSPACE);
        details.setTextIsSelectable(true);
        details.setText(report);
        add(column, details, 24);

        ScrollView page = new ScrollView(this);
        page.setFitsSystemWindows(true);
        page.addView(column);
        setContentView(page);
        addTrace();
    }

    private void addTrace() {
        new Thread("crash trace") {
            @Override
            public void run() {
                final String trace = LastCrash.trace(CrashActivity.this);
                runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        report += trace;
                        details.setText(report);
                    }
                });
            }
        }.start();
    }

    private void openApp() {
        startActivity(new Intent(this, MainActivity.class));
        finish();
    }

    private void copy() {
        getSystemService(ClipboardManager.class).setPrimaryClip(
                ClipData.newPlainText(getString(R.string.app_name), report));
        Toast.makeText(this, R.string.crash_copied, Toast.LENGTH_SHORT).show();
    }

    private TextView text(int words, int size, int color) {
        TextView view = new TextView(this);
        view.setText(words);
        view.setTextSize(size);
        view.setTextColor(getColor(color));
        return view;
    }

    private Button button(int words, View.OnClickListener action) {
        Button view = new Button(this);
        view.setText(words);
        view.setAllCaps(false);
        view.setTextSize(16);
        view.setOnClickListener(action);
        return view;
    }

    private void add(LinearLayout column, View view, int above) {
        LinearLayout.LayoutParams place = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        place.topMargin = dp(above);
        column.addView(view, place);
    }

    private int dp(int size) {
        return Math.round(size * getResources().getDisplayMetrics().density);
    }
}
