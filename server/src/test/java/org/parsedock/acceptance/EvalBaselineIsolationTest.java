package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;

import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.util.LinkedHashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * J-10 评测方案与基线隔离。
 *
 * 覆盖：评测选项/方案创建（真实 evaluation 资料校验与清单快照）、方案只读与修改条件另建新方案、
 * 评测运行启动与后续复跑不改写历史 Evaluation（含固定用例 request_no/rev_no）、
 * 基线 delta 计算（RATIO 百分点与 SECOND）、跨方案/未完成/不存在基线拒绝、
 * 缺少 baseline_id 字段/未知字段校验以及普通用户 403、未登录 401。
 */
class EvalBaselineIsolationTest extends ApiTestSupport {

    @Test
    void baselineMustBelongToSamePlanAndBeCompleted() {
        TestUser admin = loginAdmin("j10_admin");

        HttpResponse<String> optionsResponse = admin.client().get("/v1/eval/options");
        assertEquals(200, optionsResponse.statusCode(), optionsResponse.body());
        JsonNode options = json(optionsResponse);
        String datasetVer = options.path("dataset_ver").get(0).asText();
        String metricVer = options.path("metric_ver").get(0).asText();
        String scriptVer = options.path("script_ver").get(0).asText();
        String policyId = options.path("policy_id").get(0).asText();
        String parserVer = options.path("parser_ver").get(0).asText();
        // dataset_ver 以仓库 evaluation 清单为准，这里只校验语义化版本格式，避免清单升级后硬编码失真
        assertTrue(
            datasetVer.matches("\\d+\\.\\d+\\.\\d+"),
            "dataset_ver 应为语义化版本，实际 " + datasetVer
        );
        assertNotNull(policyId);
        assertFalse(policyId.isBlank());

        String plan1 = createPlan(admin, datasetVer, metricVer, scriptVer, policyId);
        String plan2 = createPlan(admin, datasetVer, metricVer, scriptVer, policyId);

        // 非管理员不允许访问评测接口
        TestUser normal = registerAndLogin("j10_normal");
        assertEquals(403, normal.client().get("/v1/eval/options").statusCode());

        // 1) 创建无基线的 DONE 运行 runA 并写入指标
        String runA = startRun(admin, plan1, parserVer, null);
        makeDone(Long.parseLong(runA));
        insertMetric(Long.parseLong(runA), "DIGIT_ACC", "0.80000000", "RATIO", 10);
        insertMetric(Long.parseLong(runA), "TIME_100P", "10.00000000", "SECOND", 10);

        HttpResponse<String> detailA = admin.client().get("/v1/eval/runs/" + runA);
        assertEquals(200, detailA.statusCode(), detailA.body());
        JsonNode nodeA = json(detailA);
        assertEquals("DONE", nodeA.path("status").asText());
        assertTrue(nodeA.path("baseline_id").isNull());
        JsonNode digitA = metric(nodeA, "DIGIT_ACC");
        assertTrue(digitA.path("delta").isNull(), "无基线运行不应计算 delta");

        // 2) runB 以 runA 为基线，验证 RATIO / SECOND 两种 delta 计算
        String runB = startRun(admin, plan1, parserVer, runA);
        makeDone(Long.parseLong(runB));
        insertMetric(Long.parseLong(runB), "DIGIT_ACC", "0.65000000", "RATIO", 10);
        insertMetric(Long.parseLong(runB), "TIME_100P", "12.50000000", "SECOND", 10);

        HttpResponse<String> detailB = admin.client().get("/v1/eval/runs/" + runB);
        assertEquals(200, detailB.statusCode(), detailB.body());
        JsonNode nodeB = json(detailB);
        assertEquals(runA, nodeB.path("baseline_id").asText());
        assertEquals(0, new BigDecimal("-15.0000").compareTo(
            metric(nodeB, "DIGIT_ACC").path("delta").decimalValue()));
        assertEquals(0, new BigDecimal("2.500").compareTo(
            metric(nodeB, "TIME_100P").path("delta").decimalValue()));
        assertEquals(10, metric(nodeB, "DIGIT_ACC").path("sample_count").asInt());
        assertEquals("RATIO", metric(nodeB, "DIGIT_ACC").path("unit_code").asText());

        // 3) 其他方案的 DONE 运行不能作为本方案基线
        String runOtherPlan = startRun(admin, plan2, parserVer, null);
        makeDone(Long.parseLong(runOtherPlan));
        HttpResponse<String> crossPlan = postStart(admin, plan1, parserVer, runOtherPlan);
        assertEquals(409, crossPlan.statusCode(), crossPlan.body());
        assertEquals("BASELINE_INVALID", json(crossPlan).path("code").asText());

        // 4) 本方案尚未完成的运行不能作为基线
        String runQueued = startRun(admin, plan1, parserVer, null);
        HttpResponse<String> notCompleted = postStart(admin, plan1, parserVer, runQueued);
        assertEquals(409, notCompleted.statusCode(), notCompleted.body());
        assertEquals("BASELINE_NOT_COMPLETED", json(notCompleted).path("code").asText());

        // 5) 不存在的基线视为非法基线
        HttpResponse<String> missingBaseline = postStart(
            admin, plan1, parserVer, "999999999"
        );
        assertEquals(409, missingBaseline.statusCode(), missingBaseline.body());
        assertEquals("BASELINE_INVALID", json(missingBaseline).path("code").asText());

        // 6) parser_ver 不在当前可用范围
        HttpResponse<String> badParser = postStart(admin, plan1, "parser-not-exist", null);
        assertEquals(422, badParser.statusCode(), badParser.body());
        assertEquals("PARSER_VERSION_UNAVAILABLE", json(badParser).path("code").asText());

        // 7) baseline_id 字段必须显式提供，且不允许未知字段
        Map<String, Object> missingField = new LinkedHashMap<>();
        missingField.put("parser_ver", parserVer);
        HttpResponse<String> missingFieldResponse = admin.client().postJson(
            "/v1/eval/plans/" + plan1 + "/runs", missingField
        );
        assertEquals(400, missingFieldResponse.statusCode(), missingFieldResponse.body());

        Map<String, Object> unknownField = new LinkedHashMap<>();
        unknownField.put("parser_ver", parserVer);
        unknownField.put("baseline_id", null);
        unknownField.put("unexpected", 1);
        HttpResponse<String> unknownFieldResponse = admin.client().postJson(
            "/v1/eval/plans/" + plan1 + "/runs", unknownField
        );
        assertEquals(400, unknownFieldResponse.statusCode(), unknownFieldResponse.body());

        // 运行列表只包含本方案运行
        HttpResponse<String> planRuns = admin.client().get("/v1/eval/plans/" + plan1 + "/runs");
        assertEquals(200, planRuns.statusCode(), planRuns.body());
        JsonNode page = json(planRuns);
        assertEquals(3, page.path("total").asInt(), planRuns.body());
    }

