package org.parsedock.common.api;

import com.fasterxml.jackson.annotation.JsonProperty;

public record ErrorResponse(
    @JsonProperty("request_no") String requestNo,
    String code,
    String message,
    boolean retryable
) {
}
