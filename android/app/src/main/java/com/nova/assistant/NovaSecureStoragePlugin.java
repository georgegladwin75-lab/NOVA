package com.nova.assistant;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Iterator;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Encrypts provider credentials with a non-exportable Android Keystore AES key. */
@CapacitorPlugin(name = "NovaSecureStorage")
public class NovaSecureStoragePlugin extends Plugin {
    private static final String PREFS = "nova_secure_credentials_v1";
    private static final String KEY_ALIAS = "com.nova.assistant.credentials.v1";
    private static final String[] ALLOWED = { "groq", "nvidia", "fish", "tavily", "voice" };
    private static final int GCM_TAG_BITS = 128;

    private boolean allowed(String name) {
        for (String item : ALLOWED) if (item.equals(name)) return true;
        return false;
    }

    private SecretKey getExistingKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        java.security.Key existing = store.getKey(KEY_ALIAS, null);
        return existing instanceof SecretKey ? (SecretKey) existing : null;
    }

    private SecretKey getOrCreateKey() throws Exception {
        SecretKey existing = getExistingKey();
        if (existing != null) return existing;

        // Never generate a replacement key over an existing encrypted vault:
        // doing so would make the old credentials permanently undecryptable.
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, 0);
        if (!prefs.getAll().isEmpty()) {
            throw new IllegalStateException("Credential encryption key is missing");
        }

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build());
        return generator.generateKey();
    }

    private String encrypt(String value) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] iv = cipher.getIV();
        byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] packed = new byte[iv.length + encrypted.length];
        System.arraycopy(iv, 0, packed, 0, iv.length);
        System.arraycopy(encrypted, 0, packed, iv.length, encrypted.length);
        return Base64.encodeToString(packed, Base64.NO_WRAP);
    }

    private String decrypt(String packedValue) throws Exception {
        byte[] packed = Base64.decode(packedValue, Base64.NO_WRAP);
        if (packed.length <= 12 + 16) throw new IllegalStateException("Invalid encrypted value");
        byte[] iv = new byte[12];
        byte[] encrypted = new byte[packed.length - iv.length];
        System.arraycopy(packed, 0, iv, 0, iv.length);
        System.arraycopy(packed, iv.length, encrypted, 0, encrypted.length);
        SecretKey key = getExistingKey();
        if (key == null) throw new IllegalStateException("Credential encryption key is missing");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(GCM_TAG_BITS, iv));
        return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void getAll(PluginCall call) {
        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS, 0);
            JSObject values = new JSObject();
            for (String name : ALLOWED) {
                String encrypted = prefs.getString(name, null);
                if (encrypted != null) values.put(name, decrypt(encrypted));
            }
            JSObject result = new JSObject();
            result.put("values", values);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Secure storage could not be unlocked. Credentials were not returned.");
        }
    }

    @PluginMethod
    public void setAll(PluginCall call) {
        JSObject values = call.getObject("values");
        if (values == null) {
            call.reject("Credential values are missing.");
            return;
        }
        try {
            SharedPreferences.Editor editor = getContext().getSharedPreferences(PREFS, 0).edit();
            Iterator<String> keys = values.keys();
            while (keys.hasNext()) {
                String name = keys.next();
                if (!allowed(name)) {
                    call.reject("Unsupported secure-storage entry.");
                    return;
                }
                String value = values.getString(name);
                if (value == null || value.trim().isEmpty()) {
                    editor.remove(name);
                } else {
                    if (value.length() > 4096) {
                        call.reject("Credential value is too long.");
                        return;
                    }
                    editor.putString(name, encrypt(value.trim()));
                }
            }
            if (!editor.commit()) {
                call.reject("Secure storage could not save the credentials.");
                return;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Secure storage could not save the credentials.");
        }
    }

    @PluginMethod
    public void removeAll(PluginCall call) {
        boolean removed = getContext().getSharedPreferences(PREFS, 0).edit().clear().commit();
        if (removed) call.resolve();
        else call.reject("Secure storage could not clear the credentials.");
    }
}
