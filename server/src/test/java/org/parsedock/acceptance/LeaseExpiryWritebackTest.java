package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;
import org.parsedock.integration.AgentStep;
import org.parsedock.integration.BundleDownload;
import org.parsedock.integration.InternalMeta;
import org.parsedock.integration.WorkerSnapshot;
import org.parsedock.integration.WorkerStartResult;
import org.springframework.test.util.ReflectionTestUtils;

import java.lang.reflect.Constructor;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * J-06 租约过期写回与候选包发布。
 *
 * 覆盖：QUEUED 领取写 claim_token/lease_until；租约过期后可重新领取；
 * 已存在 Agent 快照时不重复 startRun；READY 候选包落库到对象存储；
 * 旧 claim_token 迟到发布被拒绝，新 claim_token 发布后写入 result_rev/终态。
 */
class LeaseExpiryWritebackTest extends ApiTestSupport {

    private record JobFixture(TestUser user, String fileId, String requestNo) {
    }

    private JobFixture createQueuedJob(String prefix) {
        TestUser user = registerAndLogin(prefix);
        String fileId = uploadTxt(user.client(), prefix + ".txt", "lease-body");
        String requestNo = unique(prefix + "_req");
        HttpResponse<String> created = postCreateTask(
            user.client(),
            fileId,
            "AUTO",
            requestNo
        );
        assertEquals(202, created.statusCode(), created.body());
        JsonNode json = json(created);
        assertEquals(requestNo, json.path("request_no").asText());
        return new JobFixture(user, fileId, requestNo);
    }

    @Test
    void queuedJobClaimWritesTokenAndExpiredLeaseCanBeReclaimed() {
        JobFixture job = createQueuedJob("j06_claim");

        when(agentClient.findWorker(job.requestNo())).thenReturn(Optional.empty());
        when(agentClient.startRun(any(Path.class), any(InternalMeta.class)))
            .thenReturn(new WorkerStartResult(job.requestNo(), "RUNNING"));

        workerService.tick();

        Map<String, Object> first = jdbcTemplate.queryForMap(
            """
            SELECT status, worker_state, claim_token, lease_until, progress
            FROM parse_job WHERE request_no = ?
            """,
            job.requestNo()
        );
        assertEquals("RUNNING", first.get("status"));
        assertEquals("RUNNING", first.get("worker_state"));
        String firstToken = (String) first.get("claim_token");
        assertNotNull(firstToken);
        assertNotNull(first.get("lease_until"));
        verify(agentClient, times(1)).startRun(any(Path.class), any(InternalMeta.class));

        // 模拟租约过期（B 内部用 Clock.systemUTC()，测试通过 SQL 拨回 lease_until）
        jdbcTemplate.update(
            """
            UPDATE parse_job
            SET lease_until = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 5 SECOND)
            WHERE request_no = ?
            """,
            job.requestNo()
        );
        when(agentClient.findWorker(job.requestNo())).thenReturn(
            Optional.of(new WorkerSnapshot("RUNNING", 35, List.of(), null))
        );

        workerService.tick();

        Map<String, Object> second = jdbcTemplate.queryForMap(
            """
            SELECT status, worker_state, claim_token, lease_until, progress
            FROM parse_job WHERE request_no = ?
            """,
            job.requestNo()
        );
        String secondToken = (String) second.get("claim_token");
        assertNotNull(secondToken);
        assertNotEquals(firstToken, secondToken, "过期重领必须生成新的 claim_token");
        assertEquals(35, ((Number) second.get("progress")).intValue());
        assertEquals("RUNNING", second.get("status"));
        verify(agentClient, times(1)).startRun(any(Path.class), any(InternalMeta.class));
    }

    @Test
    void readySnapshotStagesBundleWithoutRestartingAgentRun() throws Exception {
        JobFixture job = createQueuedJob("j06_ready");

        when(agentClient.findWorker(job.requestNo())).thenReturn(Optional.empty());
        when(agentClient.startRun(any(Path.class), any(InternalMeta.class)))
            .thenReturn(new WorkerStartResult(job.requestNo(), "RUNNING"));
        workerService.tick();

        Long afterFirstClaim = jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM parse_job WHERE request_no = ?",
            Long.class,
            job.requestNo()
        );
        assertEquals(1L, afterFirstClaim);

        jdbcTemplate.update(
            """
            UPDATE parse_job
            SET lease_until = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 5 SECOND)
            WHERE request_no = ?
            """,
            job.requestNo()
        );

