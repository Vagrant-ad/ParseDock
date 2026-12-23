package org.parsedock.publish;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.Map;

public record CandidateManifest(
    @JsonProperty("request_no") String requestNo,
    @JsonProperty("schema_ver") String schemaVer,
    @JsonProperty("files") Map<String, String> files
) {
}
