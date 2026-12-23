package org.parsedock.integration;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;

import java.time.Instant;

public record AgentStep(
    @JsonProperty("step_no") int stepNo,
    int attempt,
    @JsonProperty("step_code") String stepCode,
    String outcome,
    @JsonProperty("before_value") JsonNode beforeValue,
    @JsonProperty("after_value") JsonNode afterValue,
    String reason,
    @JsonProperty("can_restore") boolean canRestore,
    @JsonProperty("call_kind") String callKind,
    @JsonProperty("started_at") Instant startedAt,
    @JsonProperty("ended_at") Instant endedAt
) {
}
