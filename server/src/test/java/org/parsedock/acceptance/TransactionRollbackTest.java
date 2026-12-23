package org.parsedock.acceptance;

import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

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

    private boolean containsAnyFile(Path root) throws Exception {
        try (Stream<Path> paths = Files.walk(root)) {
            return paths.anyMatch(Files::isRegularFile);
        }
    }
}