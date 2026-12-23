package org.parsedock.integration;

import com.fasterxml.jackson.annotation.JsonProperty;

public record WorkerStartResult(
    @JsonProperty("request_no") String requestNo,
    String state
) {
}
