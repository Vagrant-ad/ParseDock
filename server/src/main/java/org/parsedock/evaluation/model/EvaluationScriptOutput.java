package org.parsedock.evaluation.model;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;

import java.math.BigDecimal;
import java.util.List;

public record EvaluationScriptOutput(
    @JsonProperty("run_id") String runId,
    @JsonProperty("plan_id") String planId,
    @JsonProperty("parser_ver") String parserVer,
    @JsonProperty("baseline_id") String baselineId,
    String status,
    @JsonProperty("failure_reason") String failureReason,
    List<Metric> metrics,
    List<Case> cases
) {

    public record Metric(
        @JsonProperty("metric_code") String metricCode,
        @JsonProperty("metric_value") BigDecimal metricValue,
        @JsonProperty("unit_code") String unitCode,
        @JsonProperty("sample_count") Integer sampleCount,
        JsonNode evidence,
        BigDecimal delta
    ) {
    }

    public record Case(
        @JsonProperty("case_code") String caseCode,
        @JsonProperty("request_no") String requestNo,
        @JsonProperty("rev_no") Integer revNo,
        String verdict,
        JsonNode detail
    ) {
    }
}
