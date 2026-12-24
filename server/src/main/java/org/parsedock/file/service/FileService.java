package org.parsedock.file.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.parsedock.file.dto.ArchiveResponse;
import org.parsedock.file.dto.FileDownload;
import org.parsedock.file.dto.FileInfoResponse;
import org.parsedock.file.entity.SourceFileEntity;
import org.parsedock.file.mapper.SourceFileMapper;
import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.file.validation.FileSignatureValidator;
import org.parsedock.governance.ReadinessGuard;
import org.parsedock.integration.AgentClient;
import org.parsedock.integration.ProbeResult;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

@Service
@Profile("!mock")
public class FileService {

    private static final Set<String> ROUTES =
        Set.of("AUTO", "TEXT", "OCR", "MIXED", "NATIVE");

    private final SourceFileMapper sourceFileMapper;
    private final ObjectStorage objectStorage;
    private final AgentClient agentClient;
    private final FileSignatureValidator signatureValidator;
    private final ReadinessGuard readinessGuard;

    public FileService(
        SourceFileMapper sourceFileMapper,
        ObjectStorage objectStorage,
        AgentClient agentClient,
        FileSignatureValidator signatureValidator,
        ReadinessGuard readinessGuard
    ) {
        this.sourceFileMapper = sourceFileMapper;
        this.objectStorage = objectStorage;
        this.agentClient = agentClient;
        this.signatureValidator = signatureValidator;
        this.readinessGuard = readinessGuard;
    }

    public FileInfoResponse upload(
        String ownerId,
        MultipartFile multipartFile
    ) {
        return toResponse(uploadEntity(ownerId, multipartFile));
    }

