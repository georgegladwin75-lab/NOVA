package com.nova.assistant;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.JSObject;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

import org.json.JSONObject;

@CapacitorPlugin(name = "NovaSecureStorage")
public class NovaSecureStoragePlugin extends Plugin {
    private static final String ALIAS = "nova_omniroute_secret";
    private static final String PREFS = "nova_secure_storage";
    private static final String ENTRY = "omniroute_api_key";

    private SecretKey getKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);

        if (store.containsAlias(ALIAS)) {
            return (SecretKey) store.getKey(ALIAS, null);
        }

        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore"
        );
        generator.init(new KeyGenParameterSpec.Builder(
            ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .build());

        return generator.generateKey();
    }

    private String decryptSecret() throws Exception {
        SharedPreferences prefs =
            getContext().getSharedPreferences(PREFS, 0);
        String stored = prefs.getString(ENTRY, "");

        if (stored == null || stored.isEmpty()) return "";

        String[] parts = stored.split("\\.", 2);
        if (parts.length != 2) throw new Exception("Invalid storage");

        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(
            Cipher.DECRYPT_MODE,
            getKey(),
            new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP))
        );

        byte[] plain = cipher.doFinal(
            Base64.decode(parts[1], Base64.NO_WRAP)
        );
        return new String(plain, StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void setSecret(PluginCall call) {
        try {
            String value = call.getString("value", "").trim();

            if (value.length() > 8192) {
                call.reject("Secret is too long.");
                return;
            }

            if (value.isEmpty()) {
                getContext().getSharedPreferences(PREFS, 0)
                    .edit().remove(ENTRY).commit();
                call.resolve();
                return;
            }

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getKey());

            byte[] encrypted = cipher.doFinal(
                value.getBytes(StandardCharsets.UTF_8)
            );

            String stored =
                Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP)
                + "."
                + Base64.encodeToString(encrypted, Base64.NO_WRAP);

            boolean saved = getContext().getSharedPreferences(PREFS, 0)
                .edit().putString(ENTRY, stored).commit();

            if (!saved) throw new Exception("Storage write failed");
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not protect the OmniRoute key.");
        }
    }

    @PluginMethod
    public void activateOmniRoute(PluginCall call) {
        String novaToken = call.getString("novaToken", "");

        if (novaToken == null || novaToken.length() < 16) {
            call.reject("Save a valid NOVA access token first.");
            return;
        }

        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                String secret = decryptSecret();
                if (secret.isEmpty()) {
                    throw new Exception("No stored key");
                }

                URL url = new URL(
                    "http://127.0.0.1:3001/api/internal/omniroute/activate"
                );
                connection = (HttpURLConnection) url.openConnection();
                connection.setRequestMethod("POST");
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(10000);
                connection.setDoOutput(true);
                connection.setRequestProperty(
                    "Content-Type", "application/json"
                );
                connection.setRequestProperty("x-nova-token", novaToken);

                JSONObject body = new JSONObject();
                body.put("apiKey", secret);

                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                try (OutputStream output = connection.getOutputStream()) {
                    output.write(bytes);
                }

                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) {
                    throw new Exception("Activation rejected");
                }

                JSObject result = new JSObject();
                result.put("configured", true);
                call.resolve(result);
            } catch (Exception e) {
                call.reject(
                    "Could not activate OmniRoute. Check that NOVA's local server is running."
                );
            } finally {
                if (connection != null) connection.disconnect();
            }
        }).start();
    }
}
