package com.nova.assistant;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

import java.util.Map;

public class NovaBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) &&
            !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action) &&
            !AlarmManagerChanged.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED.equals(action)) return;

        SharedPreferences prefs = context.getSharedPreferences(NovaSchedulerPlugin.PREFS, Context.MODE_PRIVATE);
        Map<String, ?> all = prefs.getAll();
        for (Map.Entry<String, ?> entry : all.entrySet()) {
            String key = entry.getKey();
            if (!key.endsWith(".time") || !(entry.getValue() instanceof Long)) continue;
            int id;
            try { id = Integer.parseInt(key.substring(0, key.length() - 5)); }
            catch (NumberFormatException ignored) { continue; }
            long time = (Long) entry.getValue();
            if (time <= System.currentTimeMillis()) {
                prefs.edit().remove(id + ".time").remove(id + ".title").remove(id + ".body").apply();
                continue;
            }
            String title = prefs.getString(id + ".title", "NOVA reminder");
            String body = prefs.getString(id + ".body", "");
            NovaSchedulerPlugin.scheduleStored(context, id, time, title, body);
        }
    }

    private static final class AlarmManagerChanged {
        static final String ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED =
            "android.app.action.SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED";
    }
}