    public SourceFileEntity uploadEntity(
        String ownerId,
        MultipartFile multipartFile
    ) {
        readinessGuard.requireReady();

        if (multipartFile.isEmpty() || multipartFile.getSize() <= 0) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "EMPTY_FILE",
                "上传文件内容为空",
                false
            );
        }

        return persistUpload(
            ownerId,
            multipartFile.getOriginalFilename(),
            multipartFile::getInputStream
        );
    }

    public SourceFileEntity uploadEntity(
        String ownerId,
        Path source,
        String originalFilename
    ) {
        readinessGuard.requireReady();
        if (source == null || !Files.isRegularFile(source)) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "FILE_UNREADABLE",
                "文件内容不可读取",
                false
            );
        }
        try {
            if (Files.size(source) <= 0) {
                throw new ApiException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "EMPTY_FILE",
                    "上传文件内容为空",
                    false
                );
            }
            return persistUpload(
                ownerId,
                originalFilename,
                () -> Files.newInputStream(source)
            );
        } catch (IOException ex) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "FILE_UNREADABLE",
                "文件内容不可读取",
                false
            );
        }
    }

    private SourceFileEntity persistUpload(
        String ownerId,
        String originalFilename,
        UploadInput inputSource
    ) {
        Path tempFile = null;
        String objectKey = null;
        boolean objectStored = false;

        try {
            tempFile = Files.createTempFile(
                "parsedock-upload-",
                safeExtension(originalFilename, ".tmp")
            );
            try (
                InputStream input = inputSource.open();
                OutputStream output = Files.newOutputStream(
                    tempFile,
                    StandardOpenOption.TRUNCATE_EXISTING
                )
            ) {
                input.transferTo(output);
            }

            long sizeBytes = Files.size(tempFile);
            if (sizeBytes <= 0) {
                throw new ApiException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "EMPTY_FILE",
                    "上传文件内容为空",
                    false
                );
            }
            byte[] sha256 = sha256(tempFile);

            ProbeResult probeResult = agentClient.probe(tempFile);
            String formatCode = signatureValidator.validate(
                tempFile,
                probeResult.formatCode()
            );
            String routeCode = normalizeRoute(probeResult.routeCode());

            objectKey = "originals/" + UUID.randomUUID();
            try (InputStream input = Files.newInputStream(tempFile)) {
                objectStorage.store(objectKey, input);
                objectStored = true;
            }

            SourceFileEntity entity = new SourceFileEntity();
            entity.setOwnerId(ownerId);
            entity.setFileName(normalizeFileName(
                originalFilename
            ));
            entity.setFormatCode(formatCode);
            entity.setRouteCode(routeCode);
            entity.setSizeBytes(sizeBytes);
            entity.setSha256(sha256);
            entity.setObjectKey(objectKey);

            try {
                sourceFileMapper.insert(entity);
            } catch (DataAccessException ex) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "DATA_PERSISTENCE_FAILED",
                    "文件元数据保存失败",
                    true
                );
            }

            return entity;
        } catch (ApiException ex) {
            cleanupObject(objectStored, objectKey);
            throw ex;
        } catch (IOException ex) {
            cleanupObject(objectStored, objectKey);
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "STORAGE_UNAVAILABLE",
                "文件存储失败",
                true
            );
        } finally {
            if (tempFile != null) {
                try {
                    Files.deleteIfExists(tempFile);
                } catch (IOException ignored) {
                    // 临时文件清理失败不影响响应。
                }
            }
        }
    }

    @FunctionalInterface
    private interface UploadInput {
        InputStream open() throws IOException;
    }

    @Transactional(readOnly = true)
    public PageResponse<FileInfoResponse> list(
        String ownerId,
        Boolean archived,
        int page,
        int size
    ) {
        validatePagination(page, size);
        long offset = (long) (page - 1) * size;

        long total = sourceFileMapper.selectCount(
            ownerArchiveFilter(ownerId, archived)
        );

        LambdaQueryWrapper<SourceFileEntity> pageQuery =
            ownerArchiveFilter(ownerId, archived)
                .orderByDesc(SourceFileEntity::getCreatedAt)
                .orderByDesc(SourceFileEntity::getFileId)
                .last("LIMIT " + size + " OFFSET " + offset);

        List<SourceFileEntity> entities =
            sourceFileMapper.selectList(pageQuery);

        List<FileInfoResponse> items = entities
            .stream()
            .map(this::toResponse)
            .toList();

        return new PageResponse<>(items, total);
    }

    public FileDownload openOriginal(String ownerId, long fileId) {
        SourceFileEntity entity = requireOwned(ownerId, fileId);
        try {
            return new FileDownload(
                objectStorage.open(entity.getObjectKey()),
                entity.getFileName(),
                entity.getSizeBytes()
            );
        } catch (IOException ex) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "FILE_NOT_FOUND",
                "原件文件不存在",
                false
            );
        }
    }

    @Transactional
    public ArchiveResponse setArchived(
        String ownerId,
        long fileId,
        boolean archived
    ) {
        SourceFileEntity entity = requireOwned(ownerId, fileId);
        LocalDateTime archivedAt = archived
            ? LocalDateTime.now(Clock.systemUTC())
            : null;

        LambdaUpdateWrapper<SourceFileEntity> update =
            Wrappers.<SourceFileEntity>lambdaUpdate()
                .eq(SourceFileEntity::getOwnerId, ownerId)
                .eq(SourceFileEntity::getFileId, fileId)
                .set(SourceFileEntity::getArchivedAt, archivedAt);
        int updated = sourceFileMapper.update(null, update);
        if (updated != 1) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "FILE_NOT_FOUND",
                "文件不存在",
                false
            );
        }

        entity.setArchivedAt(archivedAt);
        return new ArchiveResponse(archived);
    }

    public void discardUploadedFile(String ownerId, long fileId) {
        SourceFileEntity entity = requireOwned(ownerId, fileId);

        if (sourceFileMapper.deleteById(fileId) > 0) {
            cleanupObject(true, entity.getObjectKey());
        }
    }

    private SourceFileEntity requireOwned(String ownerId, long fileId) {
        SourceFileEntity entity = sourceFileMapper.selectOne(
            Wrappers.<SourceFileEntity>lambdaQuery()
                .eq(SourceFileEntity::getFileId, fileId)
                .eq(SourceFileEntity::getOwnerId, ownerId)
                .last("LIMIT 1")
        );
        if (entity == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "FILE_NOT_FOUND",
                "文件不存在",
                false
            );
        }
        return entity;
    }

    private LambdaQueryWrapper<SourceFileEntity> ownerArchiveFilter(
        String ownerId,
        Boolean archived
    ) {
        LambdaQueryWrapper<SourceFileEntity> query =
            Wrappers.<SourceFileEntity>lambdaQuery()
                .eq(SourceFileEntity::getOwnerId, ownerId);

        if (archived != null) {
            if (archived) {
                query.isNotNull(SourceFileEntity::getArchivedAt);
            } else {
                query.isNull(SourceFileEntity::getArchivedAt);
            }
        }
        return query;
    }

    private String normalizeRoute(String rawRoute) {
        String route = rawRoute == null
            ? ""
            : rawRoute.trim().toUpperCase(Locale.ROOT);
        if (!ROUTES.contains(route)) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "解析预检服务返回了无效路线",
                true
            );
        }
        return route;
    }

    private String normalizeFileName(String originalFilename) {
        String value = originalFilename == null ? "" : originalFilename;
        value = value.replace('\\', '/');
        int slash = value.lastIndexOf('/');
        if (slash >= 0) {
            value = value.substring(slash + 1);
        }
        value = value.replaceAll("[\\p{Cntrl}]", "_");
        if (value.isBlank()) {
            value = "upload";
        }
        return value.length() > 255 ? value.substring(0, 255) : value;
    }

    private String safeExtension(String filename, String fallback) {
        String normalized = normalizeFileName(filename);
        int dot = normalized.lastIndexOf('.');
        if (dot <= 0 || dot == normalized.length() - 1) {
            return fallback;
        }
        String ext = normalized.substring(dot).toLowerCase(Locale.ROOT);
        if (ext.matches("\\.[a-z0-9]{1,10}")) {
            return ext;
        }
        return fallback;
    }

    private byte[] sha256(Path file) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream input = Files.newInputStream(file)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    digest.update(buffer, 0, read);
                }
            }
            return digest.digest();
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        } catch (IOException ex) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "FILE_UNREADABLE",
                "文件内容不可读取",
                false
            );
        }
    }

    private void cleanupObject(boolean stored, String objectKey) {
        if (!stored || objectKey == null) {
            return;
        }
        try {
            objectStorage.delete(objectKey);
        } catch (IOException ignored) {
            // 清理失败保留原始异常。
        }
    }

    private FileInfoResponse toResponse(SourceFileEntity entity) {
        return new FileInfoResponse(
            String.valueOf(entity.getFileId()),
            entity.getFileName(),
            entity.getFormatCode(),
            entity.getRouteCode(),
            entity.getSizeBytes(),
            entity.getArchivedAt() != null
        );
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
}
