package org.parsedock.auth.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CredentialsRequest(
    @NotBlank
    @Size(max = 64)
    String username,

    @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
    @NotBlank
    String password
) {
}
