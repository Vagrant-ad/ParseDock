package org.parsedock.acceptance.support;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.parsedock.auth.mapper.AppUserMapper;
import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.integration.AgentClient;
import org.parsedock.integration.ProbeResult;
import org.parsedock.worker.WorkerService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.HttpCookie;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/**
 * E · 验收 JUnit 草稿（半成品，尚未连接测试库实际运行）。
 *
 * 使用真实 Tomcat 随机端口 + MySQL 测试库（application-test.yml），
 * 把 AgentClient mock 掉，使 JUnit 不依赖 A/D 的 Python 服务。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
public abstract class ApiTestSupport {

    protected static final String PASSWORD = "E2ePassw0rd!";

    @LocalServerPort
    protected int port;

    @Autowired
    protected ObjectMapper objectMapper;

    @Autowired
    protected JdbcTemplate jdbcTemplate;

    @Autowired
    protected PasswordEncoder passwordEncoder;

    @Autowired
    protected AppUserMapper appUserMapper;

    @Autowired
    protected ObjectStorage objectStorage;

    @Autowired
    protected WorkerService workerService;

    @MockitoBean
    protected AgentClient agentClient;

    private final List<String> createdUserIds = new ArrayList<>();

    @BeforeEach
    void stubDefaultAgent() {
        when(agentClient.isReachable()).thenReturn(true);
        when(agentClient.probe(any(Path.class)))
            .thenReturn(new ProbeResult("TXT", "AUTO"));
    }

    @AfterEach
    void cleanupCreatedUsers() {
        for (String userId : createdUserIds) {
            cleanupUserData(userId);
        }
        createdUserIds.clear();
    }

    protected String baseUrl() {
        return "http://127.0.0.1:" + port;
    }

    protected ApiClient newClient() {
        return new ApiClient(baseUrl(), objectMapper);
    }

    protected String unique(String prefix) {
        return prefix + "_"
            + UUID.randomUUID().toString().replace("-", "").substring(0, 10);
    }

    protected void trackUser(String userId) {
        if (userId != null && !userId.isBlank()) {
            createdUserIds.add(userId);
        }
    }

    protected JsonNode json(HttpResponse<String> response) {
        try {
            return objectMapper.readTree(
                response.body() == null ? "" : response.body()
            );
        } catch (Exception ex) {
            throw new AssertionError(
                "响应不是合法 JSON: " + response.body(),
                ex
            );
        }
    }

    protected TestUser register(
        ApiClient client,
        String username,
        String password
    ) {
        client.refreshCsrf();
        HttpResponse<String> response = client.postJson(
            "/v1/register",
            Map.of("username", username, "password", password)
        );
        if (response.statusCode() != 201) {
            throw new AssertionError(
                "注册失败: " + response.statusCode() + " " + response.body()
            );
        }
        String userId = json(response).path("user_id").asText();
        trackUser(userId);
        return new TestUser(client, userId, username, password);
    }

    /**
     * 登录成功后会刷新 CSRF token（B 的 AccountService 会在登录后清空旧 token）。
     */
    protected JsonNode loginSuccess(
        ApiClient client,
        String username,
        String password
    ) {
        client.refreshCsrf();
        HttpResponse<String> response = client.postJson(
            "/v1/login",
            Map.of("username", username, "password", password)
        );
        if (response.statusCode() != 200) {
            throw new AssertionError(
                "登录失败: " + response.statusCode() + " " + response.body()
            );
        }
        client.refreshCsrf();
        return json(response);
    }

    protected TestUser registerAndLogin(String prefix) {
        ApiClient client = newClient();
        String username = unique(prefix);
        TestUser user = register(client, username, PASSWORD);
        loginSuccess(client, username, PASSWORD);
        return user;
    }

    /**
     * 直接落库创建一个 ADMIN（B 未提供创建管理员的 HTTP 接口，测试用独立测试库）。
     */
    protected AdminAccount createAdmin(String prefix, String password) {
        String username = unique(prefix);
        String userId = appUserMapper.nextUserId();
        jdbcTemplate.update(
            """
            INSERT INTO app_user (user_id, username, password_hash, role, enabled)
            VALUES (?, ?, ?, 'ADMIN', 1)
            """,
            userId,
            username,
            passwordEncoder.encode(password)
        );
        trackUser(userId);
        return new AdminAccount(userId, username, password);
    }

    protected TestUser loginAdmin(String prefix) {
        AdminAccount admin = createAdmin(prefix, PASSWORD);
        ApiClient client = newClient();
        loginSuccess(client, admin.username(), admin.password());
        return new TestUser(
            client,
            admin.userId(),
            admin.username(),
            admin.password()
        );
    }

    protected HttpResponse<String> uploadFile(
        ApiClient client,
        String fileName,
        byte[] content
    ) {
        return client.postMultipart("/v1/files", fileName, content);
    }

    protected String uploadTxt(
        ApiClient client,
        String fileName,
        String content
    ) {
        HttpResponse<String> response = uploadFile(
            client,
            fileName,
            content.getBytes(StandardCharsets.UTF_8)
        );
        assertEquals(201, response.statusCode(), response.body());
        return json(response).path("file_id").asText();
    }

    protected Map<String, Object> createTaskBody(
        String fileId,
        String route
    ) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("file_id", fileId);
        body.put("schema_ver", "1.0");
        body.put("config", Map.of("route", route));
        return body;
    }

    protected Map<String, Object> reparseBody(String route) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("schema_ver", "1.0");
        body.put("config", Map.of("route", route));
        return body;
    }

    protected HttpResponse<String> postCreateTask(
        ApiClient client,
        String fileId,
        String route,
        String idempotencyKey
    ) {
        return client.postJson(
            "/v1/tasks",
            createTaskBody(fileId, route),
            Map.of("Idempotency-Key", idempotencyKey)
        );
    }

    protected HttpResponse<String> postReparse(
        ApiClient client,
        String taskId,
        String route,
        String idempotencyKey
    ) {
        return client.postJson(
            "/v1/tasks/" + taskId + "/runs",
            reparseBody(route),
            Map.of("Idempotency-Key", idempotencyKey)
        );
    }

    private void tryDeleteObject(String objectKey) {
        try {
            objectStorage.delete(objectKey);
        } catch (Exception ignored) {
            // 清理失败不影响测试结论
        }
    }

    private void cleanupUserData(String userId) {
        try {
            List<Long> fileIds = jdbcTemplate.queryForList(
                "SELECT file_id FROM source_file WHERE owner_id = ?",
                Long.class,
                userId
            );
            for (Long fileId : fileIds) {
                List<Long> jobIds = jdbcTemplate.queryForList(
                    "SELECT job_id FROM parse_job WHERE file_id = ?",
                    Long.class,
                    fileId
                );
                for (Long jobId : jobIds) {
                    jdbcTemplate.update(
                        "DELETE FROM process_step WHERE job_id = ?",
                        jobId
                    );
                }
                List<String> candidateKeys = jdbcTemplate.queryForList(
                    """
                    SELECT candidate_bundle_key
                    FROM parse_job
                    WHERE file_id = ? AND candidate_bundle_key IS NOT NULL
                    """,
                    String.class,
                    fileId
                );
                for (String key : candidateKeys) {
                    tryDeleteObject(key);
                }
                jdbcTemplate.update(
                    "DELETE FROM parse_job WHERE file_id = ?",
                    fileId
                );
                jdbcTemplate.update(
                    "DELETE FROM parse_task WHERE file_id = ?",
                    fileId
                );
                List<String> objectKeys = jdbcTemplate.queryForList(
                    "SELECT object_key FROM source_file WHERE file_id = ?",
                    String.class,
                    fileId
                );
                for (String key : objectKeys) {
                    tryDeleteObject(key);
                }
            }
            jdbcTemplate.update(
                "DELETE FROM source_file WHERE owner_id = ?",
                userId
            );
            jdbcTemplate.update(
                "DELETE FROM app_user WHERE user_id = ?",
                userId
            );
        } catch (Exception ignored) {
            // 测试库清理失败不覆盖主断言异常
        }
    }

    public record TestUser(
        ApiClient client,
        String userId,
        String username,
        String password
    ) {
    }

    public record AdminAccount(
        String userId,
        String username,
        String password
    ) {
    }

    /**
     * 简易 HTTP 客户端：带 CookieManager（真实 JSESSIONID）与 CSRF token。
     */
    public static final class ApiClient {

        private final String baseUrl;
        private final ObjectMapper objectMapper;
        private final CookieManager cookieManager;
        private final HttpClient httpClient;
        private String csrfToken;

        public ApiClient(String baseUrl, ObjectMapper objectMapper) {
            this.baseUrl = baseUrl;
            this.objectMapper = objectMapper;
            this.cookieManager = new CookieManager(null, CookiePolicy.ACCEPT_ALL);
            this.httpClient = HttpClient.newBuilder()
                .cookieHandler(cookieManager)
                .connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER)
                .build();
        }

        public String csrfToken() {
            return csrfToken;
        }

        public String sessionId() {
            String found = null;
            for (HttpCookie cookie : cookieManager.getCookieStore().getCookies()) {
                if ("JSESSIONID".equals(cookie.getName())
                    && cookie.getValue() != null
                    && !cookie.getValue().isBlank()) {
                    found = cookie.getValue();
                }
            }
            return found;
        }

        public void refreshCsrf() {
            HttpResponse<String> response = get("/v1/csrf");
            if (response.statusCode() != 200) {
                throw new IllegalStateException(
                    "GET /v1/csrf 失败: " + response.statusCode() + " " + response.body()
                );
            }
            try {
                csrfToken = objectMapper.readTree(response.body()).path("token").asText();
            } catch (Exception ex) {
                throw new IllegalStateException("解析 CSRF 响应失败", ex);
            }
        }

        public HttpResponse<String> get(String path) {
            return send("GET", path, HttpRequest.BodyPublishers.noBody(), null, Map.of(), null);
        }

        /**
         * 不带 CookieManager，只带传入的 Cookie（验证旧会话/伪造会话用）。
         */
        public HttpResponse<String> getWithCookie(String path, String cookieHeader) {
            try {
                HttpClient raw = HttpClient.newBuilder()
                    .connectTimeout(Duration.ofSeconds(5))
                    .followRedirects(HttpClient.Redirect.NEVER)
                    .build();
                HttpRequest request = HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .timeout(Duration.ofSeconds(15))
                    .header("Accept", "application/json")
                    .header("Cookie", cookieHeader)
                    .GET()
                    .build();
                return raw.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            } catch (IOException | InterruptedException ex) {
                if (ex instanceof InterruptedException) {
                    Thread.currentThread().interrupt();
                }
                throw new RuntimeException(ex);
            }
        }

        public HttpResponse<String> postJson(String path, Object body) {
            return postJson(path, body, Map.of(), csrfToken);
        }

        public HttpResponse<String> postJson(
            String path,
            Object body,
            Map<String, String> headers
        ) {
            return postJson(path, body, headers, csrfToken);
        }

        public HttpResponse<String> postJson(
            String path,
            Object body,
            Map<String, String> headers,
            String token
        ) {
            String json = toJson(body);
            return send(
                "POST",
                path,
                HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8),
                token,
                headers,
                "application/json"
            );
        }

        public HttpResponse<String> patchJson(String path, Object body) {
            String json = toJson(body);
            return send(
                "PATCH",
                path,
                HttpRequest.BodyPublishers.ofString(json, StandardCharsets.UTF_8),
                csrfToken,
                Map.of(),
                "application/json"
            );
        }

        public HttpResponse<String> postMultipart(
            String path,
            String fileName,
            byte[] content
        ) {
            String boundary = "----ParseDockTest" + UUID.randomUUID().toString().replace("-", "");
            try {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                String header = "--" + boundary + "\r\n"
                    + "Content-Disposition: form-data; name=\"file\"; filename=\""
                    + fileName + "\"\r\n"
                    + "Content-Type: application/octet-stream\r\n\r\n";
                out.write(header.getBytes(StandardCharsets.UTF_8));
                out.write(content);
                out.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));

                return send(
                    "POST",
                    path,
                    HttpRequest.BodyPublishers.ofByteArray(out.toByteArray()),
                    csrfToken,
                    Map.of(),
                    "multipart/form-data; boundary=" + boundary
                );
            } catch (IOException ex) {
                throw new RuntimeException(ex);
            }
        }

        private String toJson(Object body) {
            try {
                return objectMapper.writeValueAsString(body);
            } catch (Exception ex) {
                throw new IllegalArgumentException("无法序列化请求体", ex);
            }
        }

        private HttpResponse<String> send(
            String method,
            String path,
            HttpRequest.BodyPublisher publisher,
            String token,
            Map<String, String> headers,
            String contentType
        ) {
            try {
                HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .timeout(Duration.ofSeconds(20))
                    .header("Accept", "application/json");
                if (token != null) {
                    builder.header("X-CSRF-TOKEN", token);
                }
                if (contentType != null) {
                    builder.header("Content-Type", contentType);
                }
                if (headers != null) {
                    headers.forEach(builder::header);
                }
                builder.method(method, publisher);
                return httpClient.send(
                    builder.build(),
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8)
                );
            } catch (IOException | InterruptedException ex) {
                if (ex instanceof InterruptedException) {
                    Thread.currentThread().interrupt();
                }
                throw new RuntimeException(ex);
            }
        }
    }
}