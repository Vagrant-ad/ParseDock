package org.parsedock.auth.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public record AccountResponse(
    @JsonProperty("user_id") String userId,
    String username,
    String role,
    boolean enabled
) {
}
