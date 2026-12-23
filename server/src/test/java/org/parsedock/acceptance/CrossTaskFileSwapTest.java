package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;
import org.springframework.dao.DataAccessException;

import java.net.http.HttpResponse;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * J-05 跨任务换件（半成品草稿：代码已写，尚未在测试库编译/运行）。
 *
 * 说明：J-05 步骤 1 依赖 ReparseRequest 对未知字段 file_id 的拒绝（OpenAPI
 * additionalProperties:false）。若当前 B 的 Jackson 配置默认忽略未知字段，
 * 这个断言会失败，需要 B 收紧反序列化配置。
 */
class CrossTaskFileSwapTest extends ApiTestSupport {

    @Test
    void reparseBodyWithFileIdIsRejected() {
        TestUser user = registerAndLogin("j05_swap");
        String fileId1 = uploadTxt(user.client(), "f1.txt", "file-one");
        String fileId2 = uploadTxt(user.client(), "f2.txt", "file-two");

        HttpResponse<String> created = postCreateTask(
            user.client(),
            fileId1,
            "AUTO",
            unique("j05_first")
        );
        assertEquals(202, created.statusCode(), created.body());
        String taskId = json(created).path("task_id").asText();

        Map<String, Object> body = reparseBody("AUTO");
        body.put("file_id", fileId2);
        HttpResponse<String> swapped = user.client().postJson(
            "/v1/tasks/" + taskId + "/runs",
            body,
            Map.of("Idempotency-Key", unique("j05_swap_req"))
        );
        assertTrue(
            swapped.statusCode() == 400 || swapped.statusCode() == 422,
            "换件请求体应被 400/422 拒绝，实际 " + swapped.statusCode()
        );

        Long swappedRows = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM parse_job WHERE task_id = ? AND file_id = ?",
            Long.class,
            Long.parseLong(taskId),
            Long.parseLong(fileId2)
        );
        assertEquals(0L, swappedRows);
    }

    @Test
    void databaseRejectsParseJobWithTaskAndForeignFile() {
        TestUser user = registerAndLogin("j05_db");
        String fileId1 = uploadTxt(user.client(), "db-f1.txt", "db-file-one");
        String fileId2 = uploadTxt(user.client(), "db-f2.txt", "db-file-two");

        HttpResponse<String> created = postCreateTask(
            user.client(),
            fileId1,
            "AUTO",
            unique("j05_db_first")
        );
        assertEquals(202, created.statusCode(), created.body());
        long taskId = Long.parseLong(json(created).path("task_id").asText());

        Long policyId = jdbcTemplate.queryForObject(
            """
            SELECT policy_id FROM run_policy
            ORDER BY effective_at DESC, policy_id DESC LIMIT 1
            """,
            Long.class
        );

        assertThrows(DataAccessException.class, () -> jdbcTemplate.update(
            """
            INSERT INTO parse_job
              (task_id, file_id, request_no, policy_id, parser_ver, api_ver,
               route_code, status, progress, config, input_hash)
            VALUES (?, ?, ?, ?, '1', '1.0', 'AUTO', 'QUEUED', 0, ?, ?)
            """,
            taskId,
            Long.parseLong(fileId2),
            unique("j05_bad_job"),
            policyId,
            "{\"route\":\"AUTO\"}",
            new byte[32]
        ), "parse_job(task_id, file_id) 复合外键应拒绝跨任务换件");

        Long badRows = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM parse_job WHERE task_id = ? AND file_id = ?",
            Long.class,
            taskId,
            Long.parseLong(fileId2)
        );
        assertEquals(0L, badRows);
    }

    @Test
    void taskRunsAlwaysStayBoundToOwnFile() {
        TestUser user = registerAndLogin("j05_flow");
        String fileId1 = uploadTxt(user.client(), "flow-f1.txt", "flow-file-one");
        String fileId2 = uploadTxt(user.client(), "flow-f2.txt", "flow-file-two");

        HttpResponse<String> created = postCreateTask(
            user.client(),
            fileId1,
            "AUTO",
            unique("j05_flow_first")
        );
        assertEquals(202, created.statusCode(), created.body());
        JsonNode createdJson = json(created);
        String taskId = createdJson.path("task_id").asText();

        String reparseKey = unique("j05_flow_reparse");
        HttpResponse<String> reparse = postReparse(
            user.client(),
            taskId,
            "AUTO",
            reparseKey
        );
        assertEquals(202, reparse.statusCode(), reparse.body());
        assertEquals(fileId1, json(reparse).path("file_id").asText());

        HttpResponse<String> history = user.client().get(
            "/v1/tasks/" + taskId + "/runs"
        );
        assertEquals(200, history.statusCode(), history.body());
        JsonNode historyJson = json(history);
        assertTrue(historyJson.path("total").asInt() >= 2);
        for (JsonNode item : historyJson.path("items")) {
            assertEquals(fileId1, item.path("file_id").asText());
            assertNotEquals(fileId2, item.path("file_id").asText());
        }

        HttpResponse<String> filteredByForeignFile = user.client().get(
            "/v1/tasks/" + taskId + "/runs?file_id=" + fileId2
        );
        assertEquals(200, filteredByForeignFile.statusCode());
        assertEquals(0, json(filteredByForeignFile).path("total").asInt());

        // 用 F2 自己建任务 T2：只关联 F2，与 T1 互不串数据
        HttpResponse<String> createdT2 = postCreateTask(
            user.client(),
            fileId2,
            "AUTO",
            unique("j05_flow_second")
        );
        assertEquals(202, createdT2.statusCode(), createdT2.body());
        JsonNode t2Json = json(createdT2);
        String taskId2 = t2Json.path("task_id").asText();
        assertNotEquals(taskId, taskId2);
        assertEquals(fileId2, t2Json.path("file_id").asText());

        HttpResponse<String> historyT2 = user.client().get(
            "/v1/tasks/" + taskId2 + "/runs"
        );
        assertEquals(200, historyT2.statusCode());
        for (JsonNode item : json(historyT2).path("items")) {
            assertEquals(fileId2, item.path("file_id").asText());
        }
    }
}