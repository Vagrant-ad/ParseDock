package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;
import org.parsedock.acceptance.support.CandidateBundleFixture;

import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.stream.Stream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;

/**
 * J-07 发布事务失败回滚。
 *
 * 通过在测试库临时创建 BEFORE INSERT 触发器，在 content_block 写入阶段注入
 * 数据完整性异常（SQLSTATE 23000 / errno 1062），验证 M6 发布事务会把已经写入的
 * result_rev 等全部回滚，并且清理已暂存的 published/ 对象。
 */
class TransactionRollbackTest extends ApiTestSupport {

    @Test
    void publishFailureRollsBackAllResultTables() throws Exception {
        TestUser user = registerAndLogin("j07_owner");
        StagedJob job = stageReadyJob(user, "j07", "rollback-body", true);

        String trigger = "trg_j07_fail_content_block";
        jdbcTemplate.execute("DROP TRIGGER IF EXISTS " + trigger);
        try {
            jdbcTemplate.execute(
                "CREATE TRIGGER " + trigger
                    + " BEFORE INSERT ON content_block FOR EACH ROW"
                    + " SIGNAL SQLSTATE '23000'"
                    + " SET MYSQL_ERRNO = 1062,"
                    + " MESSAGE_TEXT = 'forced publish failure'"
            );
            candidatePublishService.tick();
        } finally {
            jdbcTemplate.execute("DROP TRIGGER IF EXISTS " + trigger);
        }

        Map<String, Object> row = jdbcTemplate.queryForMap(
            """
            SELECT status, worker_state, error_code
            FROM parse_job WHERE job_id = ?
            """,
            job.jobId()
        );
        assertEquals("FAILED", row.get("status"), "发布失败后任务应进入 FAILED 终态");
        assertEquals("PUBLISH_FAILED", row.get("error_code"));

        for (String table : new String[] {
            "result_rev",
            "content_block",
            "source_anchor",
            "asset",
            "quality_issue"
        }) {
            Long count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM " + table + " WHERE job_id = ?",
                Long.class,
                job.jobId()
            );
            assertEquals(0L, count, table + " 不应残留半成品数据");
        }

        Map<String, Object> step = jdbcTemplate.queryForMap(
            """
            SELECT snapshot_key, output_rev
            FROM process_step WHERE job_id = ? AND step_no = 1
            """,
            job.jobId()
        );
        assertNull(step.get("snapshot_key"), "发布回滚后步骤不应保留快照对象键");
        assertNull(step.get("output_rev"), "发布回滚后步骤不应标记输出到 rev 1");

