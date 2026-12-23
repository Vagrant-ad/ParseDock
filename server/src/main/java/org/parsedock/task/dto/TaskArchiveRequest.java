package org.parsedock.task.dto;

import jakarta.validation.constraints.NotNull;

public record TaskArchiveRequest(@NotNull Boolean archived) {
}
