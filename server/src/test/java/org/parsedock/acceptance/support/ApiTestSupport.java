package org.parsedock.acceptance.support;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.parsedock.auth.mapper.AppUserMapper;
import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.integration.AgentClient;
import org.parsedock.integration.AgentStep;
import org.parsedock.integration.BundleDownload;
import org.parsedock.integration.ProbeResult;
import org.parsedock.integration.WorkerSnapshot;
import org.parsedock.publish.CandidatePublishService;
import org.parsedock.worker.WorkerService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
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
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

/**
 * E 验收 JUnit 公共基类。
 *
 * 使用真实 Tomcat 随机端口 + MySQL 测试库（application-test.yml），
 * 把 AgentClient mock 掉，使 JUnit 不依赖 A/D 的 Python 服务。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
public abstract class ApiTestSupport {

    @FunctionalInterface
    protected interface BundleFactory {
        CandidateBundleFixture.Bundle create(
            String requestNo,
            String parserVer,
            String apiVer
        );
    }

    protected static final String PASSWORD = "E2ePassw0rd!";

    @LocalServerPort
    protected int port;

    @Value("${parsedock.storage.root}")
    protected String storageRoot;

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

    @Autowired
    protected CandidatePublishService candidatePublishService;

    @MockitoBean
    protected AgentClient agentClient;

    private final List<String> createdUserIds = new ArrayList<>();

    private final List<Long> createdPlanIds = new ArrayList<>();

    @BeforeEach
    void stubDefaultAgent() {
        when(agentClient.isReachable()).thenReturn(true);
        when(agentClient.probe(any(Path.class)))
            .thenReturn(new ProbeResult("TXT", "AUTO"));
    }

    @AfterEach
    void cleanupCreatedUsers() {
        for (Long planId : createdPlanIds) {
            cleanupEvaluationPlan(planId);
        }
        createdPlanIds.clear();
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

    protected StagedJob stageReadyJob(
        TestUser user,
        String prefix,
        String text,
        boolean withImage
    ) {
        return stageReadyJob(user, prefix, text, withImage, false);
    }

    protected StagedJob stageReadyJob(
        TestUser user,
        String prefix,
        String text,
        boolean withImage,
        boolean withWarning
    ) {
        String fileId = uploadTxt(
            user.client(),
            prefix + "_" + UUID.randomUUID().toString().substring(0, 6) + ".txt",
            text
        );
        String idempotencyKey = unique(prefix + "_key");
        HttpResponse<String> created = postCreateTask(
            user.client(),
            fileId,
            "AUTO",
            idempotencyKey
        );
        assertEquals(202, created.statusCode(), created.body());
        JsonNode createdJson = json(created);
        String requestNo = createdJson.path("request_no").asText();
        String taskId = createdJson.path("task_id").asText();

        Map<String, Object> job = jdbcTemplate.queryForMap(
            """
            SELECT job_id, api_ver, parser_ver
            FROM parse_job WHERE request_no = ?
            """,
            requestNo
        );
        long jobId = ((Number) job.get("job_id")).longValue();
        String apiVer = (String) job.get("api_ver");
        String parserVer = (String) job.get("parser_ver");

        StagedJob stagedJob = new StagedJob(
            user,
            fileId,
            taskId,
            requestNo,
            jobId
        );
        CandidateBundleFixture.Bundle bundle = withWarning
            ? CandidateBundleFixture.txtWithImageAndWarning(
                objectMapper,
                requestNo,
                parserVer,
                apiVer,
                text
            )
            : withImage
                ? CandidateBundleFixture.txtWithImage(
                    objectMapper,
                    requestNo,
                    parserVer,
                    apiVer,
                    text
                )
                : CandidateBundleFixture.simpleTxt(
                    objectMapper,
                    requestNo,
                    parserVer,
                    apiVer,
                    text
                );
        return mockAndStageReady(stagedJob, bundle.zipBytes(), bundle.steps());
    }

    /**
     * 受理一个新任务并用自定义候选包驱动到 RUNNING/READY，用于构造非法候选包测试。
     */
    protected StagedJob stageReadyCustomBundle(
        TestUser user,
        String prefix,
        String text,
        BundleFactory bundleFactory
    ) {
        String fileId = uploadTxt(
            user.client(),
            prefix + "_" + UUID.randomUUID().toString().substring(0, 6) + ".txt",
            text
        );
        String idempotencyKey = unique(prefix + "_key");
        HttpResponse<String> created = postCreateTask(
            user.client(),
            fileId,
            "AUTO",
            idempotencyKey
        );
        assertEquals(202, created.statusCode(), created.body());
        JsonNode createdJson = json(created);
        String requestNo = createdJson.path("request_no").asText();
        String taskId = createdJson.path("task_id").asText();

        Map<String, Object> job = jdbcTemplate.queryForMap(
            """
            SELECT job_id, api_ver, parser_ver
            FROM parse_job WHERE request_no = ?
            """,
            requestNo
        );
        long jobId = ((Number) job.get("job_id")).longValue();
        String apiVer = (String) job.get("api_ver");
        String parserVer = (String) job.get("parser_ver");
        CandidateBundleFixture.Bundle bundle = bundleFactory.create(
            requestNo,
            parserVer,
            apiVer
        );
        return mockAndStageReady(
            new StagedJob(user, fileId, taskId, requestNo, jobId),
            bundle.zipBytes(),
            bundle.steps()
        );
    }

    /**
     * 在同一任务上重新受理一次解析（POST /v1/tasks/{task_id}/runs），并驱动到 RUNNING/READY。
     */
    protected StagedJob stageReadyReparseJob(
        TestUser user,
        StagedJob previous,
        String prefix,
        BundleFactory bundleFactory
    ) {
        HttpResponse<String> created = postReparse(
            user.client(),
            previous.taskId(),
            "AUTO",
            unique(prefix + "_key")
        );
        assertEquals(202, created.statusCode(), created.body());
        String requestNo = json(created).path("request_no").asText();
        Map<String, Object> job = jdbcTemplate.queryForMap(
            """
            SELECT job_id, api_ver, parser_ver
            FROM parse_job WHERE request_no = ?
            """,
            requestNo
        );
        long jobId = ((Number) job.get("job_id")).longValue();
        String apiVer = (String) job.get("api_ver");
        String parserVer = (String) job.get("parser_ver");
        CandidateBundleFixture.Bundle bundle = bundleFactory.create(
            requestNo,
            parserVer,
            apiVer
        );
        return mockAndStageReady(
            new StagedJob(
                user,
                previous.fileId(),
                previous.taskId(),
                requestNo,
                jobId
            ),
            bundle.zipBytes(),
            bundle.steps()
        );
    }

    private StagedJob mockAndStageReady(
        StagedJob job,
        byte[] zipBytes,
        List<AgentStep> steps
    ) {
        Path zip = null;
        try {
            zip = Files.createTempFile("parsedock-junit-bundle-", ".zip");
            Files.write(zip, zipBytes);
        } catch (IOException ex) {
            throw new AssertionError("无法写临时候选包", ex);
        }
        when(agentClient.findWorker(job.requestNo())).thenReturn(
            Optional.of(new WorkerSnapshot("READY", 100, steps, null))
        );
        when(agentClient.downloadBundle(eq(job.requestNo()), anyLong()))
            .thenReturn(new BundleDownload(zip, zipBytes.length));

        workerService.tick();

        Map<String, Object> state = jdbcTemplate.queryForMap(
            """
            SELECT status, worker_state, candidate_bundle_key
            FROM parse_job WHERE job_id = ?
            """,
            job.jobId()
        );
        assertEquals("RUNNING", state.get("status"), "worker tick 后任务应为 RUNNING");
        assertEquals("READY", state.get("worker_state"), "候选包应已落库为 READY");
        assertTrue(state.get("candidate_bundle_key") != null);
        return job;
    }

    protected StagedJob publishTxtRun(
        TestUser user,
        String prefix,
        String text,
        boolean withImage
    ) {
        return publishStagedJob(stageReadyJob(user, prefix, text, withImage));
    }

    protected StagedJob publishWarnedImageRun(
        TestUser user,
        String prefix,
        String text
    ) {
        return publishStagedJob(stageReadyJob(user, prefix, text, true, true));
    }

    private StagedJob publishStagedJob(StagedJob job) {
        candidatePublishService.tick();

        Map<String, Object> row = jdbcTemplate.queryForMap(
            """
            SELECT status, worker_state, error_code
            FROM parse_job WHERE job_id = ?
            """,
            job.jobId()
        );
        String status = (String) row.get("status");
        assertTrue(
            "DONE".equals(status) || "WARNED".equals(status),
            "候选包应发布成功，实际 status=" + status
                + " error_code=" + row.get("error_code")
        );
        Long revisions = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM result_rev WHERE job_id = ?",
            Long.class,
            job.jobId()
        );
        assertEquals(1L, revisions, "首次发布应生成 1 个 result_rev");
        return job;
    }

    protected void trackPlan(long planId) {
        createdPlanIds.add(planId);
    }

    private void tryDeleteObject(String objectKey) {
        if (objectKey == null || objectKey.isBlank()) {
            return;
        }
        try {
            objectStorage.delete(objectKey);
        } catch (Exception ignored) {
            // 清理失败不影响测试结论
        }
    }

    private void cleanupEvaluationPlan(Long planId) {
        try {
            List<Long> runIds = jdbcTemplate.queryForList(
                "SELECT run_id FROM eval_run WHERE plan_id = ?",
                Long.class,
                planId
            );
            for (Long runId : runIds) {
                jdbcTemplate.update("DELETE FROM eval_metric WHERE run_id = ?", runId);
                jdbcTemplate.update("DELETE FROM eval_case WHERE run_id = ?", runId);
            }
            jdbcTemplate.update(
                "UPDATE eval_run SET baseline_id = NULL WHERE plan_id = ?",
                planId
            );
            jdbcTemplate.update("DELETE FROM eval_run WHERE plan_id = ?", planId);
            jdbcTemplate.update("DELETE FROM eval_plan WHERE plan_id = ?", planId);
        } catch (Exception ignored) {
            // 清理失败不影响主断言
        }
    }

    private void cleanupUserData(String userId) {
        try {
            List<Long> evalRunIds = jdbcTemplate.queryForList(
                "SELECT run_id FROM eval_run WHERE operator_id = ?",
                Long.class,
                userId
            );
            for (Long runId : evalRunIds) {
                jdbcTemplate.update("DELETE FROM eval_metric WHERE run_id = ?", runId);
                jdbcTemplate.update("DELETE FROM eval_case WHERE run_id = ?", runId);
                jdbcTemplate.update(
                    "UPDATE eval_run SET baseline_id = NULL WHERE baseline_id = ?",
                    runId
                );
                jdbcTemplate.update("DELETE FROM eval_run WHERE run_id = ?", runId);
            }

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
                        "DELETE FROM eval_case WHERE job_id = ?",
                        jobId
                    );
                    jdbcTemplate.update(
                        "DELETE FROM quality_issue WHERE job_id = ?",
                        jobId
                    );
                    List<String> assetKeys = jdbcTemplate.queryForList(
                        """
                        SELECT object_key FROM asset
                        WHERE job_id = ?
                        """,
                        String.class,
                        jobId
                    );
                    for (String key : assetKeys) {
                        tryDeleteObject(key);
                    }
                    jdbcTemplate.update("DELETE FROM asset WHERE job_id = ?", jobId);
                    jdbcTemplate.update(
                        "DELETE FROM source_anchor WHERE job_id = ?",
                        jobId
                    );
                    for (int depth = 0; depth < 5; depth++) {
                        int removed = jdbcTemplate.update(
                            """
                            DELETE FROM content_block
                            WHERE job_id = ? AND parent_no IS NOT NULL
                            """,
                            jobId
                        );
                        if (removed == 0) {
                            break;
                        }
                    }
                    jdbcTemplate.update(
                        "DELETE FROM content_block WHERE job_id = ?",
                        jobId
                    );
                    List<String> snapshotKeys = jdbcTemplate.queryForList(
                        """
                        SELECT snapshot_key FROM process_step
                        WHERE job_id = ? AND snapshot_key IS NOT NULL
                        """,
                        String.class,
                        jobId
                    );
                    for (String key : snapshotKeys) {
                        tryDeleteObject(key);
                    }
                    jdbcTemplate.update(
                        "DELETE FROM process_step WHERE job_id = ?",
                        jobId
                    );
                    jdbcTemplate.update(
                        "UPDATE result_rev SET restored_from = NULL WHERE job_id = ?",
                        jobId
                    );
                    jdbcTemplate.update(
                        "DELETE FROM result_rev WHERE job_id = ?",
                        jobId
                    );
                    String candidateKey = jdbcTemplate.queryForObject(
                        """
                        SELECT candidate_bundle_key FROM parse_job
                        WHERE job_id = ?
                        """,
                        String.class,
                        jobId
                    );
                    tryDeleteObject(candidateKey);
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

    public record StagedJob(
        TestUser user,
        String fileId,
        String taskId,
        String requestNo,
        long jobId
    ) {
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
         * 下载二进制响应（导出 ZIP、资产字节），避免 String 解码破坏字节。
         */
        public HttpResponse<byte[]> getBytes(String path) {
            try {
                HttpRequest request = HttpRequest.newBuilder(URI.create(baseUrl + path))
                    .timeout(Duration.ofSeconds(20))
                    .header("Accept", "application/json")
                    .GET()
                    .build();
                return httpClient.send(
                    request,
                    HttpResponse.BodyHandlers.ofByteArray()
                );
            } catch (IOException | InterruptedException ex) {
                if (ex instanceof InterruptedException) {
                    Thread.currentThread().interrupt();
                }
                throw new RuntimeException(ex);
            }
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