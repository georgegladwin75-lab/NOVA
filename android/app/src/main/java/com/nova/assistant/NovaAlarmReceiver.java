package com.nova.assistant;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONObject;

import java.util.Map;

import androidx.core.app.NotificationCompat;

public class NovaAlarmReceiver extends BroadcastReceiver {
    public static final String EXTRA_TITLE = "nova_title";
    public static final String EXTRA_BODY = "nova_body";
    public static final String EXTRA_ID = "nova_id";
    public static final String EXTRA_REPEAT_MS = "nova_repeat_ms";
    private static final String CHANNEL_ID = "nova_scheduled";

    public static boolean scheduleAlarm(Context context, int id, long triggerAt, String title, String body, long repeatMs) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) throw new IllegalStateException("Alarm service unavailable.");
        Intent alarmIntent = new Intent(context, NovaAlarmReceiver.class);
        alarmIntent.putExtra(EXTRA_ID, id);
        alarmIntent.putExtra(EXTRA_TITLE, title);
        alarmIntent.putExtra(EXTRA_BODY, body);
        alarmIntent.putExtra(EXTRA_REPEAT_MS, repeatMs);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context, id, alarmIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (repeatMs > 0) {
            alarmManager.setRepeating(AlarmManager.RTC_WAKEUP, triggerAt, repeatMs, pendingIntent);
            return false; // Android repeating alarms are inexact.
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()) {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
                    return true;
                } else {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
                    return false;
                }
            } catch (SecurityException denied) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
                return false;
            }
        } else {
            alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
            return true;
        }
    }

    private static void markBlocked(Context context, int id, String reason) {
        if (id <= 0) return;
        SharedPreferences prefs = context.getSharedPreferences("nova_alarms", Context.MODE_PRIVATE);
        Intent alarmIntent = new Intent(context, NovaAlarmReceiver.class);
        PendingIntent pending = PendingIntent.getBroadcast(
            context, id, alarmIntent, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
        if (pending != null) {
            AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
            if (alarms != null) alarms.cancel(pending);
            pending.cancel();
        }
        String key = "alarm_" + id;
        String raw = prefs.getString(key, null);
        if (raw == null) return;
        try {
            JSONObject record = new JSONObject(raw);
            record.put("state", "blocked");
            record.put("blockedReason", reason);
            prefs.edit().putString(key, record.toString()).apply();
        } catch (Exception ignored) {
            // Keep the original recovery record if its metadata cannot be updated.
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED".equals(action)) {
            SharedPreferences prefs = context.getSharedPreferences("nova_alarms", Context.MODE_PRIVATE);
            for (Map.Entry<String, ?> entry : prefs.getAll().entrySet()) {
                if (!entry.getKey().startsWith("alarm_") || !(entry.getValue() instanceof String)) continue;
                try {
                    JSONObject alarm = new JSONObject((String) entry.getValue());
                    // A blocked reminder needs the user to restore notification access and reschedule it.
                    // Do not silently re-arm it on boot, especially for repeating alarms.
                    if ("blocked".equals(alarm.optString("state", ""))) continue;
                    long triggerAt = alarm.getLong("triggerAt");
                    long repeatMs = Math.max(0L, alarm.optLong("repeatMs", 0L));
                    long now = System.currentTimeMillis();
                    if (triggerAt <= now) {
                        if (repeatMs > 0L) {
                            long elapsed = now - triggerAt;
                            long intervals = (elapsed / repeatMs) + 1L;
                            triggerAt = Math.addExact(triggerAt, Math.multiplyExact(intervals, repeatMs));
                        } else {
                            // The alarm was still persisted, so it had not fired before shutdown.
                            // Deliver it shortly after boot instead of silently deleting it.
                            triggerAt = now + 1000L;
                        }
                        alarm.put("triggerAt", triggerAt);
                        prefs.edit().putString(entry.getKey(), alarm.toString()).apply();
                    }
                    scheduleAlarm(context, alarm.getInt("id"), triggerAt,
                        alarm.optString("title", "NOVA reminder"), alarm.optString("body", ""), repeatMs);
                } catch (Exception ignored) {
                    prefs.edit().remove(entry.getKey()).apply();
                }
            }
            return;
        }

        String title = intent.getStringExtra(EXTRA_TITLE);
        String body = intent.getStringExtra(EXTRA_BODY);
        int id = intent.getIntExtra(EXTRA_ID, 0);
        long repeatMs = Math.max(0L, intent.getLongExtra(EXTRA_REPEAT_MS, 0L));
        if (title == null || title.isEmpty()) title = "NOVA reminder";

        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) {
            markBlocked(context, id, "notification_service_unavailable");
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "NOVA scheduled", NotificationManager.IMPORTANCE_DEFAULT);
            manager.createNotificationChannel(channel);
            NotificationChannel existing = manager.getNotificationChannel(CHANNEL_ID);
            if (existing == null || existing.getImportance() == NotificationManager.IMPORTANCE_NONE) {
                // Record the blocked state; do not mistake a fired alarm for a delivered notification.
                markBlocked(context, id, "channel_disabled");
                return;
            }
        }
        if (!androidx.core.app.NotificationManagerCompat.from(context).areNotificationsEnabled()) {
            // Record the blocked state so NOVA can surface the delivery failure.
            markBlocked(context, id, "notifications_disabled");
            return;
        }

        Intent open = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        PendingIntent pi = PendingIntent.getActivity(
            context, id, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body == null ? "" : body)
            .setAutoCancel(true)
            .setContentIntent(pi);

        try {
            manager.notify(id, builder.build());
            // Retire one-time recovery data only after Android accepts the notification.
            if (repeatMs <= 0L) {
                context.getSharedPreferences("nova_alarms", Context.MODE_PRIVATE)
                    .edit().remove("alarm_" + id).apply();
            }
        } catch (SecurityException denied) {
            // Keep an explicit blocked state so NOVA can report the undelivered reminder.
            markBlocked(context, id, "notification_security_exception");
        }
    }
}