    @Test
    void planIsReadOnlyAndNewConditionCreatesNewPlan() {
        TestUser admin = loginAdmin("j10_plan_ro");
        JsonNode options = loadOptions(admin);
        String datasetVer = options.path("dataset_ver").get(0).asText();
        String metricVer = options.path("metric_ver").get(0).asText();
        String scriptVer = options.path("script_ver").get(0).asText();
        String policyId = options.path("policy_id").get(0).asText();

        String plan1 = createPlan(admin, datasetVer, metricVer, scriptVer, policyId);
        Map<String, Object> original = planRow(plan1);

        // 1) 不存在方案修改接口：PATCH 已建方案必须被拒绝，原方案不得改变
        Map<String, Object> changed = new LinkedHashMap<>();
        changed.put("dataset_ver", datasetVer);
        changed.put("metric_ver", "999");
        changed.put("script_ver", scriptVer);
        changed.put("policy_id", policyId);
        HttpResponse<String> patch = admin.client().patchJson(
            "/v1/eval/plans/" + plan1,
            changed
        );
        assertTrue(
            patch.statusCode() == 404 || patch.statusCode() == 405,
            "不存在的方案修改接口应返回 404/405，实际 " + patch.statusCode() + " " + patch.body()
        );
        assertEquals(original, planRow(plan1), "PATCH 后原方案条目不得改变");

        // 2) 试图在新建方案请求中夹带已有 plan_id 也不能覆盖原方案
        Map<String, Object> withPlanId = new LinkedHashMap<>(changed);
        withPlanId.put("metric_ver", metricVer);
        withPlanId.put("plan_id", plan1);
        HttpResponse<String> overwrite = admin.client().postJson(
            "/v1/eval/plans",
            withPlanId
        );
        assertEquals(400, overwrite.statusCode(), overwrite.body());
        assertEquals(original, planRow(plan1), "夹带 plan_id 的请求不得改变原方案");

        // 3) 修改条件/重复提交必须另建新方案：新 plan_id，旧方案条目保持不变
        String planNew = createPlan(admin, datasetVer, metricVer, scriptVer, policyId);
        assertNotEquals(plan1, planNew, "新建方案必须生成新的 plan_id");
        assertEquals(original, planRow(plan1), "新建方案后旧方案条目不得改变");

        HttpResponse<String> list = admin.client().get("/v1/eval/plans?page=1&size=100");
        assertEquals(200, list.statusCode(), list.body());
        JsonNode items = json(list).path("items");
        JsonNode oldPlan = findPlan(items, plan1);
        assertNotNull(oldPlan, "方案列表应仍包含原方案");
        assertEquals(datasetVer, oldPlan.path("dataset_ver").asText());
        assertEquals(metricVer, oldPlan.path("metric_ver").asText());
        assertEquals(scriptVer, oldPlan.path("script_ver").asText());
        assertEquals(policyId, oldPlan.path("policy_id").asText());
        assertNotNull(findPlan(items, planNew), "方案列表应包含新方案");
    }

