package org.parsedock.task.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

public record CreateTaskRequest(
    @JsonProperty("file_id")
    @NotNull
    @Pattern(regexp = "^[1-9][0-9]*$")
    String fileId,

    @JsonProperty("schema_ver")
    @NotNull
    @Pattern(regexp = "1\\.0")
    String schemaVer,

    @NotNull
    @Valid
    Config config
) {
    public record Config(
        @NotNull
        @Pattern(regexp = "AUTO|TEXT|OCR|MIXED|NATIVE")
        String route
    ) {
    }
}
