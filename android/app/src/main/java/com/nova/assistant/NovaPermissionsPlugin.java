package com.nova.assistant;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(name = "NovaPermissions", permissions = {
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
    @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
    @Permission(alias = "location", strings = {
        Manifest.permission.ACCESS_FINE_LOCATION,
        Manifest.permission.ACCESS_COARSE_LOCATION
    }),
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class NovaPermissionsPlugin extends Plugin {
    private String statusFor(String alias) {
        if ("notifications".equals(alias) && Build.VERSION.SDK_INT < 33) return "granted";
        if ("microphone".equals(alias)) {
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) return "granted";
        } else if ("camera".equals(alias)) {
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) return "granted";
        } else if ("location".equals(alias)) {
            boolean fine = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            boolean coarse = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
            if (fine || coarse) return "granted";
        } else if ("notifications".equals(alias)) {
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return "granted";
        } else return "unsupported";
        return getPermissionState(alias) == PermissionState.DENIED ? "denied" : "prompt";
    }

    @PluginMethod
    public void getStatuses(PluginCall call) {
        JSObject result = new JSObject();
        result.put("microphone", statusFor("microphone"));
        result.put("camera", statusFor("camera"));
        result.put("location", statusFor("location"));
        result.put("notifications", statusFor("notifications"));
        call.resolve(result);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        String name = call.getString("name");
        if (!"microphone".equals(name) && !"camera".equals(name) && !"location".equals(name) && !"notifications".equals(name)) {
            call.reject("Unsupported permission.");
            return;
        }
        if ("granted".equals(statusFor(name)) || ("notifications".equals(name) && Build.VERSION.SDK_INT < 33)) {
            resolveStatus(call, name);
            return;
        }
        requestPermissionForAlias(name, call, "permissionRequestCallback");
    }

    @PermissionCallback
    private void permissionRequestCallback(PluginCall call) {
        String name = call.getString("name");
        resolveStatus(call, name == null ? "" : name);
    }

    private void resolveStatus(PluginCall call, String name) {
        JSObject result = new JSObject();
        result.put("status", statusFor(name));
        call.resolve(result);
    }
}
