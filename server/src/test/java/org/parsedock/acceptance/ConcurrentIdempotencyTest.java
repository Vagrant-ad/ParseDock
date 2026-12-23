package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * J-04 并发幂等（半成品草稿）。
 *
 * 自动化步骤 1~7 已写；步骤 8（后台重试沿用原 request_no）依赖 WorkerService，
 * 在 J-06 中部分验证，待 B 的发布/重试流程齐全后在 H2 补测。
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
}