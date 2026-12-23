package org.parsedock.result.service;

public class StoredObjectException extends RuntimeException {

    public enum Reason {
        MISSING,
        UNAVAILABLE,
        INTEGRITY
    }

    private final Reason reason;

    public StoredObjectException(Reason reason) {
        super(null, null, false, false);
        this.reason = reason;
    }

    public Reason getReason() {
        return reason;
    }
}
