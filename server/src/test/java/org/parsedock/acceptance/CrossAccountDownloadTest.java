package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

import java.net.http.HttpResponse;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * J-03 跨账户下载（半成品草稿）。
 *
 * 已验证范围：文件原件/列表、运行查询、任务历史归属。
 * 待 B 实现：revisions / assets / export / location（结果发布与版本接口尚未落地）。
 */
class CrossAccountDownloadTest extends ApiTestSupport {

    @Test
    void userAndAdminCannotDownloadAnotherUsersOriginalFile() {
        TestUser owner = registerAndLogin("j03_owner");
        String secret = "parsedock-secret-" + unique("j03_content");
        String fileId = uploadTxt(owner.client(), "secret.txt", secret);

        TestUser other = registerAndLogin("j03_other");
        HttpResponse<String> stolen = other.client().get(
            "/v1/files/" + fileId + "/original"
        );
        assertTrue(
            stolen.statusCode() == 403 || stolen.statusCode() == 404,
            "跨账户下载必须 403/404，实际 " + stolen.statusCode()
        );
        assertFalse(stolen.body().contains(secret), "越权响应不得泄露文件内容");
        JsonNode error = json(stolen);
        assertTrue(error.has("code"));
        assertTrue(error.has("message"));
        assertTrue(error.has("retryable"));

        HttpResponse<String> otherList = other.client().get("/v1/files");
        assertEquals(200, otherList.statusCode(), otherList.body());
        JsonNode list = json(otherList);
        assertEquals(0, list.path("total").asInt());
        assertFalse(otherList.body().contains(fileId));

        TestUser admin = loginAdmin("j03_admin");
        HttpResponse<String> adminStolen = admin.client().get(
            "/v1/files/" + fileId + "/original"
        );
        assertTrue(
            adminStolen.statusCode() == 403 || adminStolen.statusCode() == 404,
            "ADMIN 也不能直接下载他人原件，实际 " + adminStolen.statusCode()
        );
        assertFalse(adminStolen.body().contains(secret));

        HttpResponse<String> own = owner.client().get(
            "/v1/files/" + fileId + "/original"
        );
        assertEquals(200, own.statusCode(), own.body());
        assertEquals(secret, own.body());
    }

    @Test
    void otherUserCannotReadRunOrTaskHistory() {
        TestUser owner = registerAndLogin("j03_run_owner");
        String fileId = uploadTxt(owner.client(), "sample.txt", "hello-run");
        String idempotencyKey = unique("j03_req");
        HttpResponse<String> created = postCreateTask(
            owner.client(),
            fileId,
            "AUTO",
            idempotencyKey
        );
        assertEquals(202, created.statusCode(), created.body());
        JsonNode run = json(created);
        String requestNo = run.path("request_no").asText();
        String taskId = run.path("task_id").asText();

        TestUser other = registerAndLogin("j03_run_other");

        HttpResponse<String> otherRun = other.client().get("/v1/runs/" + requestNo);
        assertEquals(404, otherRun.statusCode(), otherRun.body());

        HttpResponse<String> otherHistory = other.client().get(
            "/v1/tasks/" + taskId + "/runs"
        );
        assertEquals(404, otherHistory.statusCode(), otherHistory.body());

        HttpResponse<String> ownRun = owner.client().get("/v1/runs/" + requestNo);
        assertEquals(200, ownRun.statusCode(), ownRun.body());
        assertEquals(requestNo, json(ownRun).path("request_no").asText());
    }

    @Test
    @Disabled("半成品：待 B 实现 /v1/runs/{r}/revisions、assets、export、location 接口后补齐")
    void crossAccountResultAssetExportAndLocationPending() {
        // 计划断言（对应 junit-test-cases.md J-03 步骤 5、6）：
        // 1. B 调 GET /v1/runs/{r}、/revisions/{v}、/assets/{b}、/export?part=zip -> 403/404 且不返回字节
        // 2. ADMIN 调 GET /v1/runs/{r}/location -> 200 且仅含脱敏规则码，不含正文
    }
}