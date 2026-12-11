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
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Encrypted app secrets backed by an AndroidKeyStore AES-256 key. */
@CapacitorPlugin(name = "NovaSecureStorage")
public class NovaSecureStoragePlugin extends Plugin {
    private static final String PREFS = "nova_secure_storage";
    private static final String KEY_ALIAS = "nova_secure_storage_aes_gcm_v1";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        java.security.Key existing = store.getKey(KEY_ALIAS, null);
        if (existing instanceof SecretKey) return (SecretKey) existing;

        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    private boolean validName(String name) {
        return name != null && name.matches("[A-Za-z0-9._-]{1,100}");
    }

    @PluginMethod
    public void get(PluginCall call) {
        String name = call.getString("name");
        if (!validName(name)) { call.reject("Invalid secret name."); return; }
        try {
            String stored = getContext().getSharedPreferences(PREFS, 0).getString(name, null);
            JSObject result = new JSObject();
            if (stored == null) { result.put("value", (String) null); call.resolve(result); return; }
            byte[] packed = Base64.decode(stored, Base64.NO_WRAP);
            if (packed.length <= IV_BYTES) throw new IllegalStateException("Stored secret is invalid.");
            byte[] iv = Arrays.copyOfRange(packed, 0, IV_BYTES);
            byte[] cipherText = Arrays.copyOfRange(packed, IV_BYTES, packed.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(TAG_BITS, iv));
            String value = new String(cipher.doFinal(cipherText), StandardCharsets.UTF_8);
            result.put("value", value);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("Could not decrypt the stored secret. Re-enter it in Settings.", e);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String name = call.getString("name");
        String value = call.getString("value");
        if (!validName(name) || value == null || value.length() > 16384) {
            call.reject("Invalid secret name or value."); return;
        }
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
            byte[] iv = cipher.getIV();
            byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            byte[] packed = new byte[iv.length + encrypted.length];
            System.arraycopy(iv, 0, packed, 0, iv.length);
            System.arraycopy(encrypted, 0, packed, iv.length, encrypted.length);
            boolean saved = getContext().getSharedPreferences(PREFS, 0).edit()
                .putString(name, Base64.encodeToString(packed, Base64.NO_WRAP)).commit();
            if (!saved) throw new IllegalStateException("Storage write failed.");
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not securely store this secret.", e);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String name = call.getString("name");
        if (!validName(name)) { call.reject("Invalid secret name."); return; }
        boolean removed = getContext().getSharedPreferences(PREFS, 0).edit().remove(name).commit();
        if (removed) call.resolve(); else call.reject("Could not remove the stored secret.");
    }
}
