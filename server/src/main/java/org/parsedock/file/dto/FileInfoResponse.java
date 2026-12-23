package org.parsedock.file.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public record FileInfoResponse(
    @JsonProperty("file_id") String fileId,
    @JsonProperty("file_name") String fileName,
    @JsonProperty("format_code") String formatCode,
    @JsonProperty("route_code") String routeCode,
    @JsonProperty("size_bytes") long sizeBytes,
    boolean archived
) {
}
