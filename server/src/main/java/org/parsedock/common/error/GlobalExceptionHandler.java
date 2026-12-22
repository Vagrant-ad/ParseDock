package org.parsedock.common.error;

import jakarta.validation.ConstraintViolationException;
import org.parsedock.common.api.ErrorResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.validation.FieldError;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
public class GlobalExceptionHandler {

    private static final Logger log =
        LoggerFactory.getLogger(GlobalExceptionHandler.class);

    @ExceptionHandler(ApiException.class)
    public ResponseEntity<ErrorResponse> handleApiException(ApiException ex) {
        return build(
            ex.getStatus(),
            ex.getRequestNo(),
            ex.getCode(),
            ex.getMessage(),
            ex.isRetryable()
        );
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ErrorResponse> handleValidation(
        MethodArgumentNotValidException ex
    ) {
        FieldError error = ex.getBindingResult().getFieldErrors().stream()
            .findFirst()
            .orElse(null);

        String message = error == null
            ? "请求参数无效"
            : error.getDefaultMessage();

        return build(
            HttpStatus.BAD_REQUEST,
            null,
            "VALIDATION_FAILED",
            message,
            false
        );
    }

    @ExceptionHandler(ConstraintViolationException.class)
    public ResponseEntity<ErrorResponse> handleConstraintViolation(
        ConstraintViolationException ex
    ) {
        String message = ex.getConstraintViolations().stream()
            .findFirst()
            .map(v -> v.getMessage())
            .orElse("请求参数无效");

        return build(
            HttpStatus.BAD_REQUEST,
            null,
            "VALIDATION_FAILED",
            message,
            false
        );
    }

    @ExceptionHandler({
        HttpMessageNotReadableException.class,
        ServletRequestBindingException.class,
        MethodArgumentTypeMismatchException.class,
        IllegalArgumentException.class
    })
    public ResponseEntity<ErrorResponse> handleBadRequest(Exception ex) {
        return build(
            HttpStatus.BAD_REQUEST,
            null,
            "INVALID_REQUEST",
            "请求参数或请求体格式无效",
            false
        );
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<ErrorResponse> handleUploadTooLarge(
        MaxUploadSizeExceededException ex
    ) {
        return build(
            HttpStatus.PAYLOAD_TOO_LARGE,
            null,
            "PAYLOAD_TOO_LARGE",
            "上传文件超过允许大小",
            false
        );
    }

    @ExceptionHandler(HttpMediaTypeNotSupportedException.class)
    public ResponseEntity<ErrorResponse> handleUnsupportedMediaType(
        HttpMediaTypeNotSupportedException ex
    ) {
        return build(
            HttpStatus.UNSUPPORTED_MEDIA_TYPE,
            null,
            "UNSUPPORTED_MEDIA_TYPE",
            "不支持的内容类型",
            false
        );
    }

    @ExceptionHandler(AuthenticationException.class)
    public ResponseEntity<ErrorResponse> handleUnauthorized(
        AuthenticationException ex
    ) {
        return build(
            HttpStatus.UNAUTHORIZED,
            null,
            "UNAUTHORIZED",
            "请先登录",
            false
        );
    }

    @ExceptionHandler(AccessDeniedException.class)
    public ResponseEntity<ErrorResponse> handleForbidden(
        AccessDeniedException ex
    ) {
        return build(
            HttpStatus.FORBIDDEN,
            null,
            "FORBIDDEN",
            "无权执行此操作",
            false
        );
    }

    @ExceptionHandler({
        NoHandlerFoundException.class,
        NoResourceFoundException.class
    })
    public ResponseEntity<ErrorResponse> handleNotFound(Exception ex) {
        return build(
            HttpStatus.NOT_FOUND,
            null,
            "NOT_FOUND",
            "请求的资源不存在",
            false
        );
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorResponse> handleUnexpected(Exception ex) {
        log.error("Unhandled server exception", ex);
        return build(
            HttpStatus.INTERNAL_SERVER_ERROR,
            null,
            "INTERNAL_ERROR",
            "服务器内部错误",
            false
        );
    }

    private ResponseEntity<ErrorResponse> build(
        HttpStatus status,
        String requestNo,
        String code,
        String message,
        boolean retryable
    ) {
        return ResponseEntity.status(status).body(
            new ErrorResponse(requestNo, code, message, retryable)
        );
    }
}
