package org.parsedock.security;

import com.fasterxml.jackson.annotation.JsonValue;

public enum AccessLevel {
    FULL("full"),
    LOCATION("location"),
    DENIED("denied");

    private final String value;

    AccessLevel(String value) {
        this.value = value;
    }

    @JsonValue
    public String value() {
        return value;
    }
}
