package org.parsedock.integration;

import com.fasterxml.jackson.annotation.JsonProperty;

public record InternalMeta(
    @JsonProperty("schema_ver") String schemaVer,
    @JsonProperty("config") RouteConfig config,
    @JsonProperty("request_no") String requestNo,
    @JsonProperty("model_mode") String modelMode,
    @JsonProperty("model_ver") String modelVer,
    @JsonProperty("policy_id") String policyId,
    @JsonProperty("parser_ver") String parserVer,
    @JsonProperty("template_ver") String templateVer,
    @JsonProperty("max_attempts") int maxAttempts
) {

    public record RouteConfig(
        @JsonProperty("route") String route
    ) {
    }
}
