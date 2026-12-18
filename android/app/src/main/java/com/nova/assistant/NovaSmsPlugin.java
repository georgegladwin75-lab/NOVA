package com.nova.assistant;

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
            getActivity().startActivity(intent);
            call.resolve();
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
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent fallback = new Intent(Intent.ACTION_VIEW,
                    Uri.parse("https://wa.me/" + (to == null ? "" : to.replaceAll("[^0-9]", "")) +
                    (body == null || body.trim().isEmpty() ? "" : "?text=" + Uri.encode(body))));
                getActivity().startActivity(fallback);
                call.resolve();
            } catch (Exception ignored) {
                call.reject("WhatsApp could not be opened.");
            }
        }
    }
}
