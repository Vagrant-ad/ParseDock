package org.parsedock.common.error;

import org.springframework.http.HttpStatus;

public class ApiException extends RuntimeException {

    private final HttpStatus status;
    private final String code;
    private final boolean retryable;
    private final String requestNo;

    public ApiException(
        HttpStatus status,
        String code,
        String message,
        boolean retryable
    ) {
        this(status, code, message, retryable, null);
    }

    public ApiException(
        HttpStatus status,
        String code,
        String message,
        boolean retryable,
        String requestNo
    ) {
        super(message);
        this.status = status;
        this.code = code;
        this.retryable = retryable;
        this.requestNo = requestNo;
    }

    public HttpStatus getStatus() {
        return status;
    }

    public String getCode() {
        return code;
    }

    public boolean isRetryable() {
        return retryable;
    }

    public String getRequestNo() {
        return requestNo;
    }
}
