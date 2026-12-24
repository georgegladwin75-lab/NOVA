package com.nova.assistant;

import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Explicit, read-only bridge for NOVA's user-enabled cross-app awareness service. */
@CapacitorPlugin(name = "NovaAppControl")
public class NovaAppControlPlugin extends Plugin {
    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("enabled", NovaAccessibilityService.isEnabled());
        result.put("settingsAction", Settings.ACTION_ACCESSIBILITY_SETTINGS);
        call.resolve(result);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open Android Accessibility settings.");
        }
    }

    @PluginMethod
    public void inspectActiveScreen(PluginCall call) {
        JSObject result = NovaAccessibilityService.readVisibleScreen();
        if (!result.optBoolean("enabled", false)) {
            call.reject("NOVA app interaction is not enabled. Open Android Accessibility settings and enable it first.");
            return;
        }
        call.resolve(result);
    }
}
