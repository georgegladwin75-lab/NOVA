package com.nova.assistant;

import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.provider.AlarmClock;
import android.provider.CalendarContract;
import android.provider.MediaStore;
import android.provider.Settings;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.text.Normalizer;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Routine app/file handoffs launch directly. High-impact actions are handed to Android's
 * own review UI: alarms and timers must not bypass the Clock app, calendar events open
 * the event editor, and calls only open the dialer. App discovery is limited to launcher activities.
 */
@CapacitorPlugin(name = "NovaDevice")
public class NovaDevicePlugin extends Plugin {
    private static final Map<String, String> APPS = new HashMap<>();

    static {
        APPS.put("whatsapp", "com.whatsapp");
        APPS.put("instagram", "com.instagram.android");
        APPS.put("youtube", "com.google.android.youtube");
        APPS.put("maps", "com.google.android.apps.maps");
        APPS.put("chrome", "com.android.chrome");
        APPS.put("gmail", "com.google.android.gm");
        APPS.put("calendar", "com.google.android.calendar");
        APPS.put("clock", "com.google.android.deskclock");
        APPS.put("photos", "com.google.android.apps.photos");
        APPS.put("messages", "com.google.android.apps.messaging");
    }

    // This helper deliberately does not add a second NOVA dialog. For actions with
    // side effects, the intent must leave final review/save/start to the Android app.
    private void confirmAndLaunch(PluginCall call, String summary, Intent intent) {
        launch(call, intent);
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
        // Never skip the Clock UI: a compromised WebView must not silently create alarms.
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
        // Never skip the Clock UI: the user reviews and starts the timer in Android.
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
        String packageName = resolveInstalledLaunchableApp(key);
        if (packageName == null) {
            call.reject("I couldn't find one installed app matching \"" + key + "\". Try its full app name.");
            return;
        }
        Intent intent = getContext().getPackageManager().getLaunchIntentForPackage(packageName);
        if (intent == null) {
            call.reject("That app is installed but does not provide a launchable activity.");
            return;
        }
        confirmAndLaunch(call, "Open " + key, intent);
    }

    /**
     * Discover only apps that expose a normal launcher icon. This avoids requesting visibility into every installed package
     * and never launches arbitrary exported components or package names supplied by the model.
     */
    private String normalizeAppName(String value) {
        String normalized = Normalizer.normalize(value == null ? "" : value, Normalizer.Form.NFKD)
            .replaceAll("\\p{M}+", "")
            .toLowerCase(Locale.ROOT)
            .replaceAll("[^a-z0-9]+", " ")
            .trim();
        return normalized.replaceAll("\\s+", " ");
    }

    private String resolveInstalledLaunchableApp(String requestedName) {
        String requested = normalizeAppName(requestedName);
        if (requested.isEmpty() || requested.length() > 100) return null;

        String knownPackage = APPS.get(requested);
        PackageManager pm = getContext().getPackageManager();
        if (knownPackage != null && pm.getLaunchIntentForPackage(knownPackage) != null) {
            return knownPackage;
        }

        Intent launcherQuery = new Intent(Intent.ACTION_MAIN);
        launcherQuery.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> launchers = pm.queryIntentActivities(launcherQuery, 0);
        String exactMatch = null;
        String partialMatch = null;
        for (ResolveInfo info : launchers) {
            if (info.activityInfo == null) continue;
            String packageName = info.activityInfo.packageName;
            if (getContext().getPackageName().equals(packageName)) continue;
            CharSequence label = info.loadLabel(pm);
            String appLabel = normalizeAppName(label == null ? "" : label.toString());
            String packageLabel = normalizeAppName(packageName.substring(packageName.lastIndexOf('.') + 1));
            if (requested.equals(appLabel) || requested.equals(packageLabel)) {
                if (exactMatch != null && !exactMatch.equals(packageName)) return null;
                exactMatch = packageName;
            } else if (appLabel.contains(requested) || requested.contains(appLabel)
                    || packageLabel.contains(requested)) {
                if (partialMatch != null && !partialMatch.equals(packageName)) partialMatch = "";
                else if (partialMatch == null) partialMatch = packageName;
            }
        }
        if (exactMatch != null) return exactMatch;
        return partialMatch == null || partialMatch.isEmpty() ? null : partialMatch;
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
