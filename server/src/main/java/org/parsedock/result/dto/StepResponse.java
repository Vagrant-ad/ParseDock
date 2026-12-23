package org.parsedock.result.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;

import java.time.Instant;

public record StepResponse(
    @JsonProperty("step_no") int stepNo,
    @JsonProperty("attempt") int attempt,
    @JsonProperty("step_code") String stepCode,
    @JsonProperty("outcome") String outcome,
    @JsonProperty("before_value") JsonNode beforeValue,
    @JsonProperty("after_value") JsonNode afterValue,
    @JsonProperty("reason") String reason,
    @JsonProperty("can_restore") boolean canRestore,
    @JsonProperty("call_kind") String callKind,
    @JsonProperty("started_at") Instant startedAt,
    @JsonProperty("ended_at") Instant endedAt
) {
}
