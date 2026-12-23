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
 * J-08 版本隔离与旧版本可定位。
 *
 * 当前后端通过恢复生成 rev 2；验证 result_rev / content_block / source_anchor /
 * asset / quality_issue 均按 (job_id, rev_no) 隔离，旧版本仍可按版本号读取、
 * 定位和下载资产，不存在版本返回标准 404，跨账户不泄露。
 */
class CrossVersionReferenceTest extends ApiTestSupport {

    @Test
    void oldVersionBlockAndAnchorRemainAddressable() {
        TestUser owner = registerAndLogin("j08_owner");
        String originalText = "v1原文-" + unique("j08_text");
        StagedJob job = publishWarnedImageRun(owner, "j08", originalText);
        String base = "/v1/runs/" + job.requestNo();

        HttpResponse<String> restore = owner.client().postJson(
            base + "/restore",
            Map.of("expected_rev", 1, "source_rev", 1)
        );
        assertEquals(201, restore.statusCode(), restore.body());

        assertEquals(2L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM result_rev WHERE job_id = ?",
            Long.class,
            job.jobId()
        ));
        assertEquals(1, jdbcTemplate.queryForObject(
            """
            SELECT restored_from FROM result_rev
            WHERE job_id = ? AND rev_no = 2
            """,
            Integer.class,
            job.jobId()
        ));
        for (String table : new String[] {
            "content_block", "source_anchor", "asset", "quality_issue"
        }) {
            Long rev1Count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM " + table + " WHERE job_id = ? AND rev_no = 1",
                Long.class,
                job.jobId()
            );
            Long rev2Count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM " + table + " WHERE job_id = ? AND rev_no = 2",
                Long.class,
                job.jobId()
            );
            assertEquals(rev1Count, rev2Count,
                table + " 在 rev 1 / rev 2 应各自独立成行");
        }
        assertEquals(3L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM content_block WHERE job_id = ? AND rev_no = 1",
            Long.class,
            job.jobId()
        ));
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM quality_issue WHERE job_id = ? AND rev_no = 1",
            Long.class,
            job.jobId()
        ));
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM quality_issue WHERE job_id = ? AND rev_no = 2",
            Long.class,
            job.jobId()
        ));

        // 人为改 rev 2 的正文，验证读取 rev 1 不会串到 rev 2（反向也成立）
        String rev2Text = "v2独立副本-" + unique("j08_rev2");
        jdbcTemplate.update(
            """
            UPDATE content_block SET body_text = ?
            WHERE job_id = ? AND rev_no = 2 AND block_no = 2
            """,
            rev2Text,
            job.jobId()
        );

        HttpResponse<String> revisions = owner.client().get(base + "/revisions");
        assertEquals(200, revisions.statusCode(), revisions.body());
        JsonNode page = json(revisions);
        assertEquals(2, page.path("total").asInt(), revisions.body());
        assertEquals(2, page.path("items").get(0).path("rev_no").asInt());
        assertEquals(1, page.path("items").get(1).path("rev_no").asInt());

        HttpResponse<String> rev1 = owner.client().get(base + "/revisions/1");
        assertEquals(200, rev1.statusCode(), rev1.body());
        JsonNode rev1Doc = json(rev1);
        assertEquals(originalText, rev1Doc.path("blocks").get(1).path("text").asText());
        assertEquals("assets/img1.png", rev1Doc.path("assets").get(0).path("path").asText());
        assertEquals("/document/p[1]",
            rev1Doc.path("blocks").get(1).path("anchors").get(0).path("node_path").asText());
        assertEquals(1, rev1Doc.path("quality").path("issues").get(0).path("issue_no").asInt());

        HttpResponse<String> rev2 = owner.client().get(base + "/revisions/2");
        assertEquals(200, rev2.statusCode(), rev2.body());
        JsonNode rev2Doc = json(rev2);
        assertEquals(rev2Text, rev2Doc.path("blocks").get(1).path("text").asText());
        assertEquals("assets/img1.png", rev2Doc.path("assets").get(0).path("path").asText());
        assertEquals("/document/p[1]",
            rev2Doc.path("blocks").get(1).path("anchors").get(0).path("node_path").asText());
        assertEquals(1, rev2Doc.path("quality").path("issues").get(0).path("issue_no").asInt());

        // 同一任务的两个版本都能按版本号读取资产与位置
        assertEquals(200, owner.client().get(base + "/revisions/1/assets/3").statusCode());
        assertEquals(200, owner.client().get(base + "/revisions/2/assets/3").statusCode());
        HttpResponse<String> loc1 = owner.client().get(base + "/location?rev_no=1");
        assertEquals(200, loc1.statusCode(), loc1.body());
        assertEquals(1, json(loc1).path("rev_no").asInt());
        HttpResponse<String> loc2 = owner.client().get(base + "/location?rev_no=2");
        assertEquals(200, loc2.statusCode(), loc2.body());
        assertEquals(2, json(loc2).path("rev_no").asInt());

        HttpResponse<String> missing = owner.client().get(base + "/revisions/99");
        assertEquals(404, missing.statusCode(), missing.body());
        assertEquals("REVISION_NOT_FOUND", json(missing).path("code").asText());

        TestUser other = registerAndLogin("j08_other");
        HttpResponse<String> otherRev2 = other.client().get(base + "/revisions/2");
        assertEquals(404, otherRev2.statusCode(), otherRev2.body());
        assertFalse(otherRev2.body().contains(originalText));
        assertTrue(rev1Doc.path("rev_no").asInt() == 1);
    }
}