    @Test
    void rerunDoesNotRewriteHistoricalEvaluation() {
        TestUser admin = loginAdmin("j10_history");
        JsonNode options = loadOptions(admin);
        String datasetVer = options.path("dataset_ver").get(0).asText();
        String metricVer = options.path("metric_ver").get(0).asText();
        String scriptVer = options.path("script_ver").get(0).asText();
        String policyId = options.path("policy_id").get(0).asText();
        String parserVer = options.path("parser_ver").get(0).asText();

        String plan1 = createPlan(admin, datasetVer, metricVer, scriptVer, policyId);
        String runA = startRun(admin, plan1, parserVer, null);
        makeDone(Long.parseLong(runA));
        insertMetric(Long.parseLong(runA), "DIGIT_ACC", "0.80000000", "RATIO", 10);

        String runB = startRun(admin, plan1, parserVer, runA);
        makeDone(Long.parseLong(runB));
        insertMetric(Long.parseLong(runB), "DIGIT_ACC", "0.65000000", "RATIO", 10);
        insertMetric(Long.parseLong(runB), "TIME_100P", "12.50000000", "SECOND", 10);

        // 给历史运行绑定一条固定评测样例，验证后续复跑不改写其 request_no/rev_no
        var caseJob = publishTxtRun(admin, "j10_history_job", "J-10 历史用例正文", false);
        jdbcTemplate.update(
            """
            INSERT INTO eval_case
              (run_id, case_code, job_id, rev_no, verdict, detail)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            Long.parseLong(runB),
            "TXT-TXT-001",
            caseJob.jobId(),
            1,
            "PASS",
            "{\"note\":\"历史结果\"}"
        );

        HttpResponse<String> firstResponse = admin.client().get("/v1/eval/runs/" + runB);
        assertEquals(200, firstResponse.statusCode(), firstResponse.body());
        JsonNode before = json(firstResponse);
        assertEquals(parserVer, before.path("parser_ver").asText());
        assertEquals(runA, before.path("baseline_id").asText());
        assertEquals(1, before.path("cases").size());
        JsonNode beforeCase = before.path("cases").get(0);
        assertEquals("TXT-TXT-001", beforeCase.path("case_code").asText());
        assertEquals(caseJob.requestNo(), beforeCase.path("request_no").asText());
        assertEquals(1, beforeCase.path("rev_no").asInt());
        assertEquals("PASS", beforeCase.path("verdict").asText());
        assertEquals("历史结果", beforeCase.path("detail").path("note").asText());
        assertEquals(0, new BigDecimal("-15.0000").compareTo(
            metric(before, "DIGIT_ACC").path("delta").decimalValue()));

        // 方案 A 再次复跑（runC，使用不同指标），完成后回读 runB
        String runC = startRun(admin, plan1, parserVer, runA);
        makeDone(Long.parseLong(runC));
        insertMetric(Long.parseLong(runC), "DIGIT_ACC", "0.40000000", "RATIO", 10);
        insertMetric(Long.parseLong(runC), "CER_OCR", "0.05000000", "RATIO", 10);

        HttpResponse<String> secondResponse = admin.client().get("/v1/eval/runs/" + runB);
        assertEquals(200, secondResponse.statusCode(), secondResponse.body());
        JsonNode after = json(secondResponse);
        assertEquals(before, after, "后续复跑不得改写历史 Evaluation");
        assertEquals(parserVer, after.path("parser_ver").asText());
        assertEquals(runA, after.path("baseline_id").asText());
        assertEquals(0, new BigDecimal("-15.0000").compareTo(
            metric(after, "DIGIT_ACC").path("delta").decimalValue()));
        JsonNode afterCase = after.path("cases").get(0);
        assertEquals(caseJob.requestNo(), afterCase.path("request_no").asText());
        assertEquals(1, afterCase.path("rev_no").asInt());
    }

    @Test
    void evaluationEndpointsRequireAdminAndAuthentication() {
        TestUser admin = loginAdmin("j10_sec_admin");
        JsonNode options = loadOptions(admin);
        String datasetVer = options.path("dataset_ver").get(0).asText();
        String metricVer = options.path("metric_ver").get(0).asText();
        String scriptVer = options.path("script_ver").get(0).asText();
        String policyId = options.path("policy_id").get(0).asText();
        String parserVer = options.path("parser_ver").get(0).asText();

        String planId = createPlan(admin, datasetVer, metricVer, scriptVer, policyId);
        String runId = startRun(admin, planId, parserVer, null);

        Map<String, Object> planBody = new LinkedHashMap<>();
        planBody.put("dataset_ver", datasetVer);
        planBody.put("metric_ver", metricVer);
        planBody.put("script_ver", scriptVer);
        planBody.put("policy_id", policyId);
        Map<String, Object> startBody = new LinkedHashMap<>();
        startBody.put("parser_ver", parserVer);
        startBody.put("baseline_id", null);

        // 普通 USER：所有评测端点 403
        TestUser normal = registerAndLogin("j10_sec_user");
        assertEquals(403, normal.client().get("/v1/eval/options").statusCode());
        assertEquals(403, normal.client().get("/v1/eval/plans").statusCode());
        assertEquals(403, normal.client().postJson("/v1/eval/plans", planBody).statusCode());
        assertEquals(403, normal.client().get(
            "/v1/eval/plans/" + planId + "/runs").statusCode());
        assertEquals(403, normal.client().postJson(
            "/v1/eval/plans/" + planId + "/runs", startBody).statusCode());
        assertEquals(403, normal.client().get("/v1/eval/runs/" + runId).statusCode());

        // 未登录：所有评测端点 401（先取 CSRF，确保不是 CSRF 403）
        ApiClient anonymous = newClient();
        anonymous.refreshCsrf();
        assertEquals(401, anonymous.get("/v1/eval/options").statusCode());
        assertEquals(401, anonymous.get("/v1/eval/plans").statusCode());
        assertEquals(401, anonymous.postJson("/v1/eval/plans", planBody).statusCode());
        assertEquals(401, anonymous.get(
            "/v1/eval/plans/" + planId + "/runs").statusCode());
        assertEquals(401, anonymous.postJson(
            "/v1/eval/plans/" + planId + "/runs", startBody).statusCode());
        assertEquals(401, anonymous.get("/v1/eval/runs/" + runId).statusCode());
    }

    private JsonNode loadOptions(TestUser admin) {
        HttpResponse<String> response = admin.client().get("/v1/eval/options");
        assertEquals(200, response.statusCode(), response.body());
        return json(response);
    }

    private Map<String, Object> planRow(String planId) {
        return jdbcTemplate.queryForMap(
            """
            SELECT dataset_ver, manifest_key, metric_ver, script_ver, policy_id,
                   CAST(environment AS CHAR) AS environment
            FROM eval_plan WHERE plan_id = ?
            """,
            Long.parseLong(planId)
        );
    }

    private JsonNode findPlan(JsonNode items, String planId) {
        for (JsonNode item : items) {
            if (planId.equals(item.path("plan_id").asText())) {
                return item;
            }
        }
        return null;
    }

    private String createPlan(
        TestUser admin,
        String datasetVer,
        String metricVer,
        String scriptVer,
        String policyId
    ) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("dataset_ver", datasetVer);
        body.put("metric_ver", metricVer);
        body.put("script_ver", scriptVer);
        body.put("policy_id", policyId);
        HttpResponse<String> response = admin.client().postJson("/v1/eval/plans", body);
        assertEquals(201, response.statusCode(), response.body());
        JsonNode json = json(response);
        String planId = json.path("plan_id").asText();
        trackPlan(Long.parseLong(planId));
        return planId;
    }

    private String startRun(
        TestUser admin,
        String planId,
        String parserVer,
        String baselineId
    ) {
        HttpResponse<String> response = postStart(admin, planId, parserVer, baselineId);
        assertEquals(202, response.statusCode(), response.body());
        JsonNode json = json(response);
        assertEquals(planId, json.path("plan_id").asText());
        assertEquals(parserVer, json.path("parser_ver").asText());
        if (baselineId == null) {
            assertTrue(json.path("baseline_id").isNull());
        } else {
            assertEquals(baselineId, json.path("baseline_id").asText());
        }
        return json.path("run_id").asText();
    }

    private HttpResponse<String> postStart(
        TestUser admin,
        String planId,
        String parserVer,
        String baselineId
    ) {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("parser_ver", parserVer);
        body.put("baseline_id", baselineId);
        return admin.client().postJson("/v1/eval/plans/" + planId + "/runs", body);
    }

    private void makeDone(long runId) {
        jdbcTemplate.update(
            """
            UPDATE eval_run
            SET status = 'DONE', finished_at = UTC_TIMESTAMP(3)
            WHERE run_id = ?
            """,
            runId
        );
    }

    private void insertMetric(
        long runId,
        String metricCode,
        String value,
        String unitCode,
        int sampleCount
    ) {
        jdbcTemplate.update(
            """
            INSERT INTO eval_metric
              (run_id, metric_code, metric_value, unit_code, sample_count, evidence)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            runId,
            metricCode,
            new BigDecimal(value),
            unitCode,
            sampleCount,
            "{\"sample_count\":" + sampleCount + "}"
        );
    }

    private JsonNode metric(JsonNode detail, String metricCode) {
        for (JsonNode item : detail.path("metrics")) {
            if (metricCode.equals(item.path("metric_code").asText())) {
                return item;
            }
        }
        throw new AssertionError("响应中缺少指标 " + metricCode + ": " + detail);
    }
}