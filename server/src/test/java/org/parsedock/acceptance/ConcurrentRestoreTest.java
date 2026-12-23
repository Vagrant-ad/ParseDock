package org.parsedock.acceptance;

import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

/**
 * J-09 并发恢复（半成品占位）。
 *
 * 依赖 B 尚未实现的能力：
 * - 恢复接口（如 POST /v1/runs/{r}/restore 或等价恢复写回）；
 * - process_step.can_restore 与恢复审计/状态更新的事务控制。
 */
class ConcurrentRestoreTest extends ApiTestSupport {

    @Test
    @Disabled("半成品：B 尚未实现恢复接口，J-09 暂为占位")
    void concurrentRestoreRequestsOnlyApplyOnce() {
        // 计划断言（对应 junit-test-cases.md J-09）：
        // 1. 多个已登录客户端并发对同一步骤发起恢复；
        // 2. 仅 1 个成功（202/200），其余返回幂等结果或 409；
        // 3. 恢复记录/状态只落库一次，不重复串改版本。
    }
}