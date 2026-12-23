package org.parsedock.evaluation.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;

public record PlanResponse(
    @JsonProperty("dataset_ver") String datasetVer,
    @JsonProperty("metric_ver") String metricVer,
    @JsonProperty("script_ver") String scriptVer,
    @JsonProperty("policy_id") String policyId,
    @JsonProperty("plan_id") String planId,
    JsonNode environment
) {
}
