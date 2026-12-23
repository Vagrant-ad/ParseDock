package org.parsedock.task.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import org.parsedock.security.AccessLevel;

public record RunResponse(
    String requestNo,
    @JsonProperty("task_id") String taskId,
    @JsonProperty("file_id") String fileId,
    @JsonProperty("rev_no") Integer revNo,
    String status,
    Integer progress,
    @JsonProperty("error_code") String errorCode,
    boolean archived,
    @JsonProperty("access_level") AccessLevel accessLevel
) {
}
