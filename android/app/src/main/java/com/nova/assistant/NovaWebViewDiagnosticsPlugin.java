package com.nova.assistant;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSArray;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Small, local-only store for Android WebView renderer health events. */
@CapacitorPlugin(name = "NovaWebViewDiagnostics")
public class NovaWebViewDiagnosticsPlugin extends Plugin {
    private static final String PREFS = "nova_webview_diagnostics";
    private static final String EVENTS = "events";
    private static final int MAX_EVENTS = 50;

    public static synchronized void record(Context context, String message) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            JSONArray events = new JSONArray(prefs.getString(EVENTS, "[]"));
            JSONObject event = new JSONObject();
            event.put("id", "native-webview-" + System.currentTimeMillis() + "-" + events.length());
            SimpleDateFormat timestamp = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            timestamp.setTimeZone(TimeZone.getTimeZone("UTC"));
            event.put("time", timestamp.format(new Date()));
            event.put("kind", "app-diagnostic");
            event.put("message", message);
            events.put(event);
            JSONArray bounded = new JSONArray();
            for (int i = Math.max(0, events.length() - MAX_EVENTS); i < events.length(); i++) {
                bounded.put(events.get(i));
            }
            prefs.edit().putString(EVENTS, bounded.toString()).apply();
        } catch (Exception ignored) {
            // Diagnostics must never affect the app's renderer lifecycle.
        }
    }

    @PluginMethod
    public void getEvents(PluginCall call) {
        try {
            String raw = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(EVENTS, "[]");
            call.resolve(new com.getcapacitor.JSObject().put("events", new JSArray(raw)));
        } catch (Exception error) {
            call.reject("Could not read Android WebView diagnostics.");
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(EVENTS).apply();
        call.resolve();
    }
}
