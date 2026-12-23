package org.parsedock.integration;

import java.nio.file.Path;

public record BundleDownload(
    Path file,
    long sizeBytes
) {
}
