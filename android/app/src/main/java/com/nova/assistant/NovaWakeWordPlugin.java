package com.nova.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import androidx.core.content.ContextCompat;
import android.os.Build;
import android.Manifest;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PermissionState;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.PluginMethod;

@CapacitorPlugin(
    name = "NovaWakeWord",
    permissions = {
        @Permission(
            alias = "microphone",
            strings = { Manifest.permission.RECORD_AUDIO }
        )
    }
)
public class NovaWakeWordPlugin extends Plugin {
    private BroadcastReceiver receiver;

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "permissionCallback");
            return;
        }
        startService(call);
    }

    @PermissionCallback
    private void permissionCallback(PluginCall call) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            startService(call);
        } else {
            call.reject("Microphone permission is required.");
        }
    }

    private void startService(PluginCall call) {
        if (receiver == null) {
            receiver = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    if (NovaWakeWordService.ACTION_ERROR.equals(intent.getAction())) {
                        JSObject error = new JSObject();
                        error.put("message", intent.getStringExtra(NovaWakeWordService.EXTRA_ERROR));
                        notifyListeners("wakeWordError", error);
                        return;
                    }
                    JSObject event = new JSObject();
                    event.put("keyword", intent.getStringExtra(NovaWakeWordService.EXTRA_KEYWORD));
                    event.put("timestamp", System.currentTimeMillis());
                    notifyListeners("wakeWordDetected", event);
                }
            };
            IntentFilter filter = new IntentFilter();
            filter.addAction(NovaWakeWordService.ACTION_DETECTED);
            filter.addAction(NovaWakeWordService.ACTION_ERROR);
            ContextCompat.registerReceiver(getContext(), receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        }
        Intent i = new Intent(getContext(), NovaWakeWordService.class);
        if (Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            getContext().startForegroundService(i);
        } else {
            getContext().startService(i);
        }
        JSObject result = new JSObject();
        result.put("active", true);
        result.put("engine", "Sherpa ONNX (foreground)");
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (receiver != null) {
            try { getContext().unregisterReceiver(receiver); } catch (Exception ignored) {}
            receiver = null;
        }
        getContext().stopService(new Intent(getContext(), NovaWakeWordService.class));
        call.resolve();
    }
}
