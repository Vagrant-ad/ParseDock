package org.parsedock.result.dto;

import org.springframework.http.MediaType;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;

public record ResultDownload(
    String fileName,
    MediaType mediaType,
    long contentLength,
    boolean inline,
    BodyWriter writer,
    Path cleanupPath
) {

    public static ResultDownload bytes(
        String fileName,
        MediaType mediaType,
        boolean inline,
        byte[] content
    ) {
        return new ResultDownload(
            fileName,
            mediaType,
            content.length,
            inline,
            output -> output.write(content),
            null
        );
    }

    public static ResultDownload file(
        String fileName,
        MediaType mediaType,
        Path path
    ) {
        long length;
        try {
            length = Files.size(path);
            path.toFile().deleteOnExit();
        } catch (IOException ex) {
            cleanupPath(path);
            throw new IllegalStateException("Cannot size export file", ex);
        }
        return new ResultDownload(
            fileName,
            mediaType,
            length,
            false,
            output -> {
                try (InputStream input = Files.newInputStream(path)) {
                    input.transferTo(output);
                }
            },
            path
        );
    }

    public void cleanup() {
        cleanupPath(cleanupPath);
    }

    private static void cleanupPath(Path path) {
        if (path == null) {
            return;
        }
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // 临时导出文件清理失败不影响已经结束的响应
        }
    }

    @FunctionalInterface
    public interface BodyWriter {
        void writeTo(OutputStream output) throws IOException;
    }
}
