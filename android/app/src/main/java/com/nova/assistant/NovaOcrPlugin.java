package com.nova.assistant;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.JSObject;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

@CapacitorPlugin(name = "NovaOcr")
public class NovaOcrPlugin extends Plugin {
    private static final int MAX_IMAGE_BYTES = 5 * 1024 * 1024;

    @PluginMethod
    public void recognize(PluginCall call) {
        String encoded = call.getString("data", "");
        if (encoded == null || encoded.isEmpty()) {
            call.reject("No image data was provided for OCR.");
            return;
        }
        int comma = encoded.indexOf(',');
        if (comma >= 0) encoded = encoded.substring(comma + 1);
        long maxEncoded = ((MAX_IMAGE_BYTES + 2L) / 3L) * 4L;
        if (encoded.length() > maxEncoded) {
            call.reject("The OCR image is too large. Use an image smaller than 5 MB.");
            return;
        }

        final byte[] bytes;
        try {
            bytes = Base64.decode(encoded, Base64.DEFAULT);
        } catch (IllegalArgumentException error) {
            call.reject("The OCR image data is invalid.");
            return;
        }
        if (bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES) {
            call.reject("The OCR image is empty or too large.");
            return;
        }

        Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        if (bitmap == null) {
            call.reject("NOVA could not decode this image for OCR.");
            return;
        }

        final InputImage image = InputImage.fromBitmap(bitmap, 0);
        final com.google.mlkit.vision.text.TextRecognizer recognizer =
            TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        recognizer.process(image)
            .addOnSuccessListener(result -> {
                JSObject response = new JSObject();
                response.put("text", result.getText());
                response.put("blocks", result.getTextBlocks().size());
                call.resolve(response);
            })
            .addOnFailureListener(error -> call.reject(
                "On-device OCR failed: " + (error.getMessage() == null ? "unknown error" : error.getMessage())
            ))
            .addOnCompleteListener(task -> {
                recognizer.close();
                bitmap.recycle();
            });
    }
}
