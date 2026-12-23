package org.parsedock.governance.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.Instant;

public record RuntimeResponse(
    boolean registered,
    boolean healthy,
    @JsonProperty("policy_id") String policyId,
    @JsonProperty("model_mode") String modelMode,
    @JsonProperty("model_ver") String modelVer,
    @JsonProperty("effective_at") Instant effectiveAt,
    @JsonProperty("request_no") String requestNo,
    Counts counts
) {

    public record Counts(
        @JsonProperty("OCR_LOCAL") long ocrLocal,
        @JsonProperty("LLM_LOCAL") long llmLocal,
        @JsonProperty("EXTERNAL") long external,
        @JsonProperty("BLOCKED") long blocked
    ) {
    }
}
