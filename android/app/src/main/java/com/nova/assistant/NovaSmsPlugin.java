package com.nova.assistant;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.telephony.SmsManager;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "NovaSms",
    permissions = {
        @Permission(
            alias = "sms",
            strings = { Manifest.permission.SEND_SMS }
        )
    }
)
public class NovaSmsPlugin extends Plugin {
    @PluginMethod
    public void sendSms(PluginCall call) {
        String to = call.getString("to", "");
        String body = call.getString("body", "");
        if (to == null || to.trim().isEmpty()) {
            call.reject("A recipient number is required.");
            return;
        }
        if (body == null || body.trim().isEmpty()) {
            call.reject("A message body is required.");
            return;
        }

        if (getPermissionState("sms") != com.getcapacitor.PermissionState.GRANTED) {
            requestPermissionForAlias("sms", call, "permissionCallback");
            return;
        }

        doSend(call, to.trim(), body);
    }

    @PermissionCallback
    private void permissionCallback(PluginCall call) {
        if (getPermissionState("sms") == com.getcapacitor.PermissionState.GRANTED) {
            String to = call.getString("to", "");
            String body = call.getString("body", "");
            doSend(call, to == null ? "" : to.trim(), body == null ? "" : body);
        } else {
            call.reject("SMS permission was denied.");
        }
    }

    private void doSend(PluginCall call, String to, String body) {
        try {
            SmsManager manager = (SmsManager) getContext().getSystemService("sms");
            if (manager == null) {
                call.reject("This phone cannot send SMS.");
                return;
            }
            if (body.length() > 160) {
                java.util.ArrayList<String> parts = manager.divideMessage(body);
                manager.sendMultipartTextMessage(to, null, parts, null, null);
            } else {
                manager.sendTextMessage(to, null, body, null, null);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("SMS could not be sent: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openWhatsApp(PluginCall call) {
        String to = call.getString("to", "");
        String body = call.getString("body", "");
        try {
            String number = to == null ? "" : to.replaceAll("[^0-9]", "");
            android.content.Intent intent = new android.content.Intent(android.content.Intent.ACTION_VIEW);
            String url = "https://wa.me/" + number;
            if (body != null && !body.trim().isEmpty()) {
                url += "?text=" + Uri.encode(body);
            }
            intent.setData(Uri.parse(url));
            intent.setPackage("com.whatsapp");
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            // Fall back to the generic browser handler if WhatsApp is not installed.
            try {
                android.content.Intent fallback = new android.content.Intent(android.content.Intent.ACTION_VIEW,
                        Uri.parse("https://wa.me/" + (to == null ? "" : to.replaceAll("[^0-9]", "")) +
                                (body == null || body.trim().isEmpty() ? "" : "?text=" + Uri.encode(body))));
                getActivity().startActivity(fallback);
                call.resolve();
            } catch (Exception ex) {
                call.reject("WhatsApp could not be opened: " + ex.getMessage());
            }
        }
    }
}
