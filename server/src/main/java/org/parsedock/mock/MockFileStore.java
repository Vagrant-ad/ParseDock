package org.parsedock.mock;

import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.atomic.AtomicLong;

@Component
@Profile("mock")
public class MockFileStore {

    private static final Map<String, String> FORMAT_BY_EXTENSION = Map.ofEntries(
        Map.entry("pdf", "PDF"),
        Map.entry("docx", "DOCX"),
        Map.entry("doc", "DOC"),
        Map.entry("pptx", "PPTX"),
        Map.entry("ppt", "PPT"),
        Map.entry("xlsx", "XLSX"),
        Map.entry("xls", "XLS"),
        Map.entry("csv", "CSV"),
        Map.entry("html", "HTML"),
        Map.entry("htm", "HTML"),
        Map.entry("txt", "TXT"),
        Map.entry("md", "MD"),
        Map.entry("png", "PNG"),
        Map.entry("jpg", "JPEG"),
        Map.entry("jpeg", "JPEG"),
        Map.entry("tif", "TIFF"),
        Map.entry("tiff", "TIFF"),
        Map.entry("bmp", "BMP"),
        Map.entry("webp", "WEBP")
    );

    private final ConcurrentMap<String, StoredFile> files =
        new ConcurrentHashMap<>();
    private final AtomicLong fileIdSequence = new AtomicLong(2000);

    public FileInfoResponse storeFile(
        String ownerId,
        String originalFilename,
        long sizeBytes
    ) {
        if (sizeBytes <= 0) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "EMPTY_FILE",
                "上传文件内容为空",
                false
            );
        }

        String fileName = requireFileName(originalFilename);
        String formatCode = detectFormat(fileName);
        String fileId = String.valueOf(fileIdSequence.incrementAndGet());

        StoredFile file = new StoredFile(
            fileId,
            ownerId,
            fileName,
            formatCode,
            "AUTO",
            sizeBytes,
            false
        );
        files.put(fileId, file);
        return file.toResponse();
    }

    public PageResponse<FileInfoResponse> listFiles(
        String ownerId,
        Boolean archived,
        int page,
        int size
    ) {
        validatePagination(page, size);

        List<FileInfoResponse> items = files.values().stream()
            .filter(file -> file.ownerId().equals(ownerId))
            .filter(file ->
                archived == null || archived.equals(file.archived())
            )
            .sorted(Comparator.comparingLong(
                (StoredFile file) -> Long.parseLong(file.fileId())
            ).reversed())
            .map(StoredFile::toResponse)
            .toList();

        int fromIndex = (page - 1) * size;
        if (fromIndex >= items.size()) {
            return new PageResponse<>(List.of(), items.size());
        }

        int toIndex = Math.min(fromIndex + size, items.size());
        return new PageResponse<>(
            items.subList(fromIndex, toIndex),
            items.size()
        );
    }

    public FileInfoResponse requireOwnedFile(
        String ownerId,
        String fileId
    ) {
        StoredFile file = files.get(fileId);
        if (file == null || !file.ownerId().equals(ownerId)) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "FILE_NOT_FOUND",
                "文件不存在",
                false
            );
        }
        return file.toResponse();
    }

    private String requireFileName(String originalFilename) {
        if (originalFilename == null || originalFilename.isBlank()) {
            throw new ApiException(
                HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                "UNSUPPORTED_FORMAT",
                "无法识别文件格式",
                false
            );
        }
        return originalFilename;
    }

    private String detectFormat(String fileName) {
        int dotIndex = fileName.lastIndexOf('.');
        if (dotIndex < 0 || dotIndex == fileName.length() - 1) {
            throw new ApiException(
                HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                "UNSUPPORTED_FORMAT",
                "无法识别文件格式",
                false
            );
        }

        String extension = fileName
            .substring(dotIndex + 1)
            .toLowerCase(Locale.ROOT);
        String format = FORMAT_BY_EXTENSION.get(extension);

        if (format == null) {
            throw new ApiException(
                HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                "UNSUPPORTED_FORMAT",
                "不支持的文件格式",
                false
            );
        }
        return format;
    }

    private void validatePagination(int page, int size) {
        if (page < 1 || size < 1 || size > 100) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_PAGINATION",
                "分页参数 page 必须大于等于 1，size 必须在 1 到 100 之间",
                false
            );
        }
    }

    private record StoredFile(
        String fileId,
        String ownerId,
        String fileName,
        String formatCode,
        String routeCode,
        long sizeBytes,
        boolean archived
    ) {
        private FileInfoResponse toResponse() {
            return new FileInfoResponse(
                fileId,
                fileName,
                formatCode,
                routeCode,
                sizeBytes,
                archived
            );
        }
    }
}
