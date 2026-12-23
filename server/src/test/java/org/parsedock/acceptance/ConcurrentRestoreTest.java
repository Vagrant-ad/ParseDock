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