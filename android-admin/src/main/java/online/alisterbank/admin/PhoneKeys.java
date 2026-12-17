package online.alisterbank.admin;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import org.json.JSONObject;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.util.Arrays;
import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

final class PhoneKeys {
    static final String LOGIN = "admin.login", ACTION = "admin.action", PIN = "admin.pin";
    private final KeyStore store = KeyStore.getInstance("AndroidKeyStore");
    private final SharedPreferences prefs;

    PhoneKeys(SharedPreferences prefs) throws Exception {
        this.prefs = prefs;
        store.load(null);
    }

    static String encode(byte[] data) { return Base64.encodeToString(data, Base64.NO_WRAP); }
    boolean setup() { return !prefs.contains("check"); }

    private void generate(String alias, boolean biometric) throws Exception {
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC", "AndroidKeyStore");
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256);
        if (biometric) spec.setUserAuthenticationRequired(true)
                .setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG)
                .setInvalidatedByBiometricEnrollment(true);
        generator.initialize(spec.build());
        generator.generateKeyPair();
    }

    private byte[] verifier(char[] pin, byte[] salt) throws Exception {
        PBEKeySpec pbe = new PBEKeySpec(pin, salt, 210000, 256);
        byte[] derived = null;
        try {
            derived = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(pbe).getEncoded();
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(store.getKey(PIN, null));
            return mac.doFinal(derived);
        } finally {
            pbe.clearPassword();
            if (derived != null) Arrays.fill(derived, (byte)0);
        }
    }

    long remaining() {
        return Math.max(0, prefs.getLong("until", 0) - System.currentTimeMillis());
    }

    boolean unlock(char[] code) throws Exception {
        if (remaining() > 0 || code.length != 4) return false;
        if (setup()) {
            // A new PIN always creates a new device reference. Never adopt old keys.
            generate(LOGIN, false);
            generate(ACTION, true);
            KeyGenerator kg = KeyGenerator.getInstance("HmacSHA256", "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(PIN, KeyProperties.PURPOSE_SIGN).build());
            kg.generateKey();
            byte[] salt = new byte[24];
            new SecureRandom().nextBytes(salt);
            return prefs.edit().clear().putString("salt", encode(salt))
                    .putString("check", encode(verifier(code, salt))).commit();
        }
        byte[] salt = Base64.decode(prefs.getString("salt", ""), Base64.DEFAULT);
        byte[] expected = Base64.decode(prefs.getString("check", ""), Base64.DEFAULT);
        boolean ok = MessageDigest.isEqual(verifier(code, salt), expected);
        int misses = ok ? 0 : prefs.getInt("misses", 0) + 1;
        long until = misses < 5 ? 0 : System.currentTimeMillis() + (30000L << Math.min(7, misses - 5));
        if (!prefs.edit().putInt("misses", misses).putLong("until", until).commit())
            throw new GeneralSecurityException();
        return ok;
    }

    JSONObject identity() throws Exception {
        String login = encode(store.getCertificate(LOGIN).getPublicKey().getEncoded());
        String action = encode(store.getCertificate(ACTION).getPublicKey().getEncoded());
        return new JSONObject().put("deviceId", "and-" + RequestProof.hash(login + action))
                .put("loginKey", login).put("actionKey", action);
    }

    Signature signer(boolean login) throws Exception {
        Signature proof = Signature.getInstance("SHA256withECDSA");
        proof.initSign((PrivateKey)store.getKey(login ? LOGIN : ACTION, null));
        return proof;
    }
}
