package io.github.senalkaranda.lunchpack;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Hands the web app's widget snapshot to the home-screen widget.
 * JS: registerPlugin('LunchWidget').update({ snapshot: '<json>' }) -> { widgets: <count on home screen> }
 */
@CapacitorPlugin(name = "LunchWidget")
public class LunchWidgetPlugin extends Plugin {

    @PluginMethod
    public void update(PluginCall call) {
        String snapshot = call.getString("snapshot");
        if (snapshot == null) {
            call.reject("Missing snapshot");
            return;
        }
        TodayLunchWidget.saveSnapshot(getContext(), snapshot);
        JSObject result = new JSObject();
        result.put("widgets", TodayLunchWidget.updateAll(getContext()));
        call.resolve(result);
    }
}
