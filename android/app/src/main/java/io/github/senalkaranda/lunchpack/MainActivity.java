package io.github.senalkaranda.lunchpack;

import android.content.Intent;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // App-local plugin (not from npm): feeds the home-screen widget. Must be registered before super.onCreate.
        registerPlugin(LunchWidgetPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // Widget tapped while the app is already open: jump to Today.
        // BridgeActivity also calls this on a cold start, before the page has loaded; the guard in the
        // script makes that a no-op, and a cold start opens on Today anyway.
        if (intent != null && TodayLunchWidget.ACTION_OPEN_TODAY.equals(intent.getAction()) && getBridge() != null) {
            getBridge().eval("window.lunchpackOpenTab && window.lunchpackOpenTab('today')", null);
        }
    }
}
