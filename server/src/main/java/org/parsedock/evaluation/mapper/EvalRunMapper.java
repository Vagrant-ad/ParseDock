package org.parsedock.evaluation.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.parsedock.evaluation.entity.EvalRunEntity;

import java.time.LocalDateTime;
import java.util.List;

@Mapper
public interface EvalRunMapper extends BaseMapper<EvalRunEntity> {

    @Select("""
        SELECT *
        FROM eval_run
        WHERE status = 'QUEUED'
           OR (
               status = 'RUNNING'
               AND (lease_until IS NULL OR lease_until < #{now})
           )
        ORDER BY created_at, run_id
        LIMIT #{limit}
        """)
    List<EvalRunEntity> findClaimable(
        @Param("now") LocalDateTime now,
        @Param("limit") int limit
    );

    @Update("""
        UPDATE eval_run
        SET status = 'RUNNING',
            claim_token = #{claimToken},
            lease_until = #{leaseUntil},
            finished_at = NULL,
            failure_reason = NULL
        WHERE run_id = #{runId}
          AND (
              status = 'QUEUED'
              OR (
                  status = 'RUNNING'
                  AND (lease_until IS NULL OR lease_until < #{now})
              )
          )
        """)
    int claim(
        @Param("runId") long runId,
        @Param("claimToken") String claimToken,
        @Param("leaseUntil") LocalDateTime leaseUntil,
        @Param("now") LocalDateTime now
    );

    @Update("""
        UPDATE eval_run
        SET lease_until = #{leaseUntil}
        WHERE run_id = #{runId}
          AND status = 'RUNNING'
          AND claim_token = #{claimToken}
        """)
    int renew(
        @Param("runId") long runId,
        @Param("claimToken") String claimToken,
        @Param("leaseUntil") LocalDateTime leaseUntil
    );

    @Update("""
        UPDATE eval_run
        SET status = 'DONE',
            finished_at = #{finishedAt},
            failure_reason = NULL,
            claim_token = NULL,
            lease_until = NULL
        WHERE run_id = #{runId}
          AND status = 'RUNNING'
          AND claim_token = #{claimToken}
        """)
    int finish(
        @Param("runId") long runId,
        @Param("claimToken") String claimToken,
        @Param("finishedAt") LocalDateTime finishedAt
    );

    @Update("""
        UPDATE eval_run
        SET status = 'FAILED',
            finished_at = #{finishedAt},
            failure_reason = #{failureReason},
            claim_token = NULL,
            lease_until = NULL
        WHERE run_id = #{runId}
          AND status = 'RUNNING'
          AND claim_token = #{claimToken}
        """)
    int fail(
        @Param("runId") long runId,
        @Param("claimToken") String claimToken,
        @Param("finishedAt") LocalDateTime finishedAt,
        @Param("failureReason") String failureReason
    );
}
