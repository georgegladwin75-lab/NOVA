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
    private static final String CHANNEL_ID = "nova_scheduled";

    public static void scheduleAlarm(Context context, int id, long triggerAt, String title, String body, long repeatMs) {
        AlarmManager alarmManager = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) throw new IllegalStateException("Alarm service unavailable.");
        Intent alarmIntent = new Intent(context, NovaAlarmReceiver.class);
        alarmIntent.putExtra(EXTRA_ID, id);
        alarmIntent.putExtra(EXTRA_TITLE, title);
        alarmIntent.putExtra(EXTRA_BODY, body);
        PendingIntent pendingIntent = PendingIntent.getBroadcast(
            context, id, alarmIntent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (repeatMs > 0) {
            alarmManager.setRepeating(AlarmManager.RTC_WAKEUP, triggerAt, repeatMs, pendingIntent);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()) {
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
                } else {
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
                }
            } catch (SecurityException denied) {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
            }
        } else {
            alarmManager.setExact(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            SharedPreferences prefs = context.getSharedPreferences("nova_alarms", Context.MODE_PRIVATE);
            for (Map.Entry<String, ?> entry : prefs.getAll().entrySet()) {
                if (!entry.getKey().startsWith("alarm_") || !(entry.getValue() instanceof String)) continue;
                try {
                    JSONObject alarm = new JSONObject((String) entry.getValue());
                    long triggerAt = alarm.getLong("triggerAt");
                    if (triggerAt <= System.currentTimeMillis()) {
                        prefs.edit().remove(entry.getKey()).apply();
                        continue;
                    }
                    scheduleAlarm(context, alarm.getInt("id"), triggerAt,
                        alarm.optString("title", "NOVA reminder"), alarm.optString("body", ""),
                        alarm.optLong("repeatMs", 0L));
                } catch (Exception ignored) {
                    prefs.edit().remove(entry.getKey()).apply();
                }
            }
            return;
        }

        String title = intent.getStringExtra(EXTRA_TITLE);
        String body = intent.getStringExtra(EXTRA_BODY);
        int id = intent.getIntExtra(EXTRA_ID, 0);
        if (title == null || title.isEmpty()) title = "NOVA reminder";

        NotificationManager manager =
            (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "NOVA scheduled", NotificationManager.IMPORTANCE_DEFAULT);
            manager.createNotificationChannel(channel);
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

        manager.notify(id, builder.build());
    }
}
