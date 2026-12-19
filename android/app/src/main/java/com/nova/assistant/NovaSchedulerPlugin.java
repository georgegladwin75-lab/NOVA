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
import com.getcapacitor.JSArray;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Map;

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
        long now = System.currentTimeMillis();
        long repeat = repeatMs == null ? 0L : repeatMs;
        if (id <= 0) {
            call.reject("Reminder id must be a positive integer.");
            return;
        }
        if (triggerAt <= now) {
            call.reject("Reminder time must be in the future.");
            return;
        }
        if (repeat < 0L || repeat > 365L * 24L * 60L * 60L * 1000L) {
            call.reject("Reminder repeat interval is invalid.");
            return;
        }
        if (title == null || title.trim().isEmpty() || title.length() > 120 || body == null || body.length() > 500) {
            call.reject("Reminder title or message is invalid.");
            return;
        }

        Context ctx = getContext();
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) {
            call.reject("Alarm service unavailable.");
            return;
        }

        SharedPreferences prefs = ctx.getSharedPreferences("nova_alarms", Context.MODE_PRIVATE);
        String recordKey = "alarm_" + id;
        try {
            JSONObject saved = new JSONObject();
            saved.put("id", id);
            saved.put("triggerAt", triggerAt);
            saved.put("title", title);
            saved.put("body", body);
            saved.put("repeatMs", repeat);

            // Persist first: if Android kills NOVA between this write and alarm
            // registration, BOOT_COMPLETED recovery can still restore the alarm.
            if (!prefs.edit().putString(recordKey, saved.toString()).commit()) {
                call.reject("Reminder could not be saved on this phone.");
                return;
            }

            boolean exact = NovaAlarmReceiver.scheduleAlarm(ctx, id, triggerAt, title, body, repeat);
            JSObject result = new JSObject();
            result.put("exact", exact);
            call.resolve(result);
        } catch (Exception e) {
            // Do not leave a recovery record for an alarm that failed to arm.
            prefs.edit().remove(recordKey).commit();
            call.reject("Reminder alarm could not be scheduled: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getPendingIds(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences("nova_alarms", Context.MODE_PRIVATE);
        JSArray ids = new JSArray();
        for (Map.Entry<String, ?> entry : prefs.getAll().entrySet()) {
            if (!entry.getKey().startsWith("alarm_") || !(entry.getValue() instanceof String)) continue;
            try {
                JSONObject record = new JSONObject((String) entry.getValue());
                int id = record.getInt("id");
                if (id > 0) {
                    Intent alarmIntent = new Intent(getContext(), NovaAlarmReceiver.class);
                    PendingIntent pending = PendingIntent.getBroadcast(
                        getContext(), id, alarmIntent,
                        PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
                    if (pending != null) ids.put(id);
                }
            } catch (Exception ignored) {
                // Malformed records are not reported as pending.
            }
        }
        JSObject result = new JSObject();
        result.put("ids", ids);
        call.resolve(result);
    }

    @PluginMethod
    public void getBlockedIds(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences("nova_alarms", Context.MODE_PRIVATE);
        JSArray ids = new JSArray();
        for (Map.Entry<String, ?> entry : prefs.getAll().entrySet()) {
            if (!entry.getKey().startsWith("alarm_") || !(entry.getValue() instanceof String)) continue;
            try {
                JSONObject record = new JSONObject((String) entry.getValue());
                int id = record.getInt("id");
                if (id > 0 && "blocked".equals(record.optString("state", ""))) ids.put(id);
            } catch (Exception ignored) {
                // Malformed records are ignored and never surfaced as blocked.
            }
        }
        JSObject result = new JSObject();
        result.put("ids", ids);
        call.resolve(result);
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
        boolean removed = ctx.getSharedPreferences("nova_alarms", Context.MODE_PRIVATE)
            .edit().remove("alarm_" + id).commit();
        if (removed) call.resolve();
        else call.reject("Reminder cancellation could not be saved on this phone.");
    }
}
