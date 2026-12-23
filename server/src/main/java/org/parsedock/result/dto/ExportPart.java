package org.parsedock.result.dto;

import org.parsedock.common.error.ApiException;
import org.springframework.http.HttpStatus;

import java.util.Locale;

public enum ExportPart {
    ZIP("zip"),
    IR("ir"),
    BODY("body"),
    ASSETS("assets"),
    QUALITY("quality"),
    STEPS("steps"),
    MANIFEST("manifest");

    private final String value;

    ExportPart(String value) {
        this.value = value;
    }

    public String value() {
        return value;
    }

    public static ExportPart parse(String raw) {
        String value = raw == null
            ? ""
            : raw.trim().toLowerCase(Locale.ROOT);
        for (ExportPart part : values()) {
            if (part.value.equals(value)) {
                return part;
            }
        }
        throw new ApiException(
            HttpStatus.BAD_REQUEST,
            "INVALID_EXPORT_PART",
            "part 必须是 zip、ir、body、assets、quality、steps 或 manifest",
            false
        );
    }
}
