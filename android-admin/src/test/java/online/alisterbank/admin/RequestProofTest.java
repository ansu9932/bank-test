package online.alisterbank.admin;

import org.junit.Test;
import static org.junit.Assert.*;
import static online.alisterbank.admin.RequestProof.*;
import java.nio.charset.StandardCharsets;
import java.security.*;

public class RequestProofTest {
    private final String phone = "and-" + hash("test");
    private final String login = "/api/admin/phone-session";
    private final String payload = hash("{\"deviceId\":\"" + phone + "\"}");
    private final String tx = "/api/admin/test-face-id";
    private final String session = hash("token");

    @Test public void exactProof() throws Exception {
        byte[] bytes = message(true, "POST", login, hash(""), payload, phone, 1720000000000L);
        assertEquals("alister-admin-v1\n1720000000000\nPOST\n/api/admin/phone-session\n" +
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n" + payload,
            new String(bytes, StandardCharsets.UTF_8));
        assertTrue(message(false, "POST",tx, session,hash("{}"),phone,1).length > 128);
    }
    @Test public void cannotSignAnotherIdentityOrChangeWithLoginKey() {
        assertThrows(SecurityException.class, () -> message(true, "POST",login,hash(""),payload,"other",1));
        assertThrows(SecurityException.class, () -> message(true, "POST",tx,hash(""),payload,phone,1));
        assertThrows(SecurityException.class, () -> message(true, "POST",login,session,payload,phone,1));
        assertThrows(SecurityException.class, () -> message(false, "POST",login,session,payload,phone,1));
    }
    @Test public void rejectUnsafePathsAndUnsignedSession() {
        for (String path : new String[]{"https://example.com", "/api/admin/../customer", tx + "\nother", "/api/other"})
            assertThrows(SecurityException.class, () -> message(false,"PATCH",path,session,payload,phone,1));
        assertThrows(SecurityException.class, () -> message(false,"DELETE",tx,hash(""),payload,phone,1));
    }
}
