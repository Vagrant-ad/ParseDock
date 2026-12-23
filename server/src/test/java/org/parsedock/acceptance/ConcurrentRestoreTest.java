package org.parsedock.acceptance;

import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * J-09 并发恢复。
 *
 * 两个已登录客户端同时对同一任务、同一 expected_rev=1 发起按版本恢复：
 * 只能有一个成功创建 rev 2，另一个必须返回 409 REV_CONFLICT，且恢复审计步骤只落库一次。
 */
class ConcurrentRestoreTest extends ApiTestSupport {

    @Test
    void concurrentRestoreRequestsOnlyApplyOnce() throws Exception {
        TestUser owner = registerAndLogin("j09_owner");
        StagedJob job = publishTxtRun(owner, "j09", "concurrent-restore-body", false);
        String base = "/v1/runs/" + job.requestNo();

        ApiClient secondClient = newClient();
        loginSuccess(secondClient, owner.username(), owner.password());

        Map<String, Object> body = Map.of("expected_rev", 1, "source_rev", 1);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        Callable<HttpResponse<String>> first = restoreTask(
            owner.client(), base, body, ready, go
        );
        Callable<HttpResponse<String>> second = restoreTask(
            secondClient, base, body, ready, go
        );

        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<HttpResponse<String>> firstFuture = pool.submit(first);
            Future<HttpResponse<String>> secondFuture = pool.submit(second);
            assertEquals(true, ready.await(5, TimeUnit.SECONDS));
            go.countDown();

            List<HttpResponse<String>> responses = List.of(
                firstFuture.get(30, TimeUnit.SECONDS),
                secondFuture.get(30, TimeUnit.SECONDS)
            );
            long createdCount = responses.stream()
                .filter(response -> response.statusCode() == 201)
                .count();
            long conflictCount = responses.stream()
                .filter(response -> response.statusCode() == 409)
                .count();
            assertEquals(1L, createdCount, "只能有一个恢复请求成功创建 rev 2");
            assertEquals(1L, conflictCount, "其余恢复请求必须返回 409 冲突");
            HttpResponse<String> conflict = responses.stream()
                .filter(response -> response.statusCode() == 409)
                .findFirst()
                .orElseThrow();
            assertEquals("REV_CONFLICT", json(conflict).path("code").asText());
        } finally {
            pool.shutdownNow();
        }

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
        assertEquals(1L, jdbcTemplate.queryForObject(
            """
            SELECT COUNT(*) FROM process_step
            WHERE job_id = ? AND step_code = 'RESTORE'
            """,
            Long.class,
            job.jobId()
        ));
        assertEquals(1, jdbcTemplate.queryForObject(
            """
            SELECT source_rev FROM process_step
            WHERE job_id = ? AND step_code = 'RESTORE'
            """,
            Integer.class,
            job.jobId()
        ));
        assertEquals(2, jdbcTemplate.queryForObject(
            """
            SELECT output_rev FROM process_step
            WHERE job_id = ? AND step_code = 'RESTORE'
            """,
            Integer.class,
            job.jobId()
        ));
        assertEquals(
            jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM content_block WHERE job_id = ? AND rev_no = 1",
                Long.class,
                job.jobId()
            ),
            jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM content_block WHERE job_id = ? AND rev_no = 2",
                Long.class,
                job.jobId()
            )
        );
    }

    @Test
    void restoreKeepsEvaluationReferenceOnOldRevision() {
        TestUser owner = registerAndLogin("j09_eval_ref");
        StagedJob job = publishTxtRun(
            owner,
            "j09_eval_ref",
            "restore-eval-reference-body",
            false
        );
        String base = "/v1/runs/" + job.requestNo();

        long planId = -1;
        long runId = -1;
        try {
            String marker = unique("j09_eval");
            Long policyId = jdbcTemplate.queryForObject(
                "SELECT MIN(policy_id) FROM run_policy",
                Long.class
            );
            String manifestKey = "evaluation/manifests/" + marker + ".json";
            jdbcTemplate.update(
                """
                INSERT INTO eval_plan
                  (dataset_ver, manifest_key, metric_ver, script_ver, policy_id, environment)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                marker,
                manifestKey,
                "metric-test",
                "script-test",
                policyId,
                "{}"
            );
            planId = jdbcTemplate.queryForObject(
                "SELECT plan_id FROM eval_plan WHERE manifest_key = ?",
                Long.class,
                manifestKey
            );
            jdbcTemplate.update(
                """
                INSERT INTO eval_run (plan_id, parser_ver, status)
                VALUES (?, ?, 'DONE')
                """,
                planId,
                "parser-test"
            );
            runId = jdbcTemplate.queryForObject(
                "SELECT MAX(run_id) FROM eval_run WHERE plan_id = ?",
                Long.class,
                planId
            );
            jdbcTemplate.update(
                """
                INSERT INTO eval_case
                  (run_id, case_code, job_id, rev_no, verdict, detail)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                runId,
                "TXT-TXT-001",
                job.jobId(),
                1,
                "PASS",
                "{\"note\":\"历史评测引用\"}"
            );

            HttpResponse<String> restore = owner.client().postJson(
                base + "/restore",
                Map.of("expected_rev", 1, "source_rev", 1)
            );
            assertEquals(201, restore.statusCode(), restore.body());
            assertEquals(2, jdbcTemplate.queryForObject(
                "SELECT MAX(rev_no) FROM result_rev WHERE job_id = ?",
                Integer.class,
                job.jobId()
            ));

            Map<String, Object> evalCase = jdbcTemplate.queryForMap(
                """
                SELECT job_id, rev_no, verdict
                FROM eval_case WHERE run_id = ? AND case_code = ?
                """,
                runId,
                "TXT-TXT-001"
            );
            assertEquals(job.jobId(), ((Number) evalCase.get("job_id")).longValue());
            assertEquals(1, ((Number) evalCase.get("rev_no")).intValue(),
                "恢复出新版本后，评测引用必须仍指向原版本 rev1");
            assertEquals("PASS", evalCase.get("verdict"));
            assertEquals(0L, jdbcTemplate.queryForObject(
                """
                SELECT COUNT(*) FROM eval_case
                WHERE job_id = ? AND rev_no = 2
                """,
                Long.class,
                job.jobId()
            ));
        } finally {
            if (runId > 0) {
                jdbcTemplate.update("DELETE FROM eval_case WHERE run_id = ?", runId);
                jdbcTemplate.update("DELETE FROM eval_run WHERE run_id = ?", runId);
            }
            if (planId > 0) {
                jdbcTemplate.update("DELETE FROM eval_plan WHERE plan_id = ?", planId);
            }
        }
    }

    @Test
    void invalidExpectedRevisionIsRejectedWithoutNewRevision() {
        TestUser owner = registerAndLogin("j09_expected");
        StagedJob job = publishTxtRun(
            owner,
            "j09_expected",
            "restore-expected-rev-body",
            false
        );
        String base = "/v1/runs/" + job.requestNo();

        // expected_rev = 0：非法版本号，400/422
        HttpResponse<String> zero = owner.client().postJson(
            base + "/restore",
            Map.of("expected_rev", 0, "source_rev", 1)
        );
        assertTrue(
            zero.statusCode() == 400 || zero.statusCode() == 422,
            "expected_rev=0 应为 400/422，实际 " + zero.statusCode() + "：" + zero.body()
        );

        // expected_rev = 99：不是当前最新版本，409
        HttpResponse<String> stale = owner.client().postJson(
            base + "/restore",
            Map.of("expected_rev", 99, "source_rev", 1)
        );
        assertEquals(409, stale.statusCode(), stale.body());
        assertEquals("REV_CONFLICT", json(stale).path("code").asText());

        assertUnchangedSingleRevision(job.jobId());
    }

    @Test
    void missingSourceRevisionOrStepIsRejected() {
        TestUser owner = registerAndLogin("j09_missing");
        StagedJob job = publishTxtRun(
            owner,
            "j09_missing",
            "restore-missing-source-body",
            false
        );
        String base = "/v1/runs/" + job.requestNo();

        HttpResponse<String> missingRev = owner.client().postJson(
            base + "/restore",
            Map.of("expected_rev", 1, "source_rev", 99)
        );
        assertTrue(
            missingRev.statusCode() == 404 || missingRev.statusCode() == 422,
            "不存在的 source_rev 应为 404/422，实际 "
                + missingRev.statusCode() + "：" + missingRev.body()
        );
        assertEquals("REVISION_NOT_FOUND", json(missingRev).path("code").asText());

        HttpResponse<String> missingStep = owner.client().postJson(
            base + "/restore",
            Map.of("expected_rev", 1, "step_no", 99)
        );
        assertTrue(
            missingStep.statusCode() == 404 || missingStep.statusCode() == 422,
            "不存在的 step_no 应为 404/422，实际 "
                + missingStep.statusCode() + "：" + missingStep.body()
        );
        assertEquals("STEP_NOT_FOUND", json(missingStep).path("code").asText());

        assertUnchangedSingleRevision(job.jobId());
    }

    @Test
    void nonOwnerOrAdminCannotRestoreRun() {
        TestUser owner = registerAndLogin("j09_deny_owner");
        StagedJob job = publishTxtRun(
            owner,
            "j09_deny",
            "restore-non-owner-body",
            false
        );
        String base = "/v1/runs/" + job.requestNo();
        Map<String, Object> body = Map.of("expected_rev", 1, "source_rev", 1);

        // 其他普通用户：403/404，且不创建新版本
        TestUser other = registerAndLogin("j09_deny_other");
        HttpResponse<String> otherResponse = other.client().postJson(
            base + "/restore",
            body
        );
        assertTrue(
            otherResponse.statusCode() == 403 || otherResponse.statusCode() == 404,
            "非本人恢复应为 403/404，实际 "
                + otherResponse.statusCode() + "：" + otherResponse.body()
        );

        // ADMIN 也不能绕过 owner 校验
        TestUser admin = loginAdmin("j09_deny_admin");
        HttpResponse<String> adminResponse = admin.client().postJson(
            base + "/restore",
            body
        );
        assertTrue(
            adminResponse.statusCode() == 403 || adminResponse.statusCode() == 404,
            "ADMIN 非本人恢复应为 403/404，实际 "
                + adminResponse.statusCode() + "：" + adminResponse.body()
        );

        // 未登录：401/403
        ApiClient anonymous = newClient();
        anonymous.refreshCsrf();
        HttpResponse<String> anonymousResponse = anonymous.postJson(
            base + "/restore",
            body
        );
        assertTrue(
            anonymousResponse.statusCode() == 401 || anonymousResponse.statusCode() == 403,
            "未登录恢复应为 401/403，实际 "
                + anonymousResponse.statusCode() + "：" + anonymousResponse.body()
        );

        assertUnchangedSingleRevision(job.jobId());
    }

    private void assertUnchangedSingleRevision(long jobId) {
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM result_rev WHERE job_id = ?",
            Long.class,
            jobId
        ));
        assertEquals(0L, jdbcTemplate.queryForObject(
            """
            SELECT COUNT(*) FROM process_step
            WHERE job_id = ? AND step_code = 'RESTORE'
            """,
            Long.class,
            jobId
        ));
    }

    private Callable<HttpResponse<String>> restoreTask(
        ApiClient client,
        String base,
        Map<String, Object> body,
        CountDownLatch ready,
        CountDownLatch go
    ) {
        return () -> {
            ready.countDown();
            go.await(5, TimeUnit.SECONDS);
            return client.postJson(base + "/restore", body);
        };
    }
}