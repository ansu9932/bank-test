package online.alisterbank.admin;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

final class RequestProof {
    static String hash(String text) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(64);
            for (byte b : bytes) hex.append(Integer.toHexString(256 + (b & 255)).substring(1));
            return hex.toString();
        } catch (NoSuchAlgorithmException e) { throw new AssertionError(e); }
    }
    static byte[] message(boolean login, String method, String path, String session,
                          String body, String device, long stamp) {
        if (!method.matches("POST|PATCH|PUT|DELETE") || !path.matches("/api/admin/[!-~]+")
                || path.contains("..") || path.contains("#") || path.contains("\\")
                || !session.matches("[0-9a-f]{64}") || !body.matches("[0-9a-f]{64}"))
            throw new SecurityException();
        if (login) {
            if (!"POST".equals(method) || !"/api/admin/phone-session".equals(path)
                    || !hash("").equals(session)
                    || !hash("{\"deviceId\":\"" + device + "\"}").equals(body))
                throw new SecurityException();
        } else if (session.equals(hash("")) || path.startsWith("/api/admin/phone-session")) {
            throw new SecurityException();
        }
        return String.join("\n", "alister-admin-v1", String.valueOf(stamp), method, path,
                session, body).getBytes(StandardCharsets.UTF_8);
    }
}
