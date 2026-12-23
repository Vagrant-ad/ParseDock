package org.parsedock.task.dto;

import com.fasterxml.jackson.annotation.JsonProperty;

public record RunResponse(
    String requestNo,
    @JsonProperty("task_id") String taskId,
    @JsonProperty("file_id") String fileId,
    @JsonProperty("rev_no") Integer revNo,
    String status,
    Integer progress,
    @JsonProperty("error_code") String errorCode,
    boolean archived
) {
}
