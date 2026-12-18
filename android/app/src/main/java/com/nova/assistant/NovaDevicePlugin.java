package com.nova.assistant;

import android.app.AlertDialog;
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

    /**
     * Native confirmation is intentional defense in depth: WebView JavaScript can
     * invoke Capacitor plugins directly, so the React approval screen alone is
     * not a sufficient gate for phone side effects.
     */
    private void confirmAndLaunch(PluginCall call, String summary, Intent intent) {
        getActivity().runOnUiThread(() -> new AlertDialog.Builder(getActivity())
            .setTitle("Confirm phone action")
            .setMessage(summary + "\n\nAllow NOVA to continue?")
            .setNegativeButton("Cancel", (dialog, which) ->
                call.reject("Phone action cancelled."))
            .setPositiveButton("Allow", (dialog, which) -> launch(call, intent))
            .setOnCancelListener(dialog -> call.reject("Phone action cancelled."))
            .show());
    }

    private void launch(PluginCall call, Intent intent) {
        try {
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No app on this phone can do that.");
        } catch (Exception e) {
            call.reject("Could not do that.");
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
        confirmAndLaunch(call, String.format(java.util.Locale.ROOT, "Set an alarm for %02d:%02d", hour, minutes), intent);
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
        confirmAndLaunch(call, "Start a timer for " + seconds + " seconds", intent);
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
        confirmAndLaunch(call, "Open calendar to add: " + title, intent);
    }

    @PluginMethod
    public void openApp(PluginCall call) {
        String key = call.getString("app", "");
        if ("files".equals(key)) {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            intent.setType("*/*");
            confirmAndLaunch(call, "Open the file picker", intent);
            return;
        }
        if ("camera".equals(key)) {
            confirmAndLaunch(call, "Open the camera", new Intent(MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA));
            return;
        }
        if ("settings".equals(key)) {
            confirmAndLaunch(call, "Open Android settings", new Intent(Settings.ACTION_SETTINGS));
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
        confirmAndLaunch(call, "Open " + key, intent);
    }

    @PluginMethod
    public void dial(PluginCall call) {
        String number = call.getString("number", "");
        if (number == null || !number.matches("^\\+?[0-9 ()-]{3,20}$")) {
            call.reject("That phone number is not valid.");
            return;
        }
        confirmAndLaunch(call, "Open the phone dialer for " + number + ". You must press Call yourself.", new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + Uri.encode(number))));
    }
}
