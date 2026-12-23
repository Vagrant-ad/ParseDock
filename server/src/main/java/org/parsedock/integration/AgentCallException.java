package org.parsedock.integration;

public class AgentCallException extends RuntimeException {

    private final int status;
    private final String code;
    private final boolean retryable;
    private final String requestNo;

    public AgentCallException(
        int status,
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

    public int getStatus() {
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
