package com.nova.assistant;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import org.json.JSONObject;
import android.Manifest;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(
    name = "NovaScheduler",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class NovaSchedulerPlugin extends Plugin {

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject result = new JSObject();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        JSObject result = new JSObject();
        boolean granted = Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED;
        result.put("granted", granted);
        call.resolve(result);
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        Integer id = call.getInt("id");
        Long triggerAt = call.getLong("triggerAt");
        String title = call.getString("title", "NOVA reminder");
        String body = call.getString("body", "");
        Long repeatMs = call.getLong("repeatMs");

        if (id == null || triggerAt == null) {
            call.reject("id and triggerAt are required.");
            return;
        }

        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) {
            call.reject("Alarm service unavailable.");
            return;
        }

        try {
            boolean exact = NovaAlarmReceiver.scheduleAlarm(ctx, id, triggerAt, title, body, repeatMs == null ? 0L : repeatMs);
            JSONObject saved = new JSONObject();
            saved.put("id", id);
            saved.put("triggerAt", triggerAt);
            saved.put("title", title);
            saved.put("body", body);
            saved.put("repeatMs", repeatMs == null ? 0L : repeatMs);
            ctx.getSharedPreferences("nova_alarms", Context.MODE_PRIVATE)
                .edit().putString("alarm_" + id, saved.toString()).apply();
            JSObject result = new JSObject();
            result.put("exact", exact);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Reminder alarm could not be scheduled: " + e.getMessage());
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        Integer id = call.getInt("id");
        if (id == null) {
            call.reject("id is required.");
            return;
        }
        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        Intent intent = new Intent(ctx, NovaAlarmReceiver.class);
        PendingIntent pi = PendingIntent.getBroadcast(
            ctx, id, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (am != null) am.cancel(pi);
        pi.cancel();
        ctx.getSharedPreferences("nova_alarms", Context.MODE_PRIVATE)
            .edit().remove("alarm_" + id).apply();
        call.resolve();
    }
}
