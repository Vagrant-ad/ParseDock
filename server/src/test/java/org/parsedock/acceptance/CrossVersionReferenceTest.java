package org.parsedock.acceptance;

import org.junit.jupiter.api.Disabled;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

/**
 * J-08 跨版本引用（半成品占位）。
 *
 * 依赖 B 尚未实现的能力：
 * - 结果版本接口 GET /v1/runs/{r}/revisions/{v} 与导出/引用接口；
 * - result_rev / content_block / source_anchor 的稳定 block_id、anchor_id；
 * - 同一任务多次发布产生 v1/v2 后的历史版本查询与跨版本引用定位。
 */
class CrossVersionReferenceTest extends ApiTestSupport {

    @Test
    @Disabled("半成品：B 尚未实现版本接口与结果落库，J-08 暂为占位")
    void oldVersionBlockAndAnchorRemainAddressable() {
        // 计划断言（对应 junit-test-cases.md J-08）：
        // 1. 同一任务发布 v1、v2 后，用 v1 的 block_id/anchor_id 查询仍能定位原文；
        // 2. 跨版本引用不串版本、不返回别的账户内容；
        // 3. 不存在的版本返回 404 标准错误体。
    }
}