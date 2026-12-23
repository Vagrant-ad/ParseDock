package org.parsedock.result.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import org.parsedock.security.AccessLevel;

import java.time.Instant;

public record RevisionResponse(
    @JsonProperty("rev_no") int revNo,
    @JsonProperty("published_at") Instant publishedAt,
    @JsonProperty("page_count") Integer pageCount,
    @JsonProperty("restored_from") Integer restoredFrom,
    @JsonProperty("access_level") AccessLevel accessLevel
) {
}
