package org.parsedock.auth.dto;

import jakarta.validation.constraints.NotNull;

public record SetEnabledRequest(
    @NotNull Boolean enabled
) {
}
