package org.parsedock.evaluation.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public record EvalRunResponse(
    @JsonProperty("run_id") String runId,
    @JsonProperty("plan_id") String planId,
    @JsonProperty("parser_ver") String parserVer,
    @JsonProperty("baseline_id") String baselineId,
    String status
) {
}
