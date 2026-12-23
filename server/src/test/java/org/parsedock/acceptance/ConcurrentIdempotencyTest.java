package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;
import org.parsedock.integration.AgentCallException;
import org.parsedock.integration.InternalMeta;
import org.parsedock.integration.WorkerSnapshot;

import java.net.http.HttpResponse;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * J-04 并发幂等（2026-12-23 JUnit 验收通过，4/4）。
 *
 * 覆盖步骤 1~7（并发同键、顺序重放、冲突、非法/缺失键、人工重解析），
 * 以及步骤 8：Agent 瞬时失败后自动重试沿用原 request_no，不新建请求号或任务。
 */
class ConcurrentIdempotencyTest extends ApiTestSupport {

    @Test
    void concurrentSameKeyCreatesExactlyOneTaskAndRun() throws Exception {
        TestUser user = registerAndLogin("j04_conc");
        String fileId = uploadTxt(user.client(), "conc.txt", "concurrent-body");
        String key = unique("j04_req");
        Map<String, Object> body = createTaskBody(fileId, "AUTO");
        Map<String, String> headers = Map.of("Idempotency-Key", key);

        List<ApiClient> clients = new ArrayList<>();
        clients.add(user.client());
        for (int index = 1; index < 8; index++) {
            ApiClient extra = newClient();
            loginSuccess(extra, user.username(), user.password());
            clients.add(extra);
        }

        CountDownLatch ready = new CountDownLatch(clients.size());
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(clients.size());
        List<Future<HttpResponse<String>>> futures = new ArrayList<>();
        try {
            for (ApiClient client : clients) {
                futures.add(pool.submit(() -> {
                    ready.countDown();
                    assertTrue(start.await(10, TimeUnit.SECONDS));
                    return client.postJson("/v1/tasks", body, headers);
                }));
            }
            assertTrue(ready.await(10, TimeUnit.SECONDS));
            start.countDown();

            int accepted = 0;
            int replayed = 0;
            int other = 0;
            Set<String> requestNos = new HashSet<>();
            Set<String> taskIds = new HashSet<>();
            for (Future<HttpResponse<String>> future : futures) {
                HttpResponse<String> response = future.get(15, TimeUnit.SECONDS);
                if (response.statusCode() == 202) {
                    accepted++;
                } else if (response.statusCode() == 200) {
                    replayed++;
                } else {
                    other++;
                }
                JsonNode json = json(response);
                requestNos.add(json.path("request_no").asText());
                taskIds.add(json.path("task_id").asText());
            }
            assertEquals(1, accepted, "并发同键只能有 1 个 202");
            assertEquals(7, replayed, "其余并发请求应返回 200 重放");
            assertEquals(0, other, "不应出现其他状态码");
            assertEquals(Set.of(key), requestNos);
            assertEquals(1, taskIds.size());

            String taskId = taskIds.iterator().next();
            Long jobCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM parse_job WHERE request_no = ?",
                Long.class,
                key
            );
            assertEquals(1L, jobCount);
            Long taskCount = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM parse_task WHERE task_id = ?",
                Long.class,
                Long.parseLong(taskId)
            );
            assertEquals(1L, taskCount);
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void replayConflictAndInvalidKeys() {
        TestUser user = registerAndLogin("j04_seq");
        String fileId = uploadTxt(user.client(), "seq.txt", "sequential-body");
        String secondFileId = uploadTxt(user.client(), "seq2.txt", "sequential-body-2");
        String key = unique("j04_seq");

        HttpResponse<String> created = postCreateTask(user.client(), fileId, "AUTO", key);
        assertEquals(202, created.statusCode(), created.body());
        JsonNode createdJson = json(created);
        String requestNo = createdJson.path("request_no").asText();
        assertEquals(key, requestNo);

        HttpResponse<String> replay = postCreateTask(user.client(), fileId, "AUTO", key);
        assertEquals(200, replay.statusCode(), replay.body());
        assertEquals(requestNo, json(replay).path("request_no").asText());

        HttpResponse<String> routeConflict = postCreateTask(user.client(), fileId, "TEXT", key);
        assertEquals(409, routeConflict.statusCode(), routeConflict.body());
        assertEquals("IDEMPOTENCY_CONFLICT", json(routeConflict).path("code").asText());

        HttpResponse<String> fileConflict = postCreateTask(
            user.client(),
            secondFileId,
            "AUTO",
            key
        );
        assertEquals(409, fileConflict.statusCode(), fileConflict.body());
        assertEquals("IDEMPOTENCY_CONFLICT", json(fileConflict).path("code").asText());

        Long countAfterConflicts = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM parse_job WHERE request_no = ?",
            Long.class,
            key
        );
        assertEquals(1L, countAfterConflicts);

