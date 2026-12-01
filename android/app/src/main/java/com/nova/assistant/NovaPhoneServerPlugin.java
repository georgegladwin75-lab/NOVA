package com.nova.assistant;

import android.content.Intent;

import androidx.core.content.ContextCompat;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Capacitor bridge for explicitly starting/stopping NOVA phone-server mode. */
@CapacitorPlugin(name = "NovaPhoneServer")
public class NovaPhoneServerPlugin extends Plugin {
    @PluginMethod
    public void start(PluginCall call) {
        try {
            Intent intent = new Intent(getContext(), NovaPhoneServerService.class);
            intent.setAction(NovaPhoneServerService.ACTION_START);
            ContextCompat.startForegroundService(getContext(), intent);
            JSObject result = new JSObject();
            result.put("started", true);
            result.put("listenerEnabled", false);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not start NOVA phone-server mode: " + error.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        Intent intent = new Intent(getContext(), NovaPhoneServerService.class);
        intent.setAction(NovaPhoneServerService.ACTION_STOP);
        getContext().startService(intent);
        JSObject result = new JSObject();
        result.put("stopped", true);
        call.resolve(result);
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject result = new JSObject();
        result.put("running", NovaPhoneServerService.isRunning());
        result.put("listenerEnabled", false);
        call.resolve(result);
    }
}