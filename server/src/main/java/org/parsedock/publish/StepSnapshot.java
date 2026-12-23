package org.parsedock.publish;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import org.parsedock.integration.AgentStep;

public record StepSnapshot(
    @JsonProperty("snapshot_ver") String snapshotVer,
    @JsonProperty("request_no") String requestNo,
    @JsonProperty("schema_ver") String schemaVer,
    @JsonProperty("parser_ver") String parserVer,
    @JsonProperty("template_ver") String templateVer,
    @JsonProperty("rule_ver") String ruleVer,
    @JsonProperty("step") AgentStep step,
    @JsonProperty("document_before") Integer documentBefore,
    @JsonProperty("document_after") Integer documentAfter,
    @JsonProperty("input") JsonNode input
) {
}
