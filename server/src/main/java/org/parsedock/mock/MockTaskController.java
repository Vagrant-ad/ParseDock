package org.parsedock.mock;

import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.regex.Pattern;

@RestController
@RequestMapping("/v1")
@Profile("mock")
public class MockTaskController {

    private static final Pattern IDEMPOTENCY_KEY_PATTERN =
        Pattern.compile("^[A-Za-z0-9_-]{1,64}$");

    private final MockTaskStore mockTaskStore;
    private final MockSession mockSession;

    public MockTaskController(
        MockTaskStore mockTaskStore,
        MockSession mockSession
    ) {
        this.mockTaskStore = mockTaskStore;
        this.mockSession = mockSession;
    }

    @PostMapping("/tasks")
    public ResponseEntity<RunResponse> createTask(
        @RequestHeader("Idempotency-Key") String idempotencyKey,
        @Valid @RequestBody CreateTaskRequest request,
        HttpSession session
    ) {
        UserResponse user = mockSession.requireUser(session);

        if (!IDEMPOTENCY_KEY_PATTERN.matcher(idempotencyKey).matches()) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_IDEMPOTENCY_KEY",
                "Idempotency-Key 格式无效",
                false
            );
        }

        MockTaskStore.CreateTaskResult result =
            mockTaskStore.createTask(
                user.userId(),
                idempotencyKey,
                request
            );

        HttpStatus status = result.created()
            ? HttpStatus.ACCEPTED
            : HttpStatus.OK;

        return ResponseEntity.status(status).body(result.run());
    }

    @GetMapping("/tasks")
    public PageResponse<RunResponse> tasks(
        @RequestParam(name = "status", required = false)
        String status,
        @RequestParam(name = "request_no", required = false)
        String requestNo,
        @RequestParam(name = "file_id", required = false)
        String fileId,
        @RequestParam(name = "archived", required = false)
        Boolean archived,
        @RequestParam(name = "page", defaultValue = "1")
        int page,
        @RequestParam(name = "size", defaultValue = "20")
        int size,
        HttpSession session
    ) {
        UserResponse user = mockSession.requireUser(session);
        return mockTaskStore.listTasks(
            user.userId(),
            status,
            requestNo,
            fileId,
            archived,
            page,
            size
        );
    }
}
