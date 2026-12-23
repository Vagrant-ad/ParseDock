package org.parsedock.result.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.time.Instant;

public record RevisionResponse(
    @JsonProperty("rev_no") int revNo,
    @JsonProperty("published_at") Instant publishedAt,
    @JsonProperty("restored_from") Integer restoredFrom
) {
}
