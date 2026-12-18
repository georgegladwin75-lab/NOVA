package com.nova.assistant;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.util.Locale;

/**
 * Hands links and generated documents to the phone's own apps, so a tap opens
 * the real PDF viewer, mail app or WhatsApp instead of a blank WebView tab.
 */
@CapacitorPlugin(name = "NovaShell")
public class NovaShellPlugin extends Plugin {
    private static final String[] OPEN_SCHEMES = { "http", "https", "mailto" };
    private static final int MAX_OPEN_BYTES = 20 * 1024 * 1024;

    @PluginMethod
    public void openUrl(PluginCall call) {
        String raw = call.getString("url", "");
        if (raw == null || raw.trim().isEmpty()) {
            call.reject("That link is empty.");
            return;
        }

        Uri uri;
        try {
            uri = Uri.parse(raw.trim());
        } catch (Exception e) {
            call.reject("That link is not valid.");
            return;
        }

        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        boolean allowed = false;
        for (String candidate : OPEN_SCHEMES) {
            if (candidate.equals(scheme)) {
                allowed = true;
                break;
            }
        }
        if (!allowed) {
            call.reject("NOVA can only open web and mail links here. Use the dedicated confirmed phone actions for calls and messages.");
            return;
        }

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No app on this phone can open that link.");
        } catch (Exception e) {
            call.reject("Could not open that link: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openFile(PluginCall call) {
        String name = call.getString("name", "nova-file");
        String mime = call.getString("mime", "application/octet-stream");
        String base64 = call.getString("data", "");
        if (base64 == null || base64.isEmpty()) {
            call.reject("The file is empty.");
            return;
        }

        String safeName = String.valueOf(name).replaceAll("[^A-Za-z0-9._-]", "_");
        if (!safeName.contains(".")) safeName = safeName + ".bin";

        byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("The file could not be read.");
            return;
        }
        if (bytes.length > MAX_OPEN_BYTES) {
            call.reject("That file is too large to open on this phone.");
            return;
        }

        try {
            File dir = new File(getContext().getCacheDir(), "nova-open");
            if (!dir.exists() && !dir.mkdirs()) {
                call.reject("Could not prepare the file.");
                return;
            }
            File file = new File(dir, safeName);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
            }

            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                file
            );
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getActivity().startActivity(Intent.createChooser(intent, "Open " + safeName));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("No app on this phone can open that file.");
        } catch (Exception e) {
            call.reject("Could not open the file: " + e.getMessage());
        }
    }
}
