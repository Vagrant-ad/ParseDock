package org.parsedock.integration;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;

public record ReplayDiff(
    @JsonProperty("step_no") int stepNo,
    JsonNode original,
    JsonNode replayed,
    boolean changed
) {
}
