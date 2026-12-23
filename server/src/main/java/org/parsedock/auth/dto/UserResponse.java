package org.parsedock.auth.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public record UserResponse(
    @JsonProperty("user_id") String userId,
    String username,
    String role
) {
}