        // 非法 Idempotency-Key：65 位、含 /、含空格
        List<String> invalidKeys = List.of(
            "x".repeat(65),
            "bad/key",
            "bad key"
        );
        for (String invalidKey : invalidKeys) {
            HttpResponse<String> response = user.client().postJson(
                "/v1/tasks",
                createTaskBody(fileId, "AUTO"),
                Map.of("Idempotency-Key", invalidKey)
            );
            assertEquals(400, response.statusCode(), "非法键应 400: " + invalidKey);
        }

        // 空 Idempotency-Key（若底层 HTTP 客户端允许发送空值）
        HttpResponse<String> emptyKey = user.client().postJson(
            "/v1/tasks",
            createTaskBody(fileId, "AUTO"),
            Map.of("Idempotency-Key", "")
        );
        assertEquals(400, emptyKey.statusCode(), emptyKey.body());

        // 缺少 Idempotency-Key 请求头
        HttpResponse<String> missingKey = user.client().postJson(
            "/v1/tasks",
            createTaskBody(fileId, "AUTO")
        );
        assertEquals(400, missingKey.statusCode(), missingKey.body());
    }

    @Test
    void manualReparseUsesNewRequestNoAndReplays() {
        TestUser user = registerAndLogin("j04_manual");
        String fileId = uploadTxt(user.client(), "manual.txt", "manual-reparse");
        String firstKey = unique("j04_first");
        HttpResponse<String> created = postCreateTask(
            user.client(),
            fileId,
            "AUTO",
            firstKey
        );
        assertEquals(202, created.statusCode(), created.body());
        JsonNode createdJson = json(created);
        String taskId = createdJson.path("task_id").asText();
        String firstRequestNo = createdJson.path("request_no").asText();

        String reparseKey = unique("j04_reparse");
        HttpResponse<String> reparse = postReparse(
            user.client(),
            taskId,
            "AUTO",
            reparseKey
        );
        assertEquals(202, reparse.statusCode(), reparse.body());
        JsonNode reparseJson = json(reparse);
        assertEquals(reparseKey, reparseJson.path("request_no").asText());
        assertNotEquals(firstRequestNo, reparseJson.path("request_no").asText());

        HttpResponse<String> replay = postReparse(
            user.client(),
            taskId,
            "AUTO",
            reparseKey
        );
        assertEquals(200, replay.statusCode(), replay.body());
        assertEquals(reparseKey, json(replay).path("request_no").asText());

        HttpResponse<String> history = user.client().get(
            "/v1/tasks/" + taskId + "/runs"
        );
        assertEquals(200, history.statusCode(), history.body());
        JsonNode historyJson = json(history);
        assertEquals(2, historyJson.path("total").asInt());
        assertEquals(2, historyJson.path("items").size());
    }

    @Test
    void automaticRetryReusesOriginalRequestNo() {
        TestUser user = registerAndLogin("j04_retry");
        String fileId = uploadTxt(user.client(), "retry.txt", "retry-body");
        String key = unique("j04_retry");
        HttpResponse<String> created = postCreateTask(user.client(), fileId, "AUTO", key);
        assertEquals(202, created.statusCode(), created.body());
        JsonNode createdJson = json(created);
        assertEquals(key, createdJson.path("request_no").asText());
        String taskId = createdJson.path("task_id").asText();

        long jobId = jdbcTemplate.queryForObject(
            "SELECT job_id FROM parse_job WHERE request_no = ?",
            Long.class,
            key
        );

        // 第一次后台执行：Agent 临时不可用（可重试异常），任务应保留原请求号等待重试
        when(agentClient.findWorker(key)).thenReturn(Optional.empty());
        when(agentClient.startRun(any(Path.class), any(InternalMeta.class)))
            .thenThrow(new AgentCallException(
                503,
                "SERVICE_UNAVAILABLE",
                "模拟 Agent 暂时不可用",
                true,
                key
            ));

        workerService.tick();

        Map<String, Object> afterFailure = jdbcTemplate.queryForMap(
            """
            SELECT request_no, status, worker_state, progress, error_code,
                   claim_token, lease_until, finished_at
            FROM parse_job WHERE job_id = ?
            """,
            jobId
        );
        assertEquals(key, afterFailure.get("request_no"));
        assertEquals("RUNNING", afterFailure.get("status"));
        assertEquals("RUNNING", afterFailure.get("worker_state"));
        assertEquals(0, ((Number) afterFailure.get("progress")).intValue());
        assertNull(afterFailure.get("error_code"));
        assertNull(afterFailure.get("finished_at"));
        String firstToken = (String) afterFailure.get("claim_token");
        assertNotNull(firstToken);
        assertNotNull(afterFailure.get("lease_until"));
        verify(agentClient, times(1)).startRun(
            any(Path.class),
            argThat(meta -> key.equals(meta.requestNo()))
        );
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM parse_job WHERE request_no = ?",
            Long.class,
            key
        ));
        HttpResponse<String> historyAfterFailure = user.client().get(
            "/v1/tasks/" + taskId + "/runs"
        );
        assertEquals(200, historyAfterFailure.statusCode(), historyAfterFailure.body());
        assertEquals(1, json(historyAfterFailure).path("total").asInt());

        // 模拟租约到期后后台自动重试：应沿用原 request_no 领取并续跑，不新建请求号/任务
        jdbcTemplate.update(
            """
            UPDATE parse_job
            SET lease_until = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 5 SECOND)
            WHERE job_id = ?
            """,
            jobId
        );
        when(agentClient.findWorker(key)).thenReturn(
            Optional.of(new WorkerSnapshot("RUNNING", 50, List.of(), null))
        );

        workerService.tick();

        Map<String, Object> afterRetry = jdbcTemplate.queryForMap(
            """
            SELECT request_no, status, worker_state, progress, error_code,
                   claim_token, lease_until, finished_at
            FROM parse_job WHERE job_id = ?
            """,
            jobId
        );
        assertEquals(key, afterRetry.get("request_no"));
        assertEquals("RUNNING", afterRetry.get("status"));
        assertEquals("RUNNING", afterRetry.get("worker_state"));
        assertEquals(50, ((Number) afterRetry.get("progress")).intValue());
        assertNull(afterRetry.get("error_code"));
        assertNull(afterRetry.get("finished_at"));
        String secondToken = (String) afterRetry.get("claim_token");
        assertNotNull(secondToken);
        assertNotEquals(firstToken, secondToken, "自动重试应生成新的 claim_token");
        assertNotNull(afterRetry.get("lease_until"));

        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM parse_job WHERE request_no = ?",
            Long.class,
            key
        ));
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM parse_job WHERE task_id = ?",
            Long.class,
            Long.parseLong(taskId)
        ));
        verify(agentClient, times(2)).findWorker(key);
        verify(agentClient, times(1)).startRun(
            any(Path.class),
            argThat(meta -> key.equals(meta.requestNo()))
        );

        HttpResponse<String> run = user.client().get("/v1/runs/" + key);
        assertEquals(200, run.statusCode(), run.body());
        JsonNode runJson = json(run);
        assertEquals(key, runJson.path("request_no").asText());
        assertEquals("RUNNING", runJson.path("status").asText());
        assertEquals(50, runJson.path("progress").asInt());
    }
}