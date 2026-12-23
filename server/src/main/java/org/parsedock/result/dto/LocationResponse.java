package org.parsedock.result.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;

public record LocationResponse(
    @JsonProperty("request_no") String requestNo,
    @JsonProperty("rev_no") int revNo,
    @JsonProperty("locations") List<Location> locations
) {

    public record Location(
        @JsonProperty("rule_code") String ruleCode,
        @JsonProperty("anchors")
        List<ResultDocumentResponse.Anchor> anchors
    ) {
    }
}
