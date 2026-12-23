package org.parsedock.governance.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;

public record ManifestResponse(
    String name,
    String api,
    @JsonProperty("schema_ver") String schemaVer,
    String health,
    List<String> handoffs
) {
}
