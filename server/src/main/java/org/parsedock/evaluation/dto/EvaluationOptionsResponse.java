package org.parsedock.evaluation.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;

public record EvaluationOptionsResponse(
    @JsonProperty("dataset_ver") List<String> datasetVer,
    @JsonProperty("metric_ver") List<String> metricVer,
    @JsonProperty("script_ver") List<String> scriptVer,
    @JsonProperty("policy_id") List<String> policyId,
    @JsonProperty("parser_ver") List<String> parserVer
) {
}
