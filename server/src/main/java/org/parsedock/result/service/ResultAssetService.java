package org.parsedock.result.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import org.parsedock.common.error.ApiException;
import org.parsedock.result.dto.ResultDownload;
import org.parsedock.result.entity.AssetEntity;
import org.parsedock.result.mapper.AssetMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;

import java.util.Set;

@Service
@Profile("!mock")
public class ResultAssetService {

    private static final Set<String> BLOCKED_MIME_TYPES = Set.of(
        "text/html",
        "application/xhtml+xml",
        "image/svg+xml",
        "application/javascript",
        "text/javascript",
        "application/x-javascript"
    );

    private final ResultAccessService accessService;
    private final AssetMapper assetMapper;
    private final StoredObjectReader storedObjectReader;

    public ResultAssetService(
        ResultAccessService accessService,
        AssetMapper assetMapper,
        StoredObjectReader storedObjectReader
    ) {
        this.accessService = accessService;
        this.assetMapper = assetMapper;
        this.storedObjectReader = storedObjectReader;
    }

    public ResultDownload download(
        String userId,
        String requestNo,
        int revNo,
        int blockNo
    ) {
        ResultAccessService.AccessibleRun run =
            accessService.requireOwner(userId, requestNo);
        accessService.requireRevision(run.job().getJobId(), revNo);
        AssetEntity asset = assetMapper.selectOne(
            Wrappers.<AssetEntity>lambdaQuery()
                .eq(AssetEntity::getJobId, run.job().getJobId())
                .eq(AssetEntity::getRevNo, revNo)
                .eq(AssetEntity::getBlockNo, blockNo)
                .last("LIMIT 1")
        );
        if (asset == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "ASSET_NOT_FOUND",
                "指定版本的资产不存在",
                false
            );
        }

        StoredObjectReader.VerifiedObject verified;
        try {
            verified = storedObjectReader.verifyPublished(
                asset.getObjectKey(),
                requestNo,
                asset.getSha256(),
                -1
            );
        } catch (StoredObjectException ex) {
            throw mapStorageError(ex);
        }

        MediaType mediaType = safeMediaType(asset.getMimeType());
        ResultDownload.BodyWriter writer = output ->
            storedObjectReader.writePublishedTo(
                asset.getObjectKey(),
                requestNo,
                output
            );
        return new ResultDownload(
            asset.getFileName(),
            mediaType,
            verified.sizeBytes(),
            false,
            writer,
            null
        );
    }

    private ApiException mapStorageError(StoredObjectException ex) {
        return switch (ex.getReason()) {
            case MISSING -> new ApiException(
                HttpStatus.NOT_FOUND,
                "ASSET_NOT_FOUND",
                "指定版本的资产不存在",
                false
            );
            case UNAVAILABLE -> new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "STORAGE_UNAVAILABLE",
                "资产存储暂不可用",
                true
            );
            case INTEGRITY -> new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "ASSET_INTEGRITY_ERROR",
                "资产文件完整性校验失败",
                false
            );
        };
    }

    private MediaType safeMediaType(String raw) {
        if (raw == null) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
        try {
            MediaType parsed = MediaType.parseMediaType(raw);
            String base = (
                parsed.getType() + "/" + parsed.getSubtype()
            ).toLowerCase(java.util.Locale.ROOT);
            if (BLOCKED_MIME_TYPES.contains(base)) {
                return MediaType.APPLICATION_OCTET_STREAM;
            }
            return parsed;
        } catch (IllegalArgumentException ex) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
    }
}
