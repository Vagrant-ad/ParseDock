package org.parsedock.result.service;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.result.dto.ExportPart;
import org.parsedock.result.dto.ResultDownload;
import org.parsedock.result.dto.StepResponse;
import org.parsedock.result.entity.AssetEntity;
import org.parsedock.result.entity.ResultRevEntity;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

@Service
@Profile("!mock")
public class ResultExportService {

    private static final Pattern SAFE_FILE_NAME = Pattern.compile(
        "^[A-Za-z0-9_-]+\\.[A-Za-z0-9]+$"
    );
    private static final long MAX_INLINE_ASSET_BYTES = 512L * 1024L;
    private static final MediaType EXPORT_MEDIA_TYPE =
        MediaType.APPLICATION_OCTET_STREAM;

    private final ResultQueryService queryService;
    private final StoredObjectReader storedObjectReader;
    private final MarkdownBodyRenderer bodyRenderer;
    private final ObjectMapper objectMapper;

    public ResultExportService(
        ResultQueryService queryService,
        StoredObjectReader storedObjectReader,
        MarkdownBodyRenderer bodyRenderer,
        ObjectMapper objectMapper
    ) {
        this.queryService = queryService;
        this.storedObjectReader = storedObjectReader;
        this.bodyRenderer = bodyRenderer;
        this.objectMapper = objectMapper;
    }

    public ResultDownload export(
        String userId,
        String requestNo,
        int revNo,
        String rawPart
    ) {
        ExportPart part = ExportPart.parse(rawPart);
        ResultQueryService.RevisionContext context =
            queryService.loadContext(userId, requestNo, revNo);
        List<StepResponse> steps = queryService.stepsForRevision(
            context.job().getJobId(),
            revNo
        );
        ExportContent content = buildContent(context, steps);
        String filePrefix = safeFilePrefix(requestNo)
            + "-rev"
            + revNo;

        return switch (part) {
            case IR -> bytes(
                filePrefix + "-ir.json",
                EXPORT_MEDIA_TYPE,
                content.ir()
            );
            case BODY -> bytes(
                filePrefix + "-body.md",
                EXPORT_MEDIA_TYPE,
                content.body()
            );
            case QUALITY -> bytes(
                filePrefix + "-quality.json",
                EXPORT_MEDIA_TYPE,
                content.quality()
            );
            case STEPS -> bytes(
                filePrefix + "-steps.json",
                EXPORT_MEDIA_TYPE,
                content.steps()
            );
            case MANIFEST -> bytes(
                filePrefix + "-manifest.json",
                EXPORT_MEDIA_TYPE,
                content.manifest()
            );
            case ASSETS -> file(
                filePrefix + "-assets.zip",
                zipAssets(context, content)
            );
            case ZIP -> file(
                filePrefix + "-result.zip",
                zipResult(context, content)
            );
        };
    }

    private ExportContent buildContent(
        ResultQueryService.RevisionContext context,
        List<StepResponse> stepResponses
    ) {
        byte[] ir = json(context.document());
        byte[] quality = json(context.quality());
        byte[] steps = json(stepResponses);

        List<AssetEntity> assets = new ArrayList<>(context.assets());
        assets.sort(
            Comparator.comparing(AssetEntity::getFileName)
        );
        List<VerifiedAsset> verifiedAssets =
            new ArrayList<>(assets.size());
        Map<Integer, byte[]> inlineAssetBytes = new LinkedHashMap<>();
        Map<String, String> assetDigests = new LinkedHashMap<>();
        for (AssetEntity asset : assets) {
            if (!SAFE_FILE_NAME.matcher(asset.getFileName()).matches()) {
                throw exportIntegrity();
            }
            StoredObjectReader.VerifiedObject verified;
            try {
                verified = storedObjectReader.verifyPublished(
                    asset.getObjectKey(),
                    context.job().getRequestNo(),
                    asset.getSha256(),
                    -1
                );
            } catch (StoredObjectException ex) {
                throw exportIntegrity();
            }
            String path = "assets/" + asset.getFileName();
            if (assetDigests.containsKey(path)) {
                throw exportIntegrity();
            }
            assetDigests.put(path, verified.sha256Hex());
            verifiedAssets.add(new VerifiedAsset(asset, verified));

            if (shouldInlineForMarkdown(asset, verified.sizeBytes())) {
                inlineAssetBytes.put(
                    asset.getBlockNo(),
                    readVerifiedBytes(asset, verified, context.job().getRequestNo())
                );
            }
        }

        byte[] body = bodyRenderer
            .render(context.blocks(), context.assets(), inlineAssetBytes)
            .getBytes(StandardCharsets.UTF_8);

        Map<String, String> manifestFiles = new LinkedHashMap<>();
        manifestFiles.put("ir.json", sha256Hex(ir));
        manifestFiles.put("body.md", sha256Hex(body));
        manifestFiles.putAll(assetDigests);
        manifestFiles.put("quality.json", sha256Hex(quality));
        manifestFiles.put("steps.json", sha256Hex(steps));

        ExportManifest manifest = new ExportManifest(
            context.job().getRequestNo(),
            context.revision().getRevNo(),
            manifestFiles
        );
        byte[] manifestBytes = json(manifest);
        return new ExportContent(
            ir,
            body,
            quality,
            steps,
            manifestBytes,
            List.copyOf(verifiedAssets)
        );
    }

