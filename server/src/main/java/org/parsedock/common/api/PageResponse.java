package org.parsedock.common.api;

import java.util.List;

public record PageResponse<T>(List<T> items, long total) {

    public PageResponse {
        items = List.copyOf(items);
    }
}
