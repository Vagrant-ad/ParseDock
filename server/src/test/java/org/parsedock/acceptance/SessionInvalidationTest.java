package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

import java.net.http.HttpResponse;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;

/**
 * J-02 会话失效（2026-12-23 首轮 JUnit 验收通过，5/5）。
 */
class SessionInvalidationTest extends ApiTestSupport {

    @Test
    void logoutInvalidatesOldSessionCookie() {
        TestUser user = registerAndLogin("j02_logout");
        String oldSessionId = user.client().sessionId();
        assertNotNull(oldSessionId);

        HttpResponse<String> logout = user.client().postJson("/v1/logout", Map.of());
        assertEquals(204, logout.statusCode(), logout.body());

        HttpResponse<String> meWithOldCookie = newClient().getWithCookie(
            "/v1/me",
            "JSESSIONID=" + oldSessionId
        );
        assertEquals(401, meWithOldCookie.statusCode(), meWithOldCookie.body());
    }

    @Test
    void reloginRotatesSessionIdAndInvalidatesOldId() {
        TestUser user = registerAndLogin("j02_relogin");
        String firstSessionId = user.client().sessionId();
        assertNotNull(firstSessionId);

        // 带着已有会话再次登录：服务端 changeSessionId() 防会话固定
        loginSuccess(user.client(), user.username(), user.password());
        String secondSessionId = user.client().sessionId();
        assertNotNull(secondSessionId);
        assertNotEquals(firstSessionId, secondSessionId, "重新登录后会话 ID 必须变化");

        HttpResponse<String> oldIdResponse = newClient().getWithCookie(
            "/v1/me",
            "JSESSIONID=" + firstSessionId
        );
        assertEquals(401, oldIdResponse.statusCode(), oldIdResponse.body());

        HttpResponse<String> newIdResponse = newClient().getWithCookie(
            "/v1/me",
            "JSESSIONID=" + secondSessionId
        );
        assertEquals(200, newIdResponse.statusCode(), newIdResponse.body());
    }

    @Test
    void csrfTokenMustBeRefreshedAfterLoginAndOnUnsafeRequests() {
        ApiClient client = newClient();
        String username = unique("j02_csrf");
        TestUser user = register(client, username, PASSWORD);
        String staleToken = client.csrfToken();

        // 登录会清空旧 CSRF token
        HttpResponse<String> login = client.postJson(
            "/v1/login",
            Map.of("username", username, "password", PASSWORD)
        );
        assertEquals(200, login.statusCode(), login.body());

        HttpResponse<String> staleLogout = client.postJson(
            "/v1/logout",
            Map.of(),
            Map.of(),
            staleToken
        );
        assertEquals(403, staleLogout.statusCode(), staleLogout.body());
        JsonNode staleBody = json(staleLogout);
        assertEquals("CSRF_INVALID", staleBody.path("code").asText());

        // 缺少 X-CSRF-TOKEN 的写请求被拒
        HttpResponse<String> missingToken = client.postJson(
            "/v1/logout",
            Map.of(),
            Map.of(),
            null
        );
        assertEquals(403, missingToken.statusCode(), missingToken.body());
        assertEquals("CSRF_INVALID", json(missingToken).path("code").asText());

        // 刷新 token 后同一写请求成功
        client.refreshCsrf();
        HttpResponse<String> logout = client.postJson("/v1/logout", Map.of());
        assertEquals(204, logout.statusCode(), logout.body());
    }

    @Test
    void forgedSessionIdIsRejected() {
        HttpResponse<String> response = newClient().getWithCookie(
            "/v1/me",
            "JSESSIONID=00000000000000000000000000000000"
        );
        assertEquals(401, response.statusCode(), response.body());
        assertEquals("UNAUTHORIZED", json(response).path("code").asText());
    }

    @Test
    void disablingUserRevokesExistingSession() {
        TestUser user = registerAndLogin("j02_disable");
        String sessionId = user.client().sessionId();
        assertNotNull(sessionId);

        TestUser admin = loginAdmin("j02_admin");
        HttpResponse<String> patch = admin.client().patchJson(
            "/v1/users/" + user.userId(),
            Map.of("enabled", false)
        );
        assertEquals(200, patch.statusCode(), patch.body());

        HttpResponse<String> current = user.client().get("/v1/me");
        assertEquals(401, current.statusCode(), current.body());

        HttpResponse<String> rawCookie = newClient().getWithCookie(
            "/v1/me",
            "JSESSIONID=" + sessionId
        );
        assertEquals(401, rawCookie.statusCode(), rawCookie.body());
    }
}