package org.parsedock.acceptance;

import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

/**
 * J-07 发布事务回滚（半成品占位）。
 *
 * 依赖 B 尚未实现的能力：
 * - 候选包发布接口（写 result_rev / content_block / source_anchor / asset /
 *   quality_issue 并通过 parse_job.status=DONE/WARNED 提交）；
 * - 可注入失败的 JDBC/publish 入口（用于在发布中途触发异常后验证全表无半成品行）。
 */
class TransactionRollbackTest extends ApiTestSupport {

    @Test
    @Disabled("半成品：B 尚未实现发布事务/结果落库接口，J-07 暂为占位")
    void publishFailureRollsBackAllResultTables() {
        // 计划断言（对应 junit-test-cases.md J-07）：
        // 1. 准备 READY 候选包，触发发布中途异常；
        // 2. 断言 result_rev、content_block、source_anchor、asset、quality_issue
        //    均无本次 run 的半成品记录；
        // 3. parse_job 状态保持 RUNNING/READY（可重试），不出现 DONE。
    }
}