package org.parsedock.governance.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.Instant;

public record PolicyCreatedResponse(
    @JsonProperty("policy_id") String policyId,
    @JsonProperty("effective_at") Instant effectiveAt
) {
}
