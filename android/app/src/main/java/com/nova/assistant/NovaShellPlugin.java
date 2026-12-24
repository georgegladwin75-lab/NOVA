package com.nova.assistant;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.util.List;
import java.util.Locale;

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
        Uri uri = Uri.parse(raw.trim());
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        boolean allowed = false;
        for (String candidate : OPEN_SCHEMES) {
            if (candidate.equals(scheme)) { allowed = true; break; }
        }
        if (!allowed) {
            call.reject("NOVA can only open web and mail links here. Use the dedicated confirmed phone actions for calls and messages.");
            return;
        }
        try {
            getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri));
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
        String requestedMime = call.getString("mime", "application/octet-stream");
        String base64 = call.getString("data", "");
        if (name != null && name.length() > 120) {
            call.reject("The file name is too long."); return;
        }
        if (base64 == null || base64.isEmpty()) {
            call.reject("The file is empty."); return;
        }
        long maxEncodedLength = ((MAX_OPEN_BYTES + 2L) / 3L) * 4L;
        if (base64.length() > maxEncodedLength) {
            call.reject("That file is too large to open on this phone."); return;
        }
        String safeName = (name == null ? "nova-file" : name.trim()).replaceAll("[^A-Za-z0-9._-]", "_");
        if (safeName.isEmpty() || ".".equals(safeName) || "..".equals(safeName)) safeName = "nova-file.bin";
        if (!safeName.contains(".")) safeName = safeName + ".bin";

        byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            call.reject("The file could not be read."); return;
        }
        if (bytes.length == 0 || bytes.length > MAX_OPEN_BYTES) {
            call.reject(bytes.length == 0 ? "The file is empty." : "That file is too large to open on this phone."); return;
        }
        String mime = requestedMime != null && requestedMime.length() <= 128
            ? safeOpenMime(requestedMime) : "application/octet-stream";
        writeAndOpenFile(call, safeName, mime, bytes);
    }

    private String safeOpenMime(String requested) {
        // Do not hand HTML, SVG, scripts, or arbitrary active content to a viewer.
        if (requested == null) return "application/octet-stream";
        String mime = requested.trim().toLowerCase(Locale.ROOT);
        switch (mime) {
            case "text/plain": case "text/markdown": case "text/csv": case "application/json":
            case "application/pdf":
            case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
            case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":
            case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
            case "image/png": case "image/jpeg": case "image/webp": case "image/gif":
            case "audio/mpeg": case "audio/wav": case "audio/ogg":
                return mime;
            default: return "application/octet-stream";
        }
    }

    private String safeExtension(String mime) {
        switch (mime) {
            case "text/plain": return ".txt";
            case "text/markdown": return ".md";
            case "text/csv": return ".csv";
            case "application/json": return ".json";
            case "application/pdf": return ".pdf";
            case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": return ".docx";
            case "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": return ".xlsx";
            case "application/vnd.openxmlformats-officedocument.presentationml.presentation": return ".pptx";
            case "image/png": return ".png";
            case "image/jpeg": return ".jpg";
            case "image/webp": return ".webp";
            case "image/gif": return ".gif";
            case "audio/mpeg": return ".mp3";
            case "audio/wav": return ".wav";
            case "audio/ogg": return ".ogg";
            default: return ".bin";
        }
    }

    private void writeAndOpenFile(PluginCall call, String safeName, String mime, byte[] bytes) {
        try {
            File dir = new File(getContext().getCacheDir(), "nova-open");
            if (!dir.exists() && !dir.mkdirs()) {
                call.reject("Could not prepare the file."); return;
            }
            File file = new File(dir, "nova-" + java.util.UUID.randomUUID().toString() + safeExtension(mime));
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
                out.flush();
            }
            Uri uri = FileProvider.getUriForFile(
                getContext(), getContext().getPackageName() + ".fileprovider", file
            );
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, mime);
            view.setClipData(ClipData.newRawUri(safeName, uri));
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            getActivity().runOnUiThread(() -> {
                try {
                    List<ResolveInfo> viewers = getContext().getPackageManager()
                        .queryIntentActivities(view, PackageManager.MATCH_DEFAULT_ONLY);
                    Intent launch = view;
                    String chooserTitle = "Open " + safeName;
                    if (viewers == null || viewers.isEmpty()) {
                        Intent share = new Intent(Intent.ACTION_SEND);
                        share.setType(mime);
                        share.putExtra(Intent.EXTRA_STREAM, uri);
                        share.setClipData(ClipData.newRawUri(safeName, uri));
                        share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        List<ResolveInfo> sharers = getContext().getPackageManager()
                            .queryIntentActivities(share, PackageManager.MATCH_DEFAULT_ONLY);
                        if (sharers == null || sharers.isEmpty()) {
                            call.reject("The file was created, but Android has no app available to open or share this file type.");
                            return;
                        }
                        launch = share;
                        chooserTitle = "Share " + safeName;
                    }
                    Intent chooser = Intent.createChooser(launch, chooserTitle);
                    chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    chooser.setClipData(ClipData.newRawUri(safeName, uri));
                    getActivity().startActivity(chooser);
                    call.resolve();
                } catch (ActivityNotFoundException e) {
                    call.reject("The file was created, but Android could not find an app to open it.");
                } catch (Exception e) {
                    call.reject("The file was created, but Android could not open it: " + e.getMessage());
                }
            });
        } catch (Exception e) {
            call.reject("Could not prepare the file for Android: " + e.getMessage());
        }
    }
}
