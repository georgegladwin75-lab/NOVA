package com.nova.assistant;

import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens the system SMS composer with a prefilled draft.
 * NOVA never sends a paid SMS silently; the user must press Send in their SMS app.
 */
@CapacitorPlugin(name = "NovaSms")
public class NovaSmsPlugin extends Plugin {
    private void confirmAndLaunch(PluginCall call, String summary, Intent intent) {
        getActivity().runOnUiThread(() -> new AlertDialog.Builder(getActivity())
            .setTitle("Review message handoff")
            .setMessage(summary + "\n\nOpen the messaging app? NOVA will not send it.")
            .setNegativeButton("Cancel", (dialog, which) -> call.reject("Message handoff cancelled."))
            .setPositiveButton("Open app", (dialog, which) -> {
                try {
                    getActivity().startActivity(intent);
                    call.resolve();
                } catch (Exception e) {
                    call.reject("The messaging app could not be opened.");
                }
            })
            .setOnCancelListener(dialog -> call.reject("Message handoff cancelled."))
            .show());
    }
    @PluginMethod
    public void sendSms(PluginCall call) {
        String to = call.getString("to", "");
        String body = call.getString("body", "");
        if (to == null || !to.matches("^\\+?[0-9 ()-]{3,20}$")) {
            call.reject("A valid recipient number is required.");
            return;
        }
        if (body == null || body.trim().isEmpty() || body.length() > 10000) {
            call.reject("A valid message body is required.");
            return;
        }

        try {
            Intent intent = new Intent(Intent.ACTION_SENDTO);
            intent.setData(Uri.parse("smsto:" + Uri.encode(to.trim())));
            intent.putExtra("sms_body", body);
            confirmAndLaunch(call, "To: " + to.trim() + "\nMessage: " + body.trim().substring(0, Math.min(240, body.trim().length())), intent);
        } catch (Exception e) {
            call.reject("The SMS composer could not be opened.");
        }
    }

    @PluginMethod
    public void openWhatsApp(PluginCall call) {
        String to = call.getString("to", "");
        String body = call.getString("body", "");
        try {
            String number = to == null ? "" : to.replaceAll("[^0-9]", "");
            if (number.isEmpty()) {
                call.reject("A valid recipient number is required.");
                return;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW);
            String url = "https://wa.me/" + number;
            if (body != null && !body.trim().isEmpty()) {
                url += "?text=" + Uri.encode(body);
            }
            intent.setData(Uri.parse(url));
            intent.setPackage("com.whatsapp");
            confirmAndLaunch(call, "WhatsApp recipient: " + number + "\nMessage: " + (body == null ? "" : body.trim().substring(0, Math.min(240, body.trim().length()))), intent);
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Intent.ACTION_VIEW,
                    Uri.parse("https://wa.me/" + (to == null ? "" : to.replaceAll("[^0-9]", "")) +
                    (body == null || body.trim().isEmpty() ? "" : "?text=" + Uri.encode(body))));
                confirmAndLaunch(call, "WhatsApp recipient: " + (to == null ? "" : to.replaceAll("[^0-9]", "")) + "\nMessage: " + (body == null ? "" : body.trim().substring(0, Math.min(240, body.trim().length()))), fallback);
            } catch (Exception ignored) {
                call.reject("WhatsApp could not be opened.");
            }
        }
    }
}
