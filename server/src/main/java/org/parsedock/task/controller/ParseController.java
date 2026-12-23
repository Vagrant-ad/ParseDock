package org.parsedock.task.controller;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.security.AppUserPrincipal;
import org.parsedock.task.dto.CreateTaskRequest;
import org.parsedock.task.dto.RunResponse;
import org.parsedock.task.service.TaskService;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.util.Set;

@RestController
@RequestMapping("/v1")
@Profile("!mock")
public class ParseController {

    private static final java.util.regex.Pattern IDEMPOTENCY_KEY_PATTERN =
        java.util.regex.Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    private static final Set<String> ROUTES =
        Set.of("AUTO", "TEXT", "OCR", "MIXED", "NATIVE");

    private final TaskService taskService;
    private final ObjectMapper objectMapper;

    public ParseController(
        TaskService taskService,
        ObjectMapper objectMapper
    ) {
        this.taskService = taskService;
        this.objectMapper = objectMapper;
    }

    @PostMapping(
        value = "/parse",
        consumes = MediaType.MULTIPART_FORM_DATA_VALUE
    )
    public ResponseEntity<RunResponse> parse(
        @RequestHeader("Idempotency-Key") String idempotencyKey,
        @RequestPart("file") MultipartFile file,
        @RequestParam("schema") String schema,
        @RequestParam("config") String config,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        validateIdempotencyKey(idempotencyKey);
        validateSchema(schema);

        CreateTaskRequest.Config parsedConfig = parseConfig(config);
        String route = parsedConfig.route();

        TaskService.CreateResult result = taskService.parseOneStep(
            principal.userId(),
            idempotencyKey,
            file,
            schema,
            route
        );

        HttpStatus status = result.created()
            ? HttpStatus.ACCEPTED
            : HttpStatus.OK;

        return ResponseEntity.status(status).body(result.run());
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

    private void validateSchema(String schema) {
        if (!"1.0".equals(schema)) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "VALIDATION_FAILED",
                "schema 必须为 1.0",
                false
            );
        }
    }

    private CreateTaskRequest.Config parseConfig(String config) {
        try {
            CreateTaskRequest.Config parsed = objectMapper
                .readerFor(CreateTaskRequest.Config.class)
                .with(
                    DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES
                )
                .readValue(config);

            if (parsed.route() == null
                || !ROUTES.contains(parsed.route())) {
                throw new IllegalArgumentException("Invalid route");
            }
            return parsed;
        } catch (JsonProcessingException | IllegalArgumentException ex) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_REQUEST",
                "config 必须是仅含 route 的合法 JSON",
                false
            );
        }
    }
}
