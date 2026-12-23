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
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * J-10 评测方案与基线隔离。
 *
 * 覆盖：评测选项/方案创建（真实 evaluation 资料校验与清单快照）、评测运行启动、
 * 基线 delta 计算（RATIO 百分点与 SECOND）、跨方案基线/未完成基线拒绝、
 * 缺少 baseline_id 字段/未知字段校验以及非管理员访问拒绝。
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
        assertEquals("0.1.0", datasetVer);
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