        Path bundle = Files.createTempFile("parsedock-j06-bundle-", ".zip");
        byte[] bundleBytes = "PK\u0003\u0004fake-candidate-bundle".getBytes(StandardCharsets.UTF_8);
        Files.write(bundle, bundleBytes);
        try {
            when(agentClient.findWorker(job.requestNo())).thenReturn(
                Optional.of(new WorkerSnapshot("READY", 100, List.of(), null))
            );
            when(agentClient.downloadBundle(eq(job.requestNo()), anyLong()))
                .thenReturn(new BundleDownload(bundle, bundleBytes.length));

            workerService.tick();

            Map<String, Object> row = jdbcTemplate.queryForMap(
                """
                SELECT status, worker_state, progress, lease_until,
                       candidate_bundle_key, candidate_bundle_sha256
                FROM parse_job WHERE request_no = ?
                """,
                job.requestNo()
            );
            // 注意：B 当前只落库候选包（READY），尚未写 result_rev/终态 DONE/WARNED
            assertEquals("READY", row.get("worker_state"));
            assertEquals(100, ((Number) row.get("progress")).intValue());
            assertTrue(row.get("lease_until") == null);
            String candidateKey = (String) row.get("candidate_bundle_key");
            assertNotNull(candidateKey);
            byte[] candidateSha = (byte[]) row.get("candidate_bundle_sha256");
            assertNotNull(candidateSha);
            assertEquals(32, candidateSha.length);
            assertTrue(objectStorage.exists(candidateKey));

            verify(agentClient, times(1))
                .startRun(any(Path.class), any(InternalMeta.class));
            verify(agentClient, times(1))
                .downloadBundle(eq(job.requestNo()), anyLong());
        } finally {
            Files.deleteIfExists(bundle);
        }
    }

    @Test
    void staleClaimTokenCannotPublishAndNewClaimPublishesResult() throws Exception {
        TestUser user = registerAndLogin("j06_stale");
        StagedJob job = stageReadyJob(user, "j06_stale", "stale-token-body", false);

        Map<String, Object> before = jdbcTemplate.queryForMap(
            """
            SELECT claim_token, candidate_bundle_key, candidate_bundle_sha256
            FROM parse_job WHERE job_id = ?
            """,
            job.jobId()
        );
        String oldToken = (String) before.get("claim_token");
        String bundleKey = (String) before.get("candidate_bundle_key");
        byte[] bundleSha = (byte[]) before.get("candidate_bundle_sha256");
        assertNotNull(oldToken);
        assertNotNull(bundleKey);
        assertNotNull(bundleSha);

        // 模拟另一个发布者已用新 token 接过租约：旧 token 此时迟到调用 processClaim
        String currentToken = "publish-owner-" + unique("token");
        jdbcTemplate.update(
            """
            UPDATE parse_job
            SET claim_token = ?,
                lease_until = DATE_ADD(UTC_TIMESTAMP(3), INTERVAL 30 SECOND)
            WHERE job_id = ?
            """,
            currentToken,
            job.jobId()
        );

        invokeProcessClaim(job, oldToken, bundleKey, bundleSha);

        Map<String, Object> afterStale = jdbcTemplate.queryForMap(
            """
            SELECT status, worker_state, claim_token, error_code
            FROM parse_job WHERE job_id = ?
            """,
            job.jobId()
        );
        assertEquals("RUNNING", afterStale.get("status"));
        assertEquals("READY", afterStale.get("worker_state"));
        assertEquals(currentToken, afterStale.get("claim_token"),
            "旧 token 不得覆盖当前 claim_token");
        assertEquals(0L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM result_rev WHERE job_id = ?",
            Long.class,
            job.jobId()
        ));
        assertEquals(0L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM content_block WHERE job_id = ?",
            Long.class,
            job.jobId()
        ));

        // 让租约过期，由正常发布调度重新领取并完成发布
        jdbcTemplate.update(
            """
            UPDATE parse_job
            SET lease_until = DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 5 SECOND)
            WHERE job_id = ?
            """,
            job.jobId()
        );
        candidatePublishService.tick();

        Map<String, Object> afterPublish = jdbcTemplate.queryForMap(
            """
            SELECT status, error_code, claim_token, finished_at
            FROM parse_job WHERE job_id = ?
            """,
            job.jobId()
        );
        assertEquals("DONE", afterPublish.get("status"));
        assertEquals(null, afterPublish.get("error_code"));
        assertNotNull(afterPublish.get("finished_at"));
        assertNotEquals(oldToken, afterPublish.get("claim_token"));
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM result_rev WHERE job_id = ? AND rev_no = 1",
            Long.class,
            job.jobId()
        ));
        assertEquals(2L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM content_block WHERE job_id = ? AND rev_no = 1",
            Long.class,
            job.jobId()
        ));
        assertEquals(1L, jdbcTemplate.queryForObject(
            """
            SELECT COUNT(*) FROM process_step
            WHERE job_id = ? AND output_rev = 1 AND snapshot_key IS NOT NULL
            """,
            Long.class,
            job.jobId()
        ));
    }

    private void invokeProcessClaim(
        StagedJob job,
        String token,
        String bundleKey,
        byte[] bundleSha
    ) throws Exception {
        Class<?> claimedClass = Class.forName(
            "org.parsedock.publish.CandidatePublishService$ClaimedJob"
        );
        Constructor<?> constructor = claimedClass.getDeclaredConstructor(
            long.class,
            String.class,
            String.class,
            String.class,
            byte[].class
        );
        constructor.setAccessible(true);
        Object claimed = constructor.newInstance(
            job.jobId(),
            job.requestNo(),
            token,
            bundleKey,
            bundleSha
        );
        ReflectionTestUtils.invokeMethod(
            candidatePublishService,
            "processClaim",
            claimed
        );
    }
}