        Path publishedRoot = Path.of(storageRoot)
            .resolve("published")
            .resolve(job.requestNo());
        boolean leftover = Files.exists(publishedRoot)
            && containsAnyFile(publishedRoot);
        assertFalse(leftover, "发布失败后 published/ 下不应残留本次对象");
    }

    @Test
    void brokenAssetPlaceholderIsRejected() throws Exception {
        TestUser user = registerAndLogin("j07_broken");
        String text = "broken-asset-" + unique("body");
        assertHardValidationRejected(
            user,
            "j07_broken_case",
            text,
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.missingAssetForImageBlock(
                    objectMapper, requestNo, parserVer, apiVer, text
                )
        );
    }

    @Test
    void orphanAssetIsRejected() throws Exception {
        TestUser user = registerAndLogin("j07_orphan");
        String text = "orphan-asset-" + unique("body");
        assertHardValidationRejected(
            user,
            "j07_orphan_case",
            text,
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.orphanAssetForMissingBlock(
                    objectMapper, requestNo, parserVer, apiVer, text
                )
        );
    }

    @Test
    void assetPathTraversalIsRejected() throws Exception {
        TestUser user = registerAndLogin("j07_path");
        String text = "path-traversal-" + unique("body");
        assertHardValidationRejected(
            user,
            "j07_path_case",
            text,
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.assetPathTraversal(
                    objectMapper, requestNo, parserVer, apiVer, text
                )
        );
    }

    @Test
    void discontinuousAnchorPartsAreRejected() throws Exception {
        TestUser user = registerAndLogin("j07_parts");
        String text = "discontinuous-parts-" + unique("body");
        assertHardValidationRejected(
            user,
            "j07_parts_case",
            text,
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.discontinuousAnchorParts(
                    objectMapper, requestNo, parserVer, apiVer, text
                )
        );
    }

    @Test
    void faultClearedThenSameTaskReparsePublishesWithoutResidue() throws Exception {
        TestUser user = registerAndLogin("j07_retry");
        String originalText = "rollback-retry-" + unique("body");
        StagedJob failedJob = stageReadyJob(user, "j07_retry", originalText, true);

        String trigger = "trg_j07_retry_fail_content_block";
        jdbcTemplate.execute("DROP TRIGGER IF EXISTS " + trigger);
        try {
            jdbcTemplate.execute(
                "CREATE TRIGGER " + trigger
                    + " BEFORE INSERT ON content_block FOR EACH ROW"
                    + " SIGNAL SQLSTATE '23000'"
                    + " SET MYSQL_ERRNO = 1062,"
                    + " MESSAGE_TEXT = 'forced publish failure for retry'"
            );
            candidatePublishService.tick();
        } finally {
            jdbcTemplate.execute("DROP TRIGGER IF EXISTS " + trigger);
        }
        assertJobFailed(failedJob.jobId(), "PUBLISH_FAILED");
        assertEquals(0L, countResultRows(failedJob.jobId()),
            "故障任务回滚后不应残留结果数据");

        // 故障已清除：在同一任务上重新受理一次解析并发布成功
        String retryText = "retry-body-" + unique("j07");
        StagedJob retryJob = stageReadyReparseJob(
            user,
            failedJob,
            "j07_retry_reparse",
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.txtWithImage(
                    objectMapper, requestNo, parserVer, apiVer, retryText
                )
        );
        candidatePublishService.tick();

        Map<String, Object> retryRow = jdbcTemplate.queryForMap(
            """
            SELECT status, error_code, progress
            FROM parse_job WHERE job_id = ?
            """,
            retryJob.jobId()
        );
        assertEquals("DONE", retryRow.get("status"));
        assertNull(retryRow.get("error_code"));
        assertEquals(100, ((Number) retryRow.get("progress")).intValue());
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM result_rev WHERE job_id = ?",
            Long.class,
            retryJob.jobId()
        ));
        assertEquals(3L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM content_block WHERE job_id = ? AND rev_no = 1",
            Long.class,
            retryJob.jobId()
        ));
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM asset WHERE job_id = ? AND rev_no = 1",
            Long.class,
            retryJob.jobId()
        ));
        HttpResponse<String> revisions = user.client().get(
            "/v1/runs/" + retryJob.requestNo() + "/revisions"
        );
        assertEquals(200, revisions.statusCode(), revisions.body());
        JsonNode revisionPage = json(revisions);
        assertEquals(1, revisionPage.path("total").asInt());
        assertEquals(1, revisionPage.path("items").get(0).path("rev_no").asInt());

        // 先前回滚任务的数据仍为 0，不串到新版本
        assertEquals(0L, countResultRows(failedJob.jobId()),
            "修复后重新发布不应带回先前回滚的数据");
        assertJobFailed(failedJob.jobId(), "PUBLISH_FAILED");
        Path publishedRoot = Path.of(storageRoot)
            .resolve("published")
            .resolve(failedJob.requestNo());
        boolean leftover = Files.exists(publishedRoot)
            && containsAnyFile(publishedRoot);
        assertFalse(leftover, "原失败任务 published/ 下不应残留对象");
    }

    private void assertHardValidationRejected(
        TestUser user,
        String prefix,
        String text,
        BundleFactory bundleFactory
    ) throws Exception {
        StagedJob job = stageReadyCustomBundle(user, prefix, text, bundleFactory);
        candidatePublishService.tick();

        assertJobFailed(job.jobId(), "CANDIDATE_INVALID");
        HttpResponse<String> run = user.client().get("/v1/runs/" + job.requestNo());
        assertEquals(200, run.statusCode(), run.body());
        JsonNode payload = json(run);
        assertEquals("FAILED", payload.path("status").asText(), run.body());
        assertEquals("CANDIDATE_INVALID", payload.path("error_code").asText(), run.body());

        assertEquals(0L, countResultRows(job.jobId()),
            "硬校验失败不应发布任何结果版本或结果行");
        // Agent 已落库的 txt_parse 步骤可以保留，但不能有发布产出的版本号/快照
        assertEquals(0L, jdbcTemplate.queryForObject(
            """
            SELECT COUNT(*) FROM process_step
            WHERE job_id = ?
              AND (output_rev IS NOT NULL OR snapshot_key IS NOT NULL)
            """,
            Long.class,
            job.jobId()
        ), "硬校验失败不应写入发布输出步骤");
        Path publishedRoot = Path.of(storageRoot)
            .resolve("published")
            .resolve(job.requestNo());
        boolean leftover = Files.exists(publishedRoot)
            && containsAnyFile(publishedRoot);
        assertFalse(leftover, "硬校验失败不应在 published/ 下残留对象");
    }

    private void assertJobFailed(long jobId, String errorCode) {
        Map<String, Object> row = jdbcTemplate.queryForMap(
            """
            SELECT status, worker_state, error_code
            FROM parse_job WHERE job_id = ?
            """,
            jobId
        );
        assertEquals("FAILED", row.get("status"));
        assertEquals("FAILED", row.get("worker_state"));
        assertEquals(errorCode, row.get("error_code"));
    }

    private long countResultRows(long jobId) {
        long total = 0;
        for (String table : new String[] {
            "result_rev",
            "content_block",
            "source_anchor",
            "asset",
            "quality_issue"
        }) {
            total += jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM " + table + " WHERE job_id = ?",
                Long.class,
                jobId
            );
        }
        return total;
    }

    private boolean containsAnyFile(Path root) throws Exception {
        try (Stream<Path> paths = Files.walk(root)) {
            return paths.anyMatch(Files::isRegularFile);
        }
    }
}