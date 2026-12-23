package org.parsedock.file.dto;

import jakarta.validation.constraints.NotNull;

public record ArchiveRequest(@NotNull Boolean archived) {
}
