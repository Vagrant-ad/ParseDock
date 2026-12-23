package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

import java.net.http.HttpResponse;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * J-03 跨账户下载与结果访问隔离。
 *
 * 覆盖原件/列表、运行与任务历史，以及发布后的 revisions / 结果详情 / 资产下载 /
 * 导出 / location 位置定位的跨账户与 ADMIN 权限边界。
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
    void crossAccountCannotReadResultAssetExportOrLocation() {
        TestUser owner = registerAndLogin("j03_result_owner");
        String bodyText = "结果正文-" + unique("j03_body");
        StagedJob job = publishWarnedImageRun(owner, "j03_result", bodyText);
        String base = "/v1/runs/" + job.requestNo();

        TestUser other = registerAndLogin("j03_result_other");
        HttpResponse<String> otherRun = other.client().get(base);
        assertEquals(404, otherRun.statusCode(), otherRun.body());
        assertFalse(otherRun.body().contains(bodyText));

        HttpResponse<String> otherRevisions = other.client().get(base + "/revisions");
        assertEquals(404, otherRevisions.statusCode(), otherRevisions.body());

        HttpResponse<String> otherResult = other.client().get(base + "/revisions/1");
        assertEquals(404, otherResult.statusCode(), otherResult.body());
        assertFalse(otherResult.body().contains(bodyText));

        HttpResponse<String> otherAsset = other.client().get(base + "/revisions/1/assets/3");
        assertEquals(404, otherAsset.statusCode(), otherAsset.body());

        HttpResponse<String> otherExport = other.client().get(base + "/revisions/1/export?part=zip");
        assertEquals(404, otherExport.statusCode(), otherExport.body());
        assertFalse(otherExport.body().contains(bodyText));

        HttpResponse<String> otherLocation = other.client().get(base + "/location");
        assertEquals(404, otherLocation.statusCode(), otherLocation.body());

        // ADMIN 只能看脱敏位置，不能读正文、结果版本详情或下载文件
        TestUser admin = loginAdmin("j03_result_admin");
        HttpResponse<String> adminLocation = admin.client().get(base + "/location?rev_no=1");
        assertEquals(200, adminLocation.statusCode(), adminLocation.body());
        JsonNode location = json(adminLocation);
        assertEquals(job.requestNo(), location.path("request_no").asText());
        assertEquals(1, location.path("rev_no").asInt());
        assertEquals("TXT_ANCHOR_LOW_CONF",
            location.path("locations").get(0).path("rule_code").asText());
        assertEquals("/document/p[1]",
            location.path("locations").get(0).path("anchors").get(0).path("node_path").asText());
        assertFalse(adminLocation.body().contains(bodyText), "location 不得包含正文");
        assertFalse(adminLocation.body().contains("测试标题"), "location 不得包含标题正文");

        HttpResponse<String> adminResult = admin.client().get(base + "/revisions/1");
        assertEquals(404, adminResult.statusCode(), adminResult.body());
        assertFalse(adminResult.body().contains(bodyText));

        HttpResponse<String> adminAsset = admin.client().get(base + "/revisions/1/assets/3");
        assertEquals(404, adminAsset.statusCode(), adminAsset.body());

        // 所有者可正常读取结果、资产、导出与位置
        HttpResponse<String> revisions = owner.client().get(base + "/revisions");
        assertEquals(200, revisions.statusCode(), revisions.body());
        JsonNode revisionPage = json(revisions);
        assertEquals(1, revisionPage.path("total").asInt(), revisions.body());
        assertEquals(1, revisionPage.path("items").get(0).path("rev_no").asInt());
        assertTrue(revisionPage.path("items").get(0).path("page_count").isNull()
            || revisionPage.path("items").get(0).path("page_count").isMissingNode());

        HttpResponse<String> result = owner.client().get(base + "/revisions/1");
        assertEquals(200, result.statusCode(), result.body());
        JsonNode document = json(result);
        assertEquals(bodyText, document.path("blocks").get(1).path("text").asText());
        assertEquals("assets/img1.png", document.path("assets").get(0).path("path").asText());
        assertEquals("WARN",
            document.path("quality").path("issues").get(0).path("severity").asText());

        HttpResponse<String> asset = owner.client().get(base + "/revisions/1/assets/3");
        assertEquals(200, asset.statusCode(), asset.body());
        assertTrue(asset.headers().firstValue("Content-Type").orElse("")
            .startsWith("image/png"));
        assertTrue(asset.headers().firstValue("Content-Disposition").orElse("")
            .contains("img1.png"));

        HttpResponse<String> export = owner.client().get(base + "/revisions/1/export?part=zip");
        assertEquals(200, export.statusCode());
        assertFalse(export.body().isEmpty());

        HttpResponse<String> ownerLocation = owner.client().get(base + "/location?rev_no=1");
        assertEquals(200, ownerLocation.statusCode(), ownerLocation.body());
        assertEquals("TXT_ANCHOR_LOW_CONF",
            json(ownerLocation).path("locations").get(0).path("rule_code").asText());
    }
}