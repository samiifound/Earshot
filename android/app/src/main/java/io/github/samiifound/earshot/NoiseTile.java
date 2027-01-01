package io.github.samiifound.earshot;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Intent;
import android.os.Build;
import android.service.quicksettings.Tile;
import android.service.quicksettings.TileService;

/** The quick settings tile. Each tap moves on: cancelling, transparency, off. */
public class NoiseTile extends TileService implements EarshotApp.Watcher {
    @Override
    public void onStartListening() {
        EarshotApp.of(this).watch(this);
        EarshotApp.of(this).connect();
        onChanged();
    }

    @Override
    public void onStopListening() {
        EarshotApp.of(this).unwatch(this);
    }

    @Override
    public void onChanged() {
        Tile tile = getQsTile();
        if (tile == null) return;
        EarshotApp app = EarshotApp.of(this);
        String mode = app.mode();
        boolean on = app.isConnected() && !mode.equals("OFF");
        String status = getString(!app.isConnected() ? R.string.status_disconnected
                : app.canSetNoise() ? Modes.label(mode) : R.string.status_connected);
        tile.setState(on ? Tile.STATE_ACTIVE : Tile.STATE_INACTIVE);
        tile.setLabel(getString(R.string.tile));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) tile.setSubtitle(status);
        else tile.setLabel(status);
        tile.updateTile();
    }

    @Override
    public void onClick() {
        EarshotApp app = EarshotApp.of(this);
        if (app.isConnected() && app.canSetNoise()) app.nextNoise();
        else openApp();
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    @SuppressWarnings("deprecation")
    private void openApp() {
        Intent intent = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startActivityAndCollapse(
                    PendingIntent.getActivity(this, 1, intent, PendingIntent.FLAG_IMMUTABLE));
        } else {
            startActivityAndCollapse(intent);
        }
    }
}
