package com.nova.assistant;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NovaScheduler", permissions = {
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class NovaSchedulerPlugin extends Plugin {
    static final String PREFS = "nova_scheduled_alarms";

    static void scheduleStored(Context ctx, int id, long triggerAt, String title, String body) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) throw new IllegalStateException("Android AlarmManager is unavailable.");
        Intent intent = new Intent(ctx, NovaAlarmReceiver.class);
        intent.putExtra(NovaAlarmReceiver.EXTRA_ID, id);
        intent.putExtra(NovaAlarmReceiver.EXTRA_TITLE, title);
        intent.putExtra(NovaAlarmReceiver.EXTRA_BODY, body);
        PendingIntent pi = PendingIntent.getBroadcast(ctx, id, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
            // Keep the reminder alive without crashing when exact-alarm access is not granted.
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        } else {
            am.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pi);
        }
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
            return;
        }
        scheduleAlarm(call);
    }

    @PermissionCallback
    private void notificationPermissionCallback(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            call.reject("Allow NOVA notifications to receive reminders.");
            return;
        }
        scheduleAlarm(call);
    }

    private void scheduleAlarm(PluginCall call) {
        Integer id = call.getInt("id");
        Long triggerAt = call.getLong("triggerAt");
        String title = call.getString("title", "NOVA reminder");
        String body = call.getString("body", "");
        if (id == null || triggerAt == null || triggerAt <= System.currentTimeMillis()) {
            call.reject("A valid future reminder time and id are required.");
            return;
        }

        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        prefs.edit().putLong(id + ".time", triggerAt)
            .putString(id + ".title", title)
            .putString(id + ".body", body).apply();
        try {
            scheduleStored(getContext(), id, triggerAt, title, body);
            call.resolve();
        } catch (Exception error) {
            prefs.edit().remove(id + ".time").remove(id + ".title").remove(id + ".body").apply();
            call.reject(error.getMessage() == null ? "Android could not schedule this reminder." : error.getMessage(), error);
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
        PendingIntent pi = PendingIntent.getBroadcast(ctx, id, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (am != null) am.cancel(pi);
        pi.cancel();
        ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .remove(id + ".time").remove(id + ".title").remove(id + ".body").apply();
        call.resolve();
    }
}
