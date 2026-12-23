package org.parsedock.integration;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;

public record WorkerSnapshot(
    String state,
    int progress,
    List<AgentStep> steps,
    @JsonProperty("error_code") String errorCode
) {
}
