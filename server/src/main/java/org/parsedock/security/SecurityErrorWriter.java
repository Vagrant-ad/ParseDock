package org.parsedock.security;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.parsedock.common.api.ErrorResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

@Component
public class SecurityErrorWriter {

    private final ObjectMapper objectMapper;

    public SecurityErrorWriter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public void writeUnauthorized(
        HttpServletRequest request,
        HttpServletResponse response,
        AuthenticationException exception
    ) throws IOException {
        write(
            request,
            response,
            HttpStatus.UNAUTHORIZED,
            "UNAUTHORIZED",
            "请先登录",
            false
        );
    }

    public void writeForbidden(
        HttpServletRequest request,
        HttpServletResponse response,
        AccessDeniedException exception
    ) throws IOException {
        boolean csrfFailure = exception instanceof CsrfException;

        write(
            request,
            response,
            HttpStatus.FORBIDDEN,
            csrfFailure ? "CSRF_INVALID" : "FORBIDDEN",
            csrfFailure ? "CSRF 令牌无效或缺失" : "无权执行此操作",
            false
        );
    }

    private void write(
        HttpServletRequest request,
        HttpServletResponse response,
        HttpStatus status,
        String code,
        String message,
        boolean retryable
    ) throws IOException {
        response.setStatus(status.value());
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);

        ErrorResponse error = new ErrorResponse(
            resolveRequestNo(request),
            code,
            message,
            retryable
        );

        objectMapper.writeValue(response.getWriter(), error);
    }

    private String resolveRequestNo(HttpServletRequest request) {
        Object requestNo = request.getAttribute("parsedock.request_no");
        if (requestNo != null && StringUtils.hasText(requestNo.toString())) {
            return requestNo.toString();
        }

        String idempotencyKey = request.getHeader("Idempotency-Key");
        return StringUtils.hasText(idempotencyKey) ? idempotencyKey : null;
    }
}
