package com.nova.assistant;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;

public class NovaAlarmReceiver extends BroadcastReceiver {
    public static final String EXTRA_TITLE = "nova_title";
    public static final String EXTRA_BODY = "nova_body";
    public static final String EXTRA_ID = "nova_id";
    private static final String CHANNEL_ID = "nova_scheduled";

    @Override
    public void onReceive(Context context, Intent intent) {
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

        // Current NOVA reminders are one-shot. Remove persisted metadata after delivery.
        context.getSharedPreferences(NovaSchedulerPlugin.PREFS, Context.MODE_PRIVATE).edit()
            .remove(id + ".time").remove(id + ".title").remove(id + ".body").apply();
    }
}