    private boolean shouldInlineForMarkdown(AssetEntity asset, long sizeBytes) {
        if (sizeBytes <= 0 || sizeBytes > MAX_INLINE_ASSET_BYTES) {
            return false;
        }
        String type = asset.getAssetType();
        return "TABLE".equals(type) || "FORMULA".equals(type);
    }

    private byte[] readVerifiedBytes(
        AssetEntity asset,
        StoredObjectReader.VerifiedObject verified,
        String requestNo
    ) {
        ByteArrayOutputStream buffer = new ByteArrayOutputStream(
            (int) Math.min(verified.sizeBytes(), MAX_INLINE_ASSET_BYTES)
        );
        try {
            storedObjectReader.writeVerifiedTo(
                verified.objectKey(),
                requestNo,
                asset.getSha256(),
                verified.sizeBytes(),
                buffer
            );
            return buffer.toByteArray();
        } catch (StoredObjectException | IOException ex) {
            throw exportIntegrity();
        }
    }

    private byte[] json(Object value) {
        try {
            return objectMapper.writeValueAsBytes(value);
        } catch (JsonProcessingException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "RESULT_DATA_INVALID",
                "版本结果无法序列化",
                false
            );
        }
    }

    private ResultDownload bytes(
        String fileName,
        MediaType mediaType,
        byte[] content
    ) {
        return ResultDownload.bytes(
            fileName,
            mediaType,
            false,
            content
        );
    }

    private ResultDownload file(String fileName, Path tempFile) {
        try {
            return ResultDownload.file(
                fileName,
                MediaType.APPLICATION_OCTET_STREAM,
                tempFile
            );
        } catch (RuntimeException ex) {
            deleteQuietly(tempFile);
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "EXPORT_FAILED",
                "导出文件生成失败",
                true
            );
        }
    }

    private Path zipAssets(
        ResultQueryService.RevisionContext context,
        ExportContent content
    ) {
        Path target = null;
        try {
            target = Files.createTempFile(
                "parsedock-assets-",
                ".zip"
            );
            try (
                OutputStream output = Files.newOutputStream(target);
                ZipOutputStream zip = new ZipOutputStream(
                    output,
                    StandardCharsets.UTF_8
                )
            ) {
                writeDirectory(
                    zip,
                    "assets/",
                    context.revision()
                );
                for (VerifiedAsset asset : content.assets()) {
                    writeAsset(
                        zip,
                        asset,
                        context.job().getRequestNo(),
                        context.revision()
                    );
                }
            }
            return target;
        } catch (ApiException ex) {
            deleteQuietly(target);
            throw ex;
        } catch (StoredObjectException ex) {
            deleteQuietly(target);
            throw exportIntegrity();
        } catch (IOException ex) {
            deleteQuietly(target);
            throw exportIntegrity();
        }
    }

    private Path zipResult(
        ResultQueryService.RevisionContext context,
        ExportContent content
    ) {
        Path target = null;
        try {
            target = Files.createTempFile(
                "parsedock-result-",
                ".zip"
            );
            try (
                OutputStream output = Files.newOutputStream(target);
                ZipOutputStream zip = new ZipOutputStream(
                    output,
                    StandardCharsets.UTF_8
                )
            ) {
                writeBytes(
                    zip,
                    "ir.json",
                    content.ir(),
                    context.revision()
                );
                writeBytes(
                    zip,
                    "body.md",
                    content.body(),
                    context.revision()
                );
                writeDirectory(
                    zip,
                    "assets/",
                    context.revision()
                );
                for (VerifiedAsset asset : content.assets()) {
                    writeAsset(
                        zip,
                        asset,
                        context.job().getRequestNo(),
                        context.revision()
                    );
                }
                writeBytes(
                    zip,
                    "quality.json",
                    content.quality(),
                    context.revision()
                );
                writeBytes(
                    zip,
                    "steps.json",
                    content.steps(),
                    context.revision()
                );
                writeBytes(
                    zip,
                    "manifest.json",
                    content.manifest(),
                    context.revision()
                );
            }
            return target;
        } catch (ApiException ex) {
            deleteQuietly(target);
            throw ex;
        } catch (StoredObjectException ex) {
            deleteQuietly(target);
            throw exportIntegrity();
        } catch (IOException ex) {
            deleteQuietly(target);
            throw exportIntegrity();
        }
    }

    private void writeAsset(
        ZipOutputStream zip,
        VerifiedAsset asset,
        String requestNo,
        ResultRevEntity revision
    ) throws IOException {
        String entryName = "assets/" + asset.asset().getFileName();
        ZipEntry entry = entry(entryName, revision);
        zip.putNextEntry(entry);
        try {
            storedObjectReader.writeVerifiedTo(
                asset.verified().objectKey(),
                requestNo,
                asset.asset().getSha256(),
                asset.verified().sizeBytes(),
                zip
            );
        } catch (StoredObjectException ex) {
            throw new IOException("Asset integrity check failed", ex);
        }
        zip.closeEntry();
    }

    private void writeDirectory(
        ZipOutputStream zip,
        String name,
        ResultRevEntity revision
    ) throws IOException {
        zip.putNextEntry(entry(name, revision));
        zip.closeEntry();
    }

    private void writeBytes(
        ZipOutputStream zip,
        String name,
        byte[] content,
        ResultRevEntity revision
    ) throws IOException {
        zip.putNextEntry(entry(name, revision));
        zip.write(content);
        zip.closeEntry();
    }

    private ZipEntry entry(
        String name,
        ResultRevEntity revision
    ) {
        ZipEntry entry = new ZipEntry(name);
        if (revision.getPublishedAt() != null) {
            entry.setTime(
                revision.getPublishedAt()
                    .toInstant(ZoneOffset.UTC)
                    .toEpochMilli()
            );
        }
        return entry;
    }

    private String sha256Hex(byte[] content) {
        try {
            MessageDigest digest =
                MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(
                digest.digest(content)
            );
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private String safeFilePrefix(String requestNo) {
        String value = requestNo.replaceAll(
            "[^A-Za-z0-9_-]",
            "_"
        );
        return value.isBlank() ? "result" : value;
    }

    private ApiException exportIntegrity() {
        return new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "EXPORT_INTEGRITY_FAILED",
            "导出内容完整性校验失败",
            false
        );
    }

    private void deleteQuietly(Path path) {
        if (path == null) {
            return;
        }
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // 临时导出文件清理失败不覆盖原始异常
        }
    }

    private record VerifiedAsset(
        AssetEntity asset,
        StoredObjectReader.VerifiedObject verified
    ) {
    }

    private record ExportContent(
        byte[] ir,
        byte[] body,
        byte[] quality,
        byte[] steps,
        byte[] manifest,
        List<VerifiedAsset> assets
    ) {
    }

    private record ExportManifest(
        @JsonProperty("request_no") String requestNo,
        @JsonProperty("rev_no") int revNo,
        @JsonProperty("files") Map<String, String> files
    ) {
    }
}
