package org.parsedock.integration;

import com.fasterxml.jackson.annotation.JsonProperty;

public record ProbeResult(
    @JsonProperty("format_code") String formatCode,
    @JsonProperty("route_code") String routeCode
) {
}
