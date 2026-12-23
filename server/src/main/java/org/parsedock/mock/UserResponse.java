package org.parsedock.mock;

import com.fasterxml.jackson.annotation.JsonProperty;

public record UserResponse(
    @JsonProperty("user_id") String userId,
    String username,
    String role
) {
}
