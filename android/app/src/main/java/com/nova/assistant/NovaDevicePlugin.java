package com.nova.assistant;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.provider.AlarmClock;
import android.provider.CalendarContract;
import android.provider.MediaStore;
import android.provider.Settings;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashMap;
import java.util.Map;

/**
 * Phone actions for NOVA. The app only calls these AFTER the user said yes or tapped "Do it".
 * Alarms and timers are set quietly. Calendar events open the calendar form so the user presses Save.
 * Calls only open the dialer. Apps can only be opened from the fixed list below.
 */
@CapacitorPlugin(name = "NovaDevice")
public class NovaDevicePlugin extends Plugin {
    private static final Map<String, String> APPS = new HashMap<>();

    static {
        APPS.put("whatsapp", "com.whatsapp");
        APPS.put("youtube", "com.google.android.youtube");
        APPS.put("maps", "com.google.android.apps.maps");
        APPS.put("chrome", "com.android.chrome");
        APPS.put("gmail", "com.google.android.gm");
        APPS.put("calendar", "com.google.android.calendar");
        APPS.put("clock", "com.google.android.deskclock");
        APPS.put("photos", "com.google.android.apps.photos");
        APPS.put("messages", "com.google.android.apps.messaging");
    }

    private void launch(PluginCall call, Intent intent) {
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No app on this phone can do that.");
        } catch (Exception e) {
            call.reject("Could not do that: " + e.getMessage());
        }
    }

    @PluginMethod
    public void setAlarm(PluginCall call) {
        Integer hour = call.getInt("hour");
        Integer minutes = call.getInt("minutes");
        if (hour == null || minutes == null || hour < 0 || hour > 23 || minutes < 0 || minutes > 59) {
            call.reject("That time is not valid.");
            return;
        }
        Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM);
        intent.putExtra(AlarmClock.EXTRA_HOUR, hour.intValue());
        intent.putExtra(AlarmClock.EXTRA_MINUTES, minutes.intValue());
        intent.putExtra(AlarmClock.EXTRA_MESSAGE, call.getString("message", "NOVA"));
        intent.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
        launch(call, intent);
    }

    @PluginMethod
    public void setTimer(PluginCall call) {
        Integer seconds = call.getInt("seconds");
        if (seconds == null || seconds < 1 || seconds > 86400) {
            call.reject("That timer length is not valid.");
            return;
        }
        Intent intent = new Intent(AlarmClock.ACTION_SET_TIMER);
        intent.putExtra(AlarmClock.EXTRA_LENGTH, seconds.intValue());
        intent.putExtra(AlarmClock.EXTRA_MESSAGE, call.getString("message", "NOVA"));
        intent.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
        launch(call, intent);
    }

    @PluginMethod
    public void addEvent(PluginCall call) {
        Long begin = call.getLong("begin");
        Long end = call.getLong("end");
        String title = call.getString("title", "Event");
        if (begin == null || end == null || end.longValue() <= begin.longValue()) {
            call.reject("The event time is not valid.");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_INSERT);
        intent.setData(CalendarContract.Events.CONTENT_URI);
        intent.putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin.longValue());
        intent.putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end.longValue());
        intent.putExtra(CalendarContract.Events.TITLE, title);
        intent.putExtra(CalendarContract.Events.EVENT_LOCATION, call.getString("location", ""));
        intent.putExtra(CalendarContract.Events.DESCRIPTION, call.getString("description", ""));
        launch(call, intent);
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        String key = call.getString("app", "");
        if ("files".equals(key) || "file manager".equals(key) || "file_manager".equals(key)) {
            // Use Android's system document picker rather than guessing a vendor file-manager package.
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            launch(call, intent);
            return;
        }
        if ("camera".equals(key)) {
            launch(call, new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA));
            return;
        }
        if ("settings".equals(key)) {
            launch(call, new Intent(Settings.ACTION_SETTINGS));
            return;
        }
        String packageName = APPS.get(key);
        if (packageName == null) {
            call.reject("I can not open that app.");
            return;
        }
        Intent intent = getContext().getPackageManager().getLaunchIntentForPackage(packageName);
        if (intent == null) {
            call.reject("That app is not installed.");
            return;
        }
        launch(call, intent);
    }

    @PluginMethod
    public void dial(PluginCall call) {
        String number = call.getString("number", "");
        if (number == null || !number.matches("^\\+?[0-9 ()-]{3,20}$")) {
            call.reject("That phone number is not valid.");
            return;
        }
        launch(call, new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(number))));
    }
}
