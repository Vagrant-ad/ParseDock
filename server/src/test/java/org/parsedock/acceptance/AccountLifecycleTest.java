package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

import java.net.http.HttpResponse;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * J-01 注册及停用（2026-12-23 首轮 JUnit 验收通过，5/5）。
 */
class AccountLifecycleTest extends ApiTestSupport {

    @Test
    void registerCreatesOnlyNormalUserAndRejectsDuplicate() {
        ApiClient client = newClient();
        String username = unique("j01_reg");

        TestUser user = register(client, username, PASSWORD);
        // 未登录时 /me 应为 401（注册不会自动建立登录会话）
        assertEquals(401, client.get("/v1/me").statusCode());

        // 用注册返回与数据库核验 USER 角色/密码哈希
        String role = jdbcTemplate.queryForObject(
            "SELECT role FROM app_user WHERE user_id = ?",
            String.class,
            user.userId()
        );
        String hash = jdbcTemplate.queryForObject(
            "SELECT password_hash FROM app_user WHERE user_id = ?",
            String.class,
            user.userId()
        );
        assertEquals("USER", role);
        assertNotNull(hash);
        assertNotEquals(PASSWORD, hash);
        assertFalse(hash.contains(PASSWORD));
        assertTrue(hash.startsWith("$2"), "密码必须是 BCrypt 哈希");

        HttpResponse<String> duplicate = client.postJson(
            "/v1/register",
            Map.of("username", username, "password", PASSWORD)
        );
        assertEquals(409, duplicate.statusCode(), duplicate.body());
        assertEquals("USERNAME_EXISTS", json(duplicate).path("code").asText());

        Long count = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM app_user WHERE username = ?",
            Long.class,
            username
        );
        assertEquals(1L, count);
    }

    @Test
    void registerCannotEscalateToAdmin() {
        ApiClient client = newClient();
        String username = unique("j01_role");
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("username", username);
        body.put("password", PASSWORD);
        body.put("role", "ADMIN");

        client.refreshCsrf();
        HttpResponse<String> response = client.postJson("/v1/register", body);
        if (response.statusCode() == 201) {
            JsonNode result = json(response);
            trackUser(result.path("user_id").asText());
            assertEquals("USER", result.path("role").asText());
            assertEquals(
                "USER",
                jdbcTemplate.queryForObject(
                    "SELECT role FROM app_user WHERE username = ?",
                    String.class,
                    username
                )
            );
        } else {
            assertTrue(
                response.statusCode() == 400 || response.statusCode() == 422,
                "夹带 role 字段必须被拒绝或忽略，实际 " + response.statusCode()
            );
            Long count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM app_user WHERE username = ?",
                Long.class,
                username
            );
            assertEquals(0L, count);
        }
    }

    @Test
    void loginRejectsWrongPasswordAndAdminCanDisableUser() {
        TestUser user = registerAndLogin("j01_user");

        ApiClient wrong = newClient();
        wrong.refreshCsrf();
        HttpResponse<String> badLogin = wrong.postJson(
            "/v1/login",
            Map.of("username", user.username(), "password", "wrong-password")
        );
        assertEquals(401, badLogin.statusCode(), badLogin.body());
        assertEquals("INVALID_CREDENTIALS", json(badLogin).path("code").asText());
        assertEquals(401, wrong.get("/v1/me").statusCode());

        TestUser admin = loginAdmin("j01_admin");
        HttpResponse<String> patch = admin.client().patchJson(
            "/v1/users/" + user.userId(),
            Map.of("enabled", false)
        );
        assertEquals(200, patch.statusCode(), patch.body());
        JsonNode account = json(patch);
        assertEquals(user.userId(), account.path("user_id").asText());
        assertFalse(account.path("enabled").asBoolean(true));

        HttpResponse<String> list = admin.client().get("/v1/users?page=1&size=100");
        assertEquals(200, list.statusCode(), list.body());
        JsonNode listBody = json(list);
        assertFalse(listBody.has("password_hash"));
        assertFalse(list.body().contains("\"password_hash\""));
        boolean found = false;
        for (JsonNode item : listBody.path("items")) {
            if (user.userId().equals(item.path("user_id").asText())) {
                found = true;
                assertFalse(item.path("enabled").asBoolean(true));
            }
        }
        assertTrue(found, "管理员列表应包含刚停用的用户");

        // 停用后正确口令也不能登录
        ApiClient disabledLogin = newClient();
        disabledLogin.refreshCsrf();
        HttpResponse<String> afterDisable = disabledLogin.postJson(
            "/v1/login",
            Map.of("username", user.username(), "password", PASSWORD)
        );
        assertTrue(
            afterDisable.statusCode() == 401 || afterDisable.statusCode() == 403,
            "停用用户登录应被拒绝，实际 " + afterDisable.statusCode()
        );

        // 原已登录会话被撤销
        assertEquals(401, user.client().get("/v1/me").statusCode());
    }

    @Test
    void nonAdminCannotCallAdminEndpoints() {
        TestUser user = registerAndLogin("j01_forbid");

        HttpResponse<String> forbidden = user.client().patchJson(
            "/v1/users/" + user.userId(),
            Map.of("enabled", false)
        );
        assertEquals(403, forbidden.statusCode(), forbidden.body());
        assertEquals("FORBIDDEN", json(forbidden).path("code").asText());

        ApiClient anonymous = newClient();
        anonymous.refreshCsrf();
        HttpResponse<String> unauthorized = anonymous.patchJson(
            "/v1/users/" + user.userId(),
            Map.of("enabled", false)
        );
        assertEquals(401, unauthorized.statusCode(), unauthorized.body());
    }

    @Test
    void lastEnabledAdminCannotBeDisabled() {
        TestUser admin = loginAdmin("j01_last");

        Long activeAdmins = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM app_user WHERE role = 'ADMIN' AND enabled = 1",
            Long.class
        );
        assertEquals(1L, activeAdmins, "该用例要求测试库初始只有 1 个启用 ADMIN");

        HttpResponse<String> selfDisable = admin.client().patchJson(
            "/v1/users/" + admin.userId(),
            Map.of("enabled", false)
        );
        assertEquals(409, selfDisable.statusCode(), selfDisable.body());
        assertEquals("LAST_ADMIN", json(selfDisable).path("code").asText());

        Long stillEnabled = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM app_user WHERE user_id = ? AND enabled = 1",
            Long.class,
            admin.userId()
        );
        assertEquals(1L, stillEnabled);

        // 仍能用该管理员登录
        ApiClient relogin = newClient();
        loginSuccess(relogin, admin.username(), admin.password());

        // 增加第二个 ADMIN 后，允许停用其中一个
        createAdmin("j01_last2", PASSWORD);
        HttpResponse<String> allowed = admin.client().patchJson(
            "/v1/users/" + admin.userId(),
            Map.of("enabled", false)
        );
        assertEquals(200, allowed.statusCode(), allowed.body());
        assertFalse(json(allowed).path("enabled").asBoolean(true));

        Long disabledCount = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM app_user WHERE user_id = ? AND enabled = 0",
            Long.class,
            admin.userId()
        );
        assertEquals(1L, disabledCount);
    }

    @Test
    void userCanChangePasswordAndReloginWithNewPassword() {
        TestUser user = registerAndLogin("j01_pwd");
        String nextPassword = "NextPassword#456";

        HttpResponse<String> wrongCurrent = user.client().postJson(
            "/v1/me/password",
            Map.of("current_password", "wrong-old-pass", "new_password", nextPassword)
        );
        assertEquals(400, wrongCurrent.statusCode(), wrongCurrent.body());
        assertEquals("INVALID_CURRENT_PASSWORD", json(wrongCurrent).path("code").asText());

        HttpResponse<String> unchanged = user.client().postJson(
            "/v1/me/password",
            Map.of("current_password", PASSWORD, "new_password", PASSWORD)
        );
        assertEquals(400, unchanged.statusCode(), unchanged.body());
        assertEquals("PASSWORD_UNCHANGED", json(unchanged).path("code").asText());

        HttpResponse<String> changed = user.client().postJson(
            "/v1/me/password",
            Map.of("current_password", PASSWORD, "new_password", nextPassword)
        );
        assertEquals(204, changed.statusCode(), changed.body());

        ApiClient oldAttempt = newClient();
        oldAttempt.refreshCsrf();
        HttpResponse<String> oldLogin = oldAttempt.postJson(
            "/v1/login",
            Map.of("username", user.username(), "password", PASSWORD)
        );
        assertEquals(401, oldLogin.statusCode(), oldLogin.body());

        ApiClient newAttempt = newClient();
        loginSuccess(newAttempt, user.username(), nextPassword);
    }
}