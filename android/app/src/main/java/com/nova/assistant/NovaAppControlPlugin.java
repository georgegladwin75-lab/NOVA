package com.nova.assistant;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.provider.ContactsContract;
import androidx.core.content.ContextCompat;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/** Explicit, read-only bridge for NOVA's user-enabled cross-app awareness service. */
@CapacitorPlugin(name = "NovaAppControl", permissions = { @Permission(alias = "contacts", strings = { Manifest.permission.READ_CONTACTS }) })
public class NovaAppControlPlugin extends Plugin {
    @PluginMethod
    public void getStatus(PluginCall call) {
        JSObject result = new JSObject();
        result.put("enabled", NovaAccessibilityService.isEnabled());
        result.put("settingsAction", Settings.ACTION_ACCESSIBILITY_SETTINGS);
        call.resolve(result);
    }

    @PluginMethod
    public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open Android Accessibility settings.");
        }
    }

    @PluginMethod
    public void requestContactsPermission(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED) {
            JSObject result = new JSObject(); result.put("status", "granted"); call.resolve(result); return;
        }
        requestPermissionForAlias("contacts", call, "contactsPermissionCallback");
    }

    @PermissionCallback
    private void contactsPermissionCallback(PluginCall call) {
        JSObject result = new JSObject();
        result.put("status", ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_CONTACTS) == PackageManager.PERMISSION_GRANTED ? "granted" : "denied");
        call.resolve(result);
    }

    @PluginMethod
    public void findContacts(PluginCall call) {
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) {
            call.reject("Contacts permission is not granted. Request it first."); return;
        }
        String query = call.getString("query", "").trim();
        if (query.isEmpty()) { call.reject("A contact name is required."); return; }
        com.getcapacitor.JSArray matches = new com.getcapacitor.JSArray();
        String[] projection = { ContactsContract.Contacts._ID, ContactsContract.Contacts.DISPLAY_NAME };
        try (Cursor cursor = getContext().getContentResolver().query(
                ContactsContract.Contacts.CONTENT_URI, projection,
                ContactsContract.Contacts.DISPLAY_NAME + " LIKE ?", new String[] { "%" + query + "%" },
                ContactsContract.Contacts.DISPLAY_NAME + " COLLATE NOCASE ASC")) {
            int count = 0;
            while (cursor != null && cursor.moveToNext() && count < 10) {
                String id = cursor.getString(0);
                String name = cursor.getString(1);
                com.getcapacitor.JSArray numbers = new com.getcapacitor.JSArray();
                try (Cursor phones = getContext().getContentResolver().query(
                        ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
                        new String[] { ContactsContract.CommonDataKinds.Phone.NUMBER },
                        ContactsContract.CommonDataKinds.Phone.CONTACT_ID + " = ?",
                        new String[] { id }, null)) {
                    while (phones != null && phones.moveToNext() && numbers.length() < 5) numbers.put(phones.getString(0));
                }
                JSObject item = new JSObject(); item.put("name", name); item.put("phoneNumbers", numbers); matches.put(item); count++;
            }
            JSObject result = new JSObject(); result.put("matches", matches); result.put("count", matches.length()); call.resolve(result);
        } catch (Exception error) { call.reject("Could not read contacts on this device."); }
    }

    @PluginMethod
    public void scrollActiveScreen(PluginCall call) {
        String direction = call.getString("direction", "");
        JSObject result = NovaAccessibilityService.scrollVisibleScreen(direction);
        if (!result.optBoolean("enabled", false)) { call.reject("NOVA app interaction is not enabled."); return; }
        call.resolve(result);
    }

    @PluginMethod
    public void tapActiveControl(PluginCall call) {
        JSObject result = NovaAccessibilityService.tapVisibleControl(call.getString("label", ""));
        if (!result.optBoolean("enabled", false)) { call.reject("NOVA app interaction is not enabled."); return; }
        call.resolve(result);
    }

    @PluginMethod
    public void setActiveText(PluginCall call) {
        JSObject result = NovaAccessibilityService.setVisibleText(call.getString("label", ""), call.getString("value", ""));
        if (!result.optBoolean("enabled", false)) { call.reject("NOVA app interaction is not enabled."); return; }
        call.resolve(result);
    }

    @PluginMethod
    public void inspectActiveScreen(PluginCall call) {
        JSObject result = NovaAccessibilityService.readVisibleScreen();
        if (!result.optBoolean("enabled", false)) {
            call.reject("NOVA app interaction is not enabled. Open Android Accessibility settings and enable it first.");
            return;
        }
        call.resolve(result);
    }
}
