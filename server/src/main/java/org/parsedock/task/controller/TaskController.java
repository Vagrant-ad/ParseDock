package org.parsedock.task.controller;

import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.parsedock.security.AppUserPrincipal;
import org.parsedock.task.dto.CreateTaskRequest;
import org.parsedock.task.dto.ReparseRequest;
import org.parsedock.task.dto.RunResponse;
import org.parsedock.task.dto.TaskArchiveRequest;
import org.parsedock.task.dto.TaskArchiveResponse;
import org.parsedock.task.service.TaskService;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequestMapping("/v1/tasks")
@Profile("!mock")
public class TaskController {

    private static final java.util.regex.Pattern IDEMPOTENCY_KEY_PATTERN =
        java.util.regex.Pattern.compile("^[A-Za-z0-9_-]{1,64}$");

    private final TaskService taskService;

    public TaskController(TaskService taskService) {
        this.taskService = taskService;
    }

    @PostMapping
    public ResponseEntity<RunResponse> createTask(
        @RequestHeader("Idempotency-Key") String idempotencyKey,
        @Valid @RequestBody CreateTaskRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        validateIdempotencyKey(idempotencyKey);

        TaskService.CreateResult result = taskService.createTask(
            principal.userId(),
            idempotencyKey,
            request
        );

        HttpStatus status = result.created()
            ? HttpStatus.ACCEPTED
            : HttpStatus.OK;
        return ResponseEntity.status(status).body(result.run());
    }

    @GetMapping
    public PageResponse<RunResponse> tasks(
        @RequestParam(name = "status", required = false)
        String status,
        @RequestParam(name = "request_no", required = false)
        String requestNo,
        @RequestParam(name = "file_id", required = false)
        @Pattern(regexp = "^[1-9][0-9]*$")
        String fileId,
        @RequestParam(name = "archived", required = false)
        Boolean archived,
        @RequestParam(name = "page", defaultValue = "1")
        int page,
        @RequestParam(name = "size", defaultValue = "20")
        int size,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return taskService.listTasks(
            principal.userId(),
            status,
            requestNo,
            fileId,
            archived,
            page,
            size
        );
    }

    @PatchMapping("/{id}")
    public TaskArchiveResponse setArchived(
        @PathVariable("id")
        @Pattern(regexp = "^[1-9][0-9]*$")
        String taskId,
        @Valid @RequestBody TaskArchiveRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return taskService.setArchived(
            principal.userId(),
            Long.parseLong(taskId),
            Boolean.TRUE.equals(request.archived())
        );
    }

    @PostMapping("/{id}/runs")
    public ResponseEntity<RunResponse> reparse(
        @PathVariable("id")
        @Pattern(regexp = "^[1-9][0-9]*$")
        String taskId,
        @RequestHeader("Idempotency-Key") String idempotencyKey,
        @Valid @RequestBody ReparseRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        validateIdempotencyKey(idempotencyKey);

        TaskService.CreateResult result = taskService.reparse(
            principal.userId(),
            Long.parseLong(taskId),
            idempotencyKey,
            request
        );

        HttpStatus status = result.created()
            ? HttpStatus.ACCEPTED
            : HttpStatus.OK;
        return ResponseEntity.status(status).body(result.run());
    }

    @GetMapping("/{id}/runs")
    public PageResponse<RunResponse> history(
        @PathVariable("id")
        @Pattern(regexp = "^[1-9][0-9]*$")
        String taskId,
        @RequestParam(name = "status", required = false)
        String status,
        @RequestParam(name = "request_no", required = false)
        String requestNo,
        @RequestParam(name = "file_id", required = false)
        @Pattern(regexp = "^[1-9][0-9]*$")
        String fileId,
        @RequestParam(name = "archived", required = false)
        Boolean archived,
        @RequestParam(name = "page", defaultValue = "1")
        int page,
        @RequestParam(name = "size", defaultValue = "20")
        int size,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return taskService.history(
            principal.userId(),
            Long.parseLong(taskId),
            status,
            requestNo,
            fileId,
            archived,
            page,
            size
        );
    }

    private void validateIdempotencyKey(String value) {
        if (!IDEMPOTENCY_KEY_PATTERN.matcher(value).matches()) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_IDEMPOTENCY_KEY",
                "Idempotency-Key 格式无效",
                false
            );
        }
    }
}
