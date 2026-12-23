package org.parsedock.file.dto;

import java.io.InputStream;

public record FileDownload(
    InputStream inputStream,
    String fileName,
    long sizeBytes
) {
}
