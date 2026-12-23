package org.parsedock.publish;

public class CandidateValidationException extends RuntimeException {

    private final String code;

    public CandidateValidationException(String code) {
        super(code, null, false, false);
        this.code = code;
    }

    public String getCode() {
        return code;
    }
}
