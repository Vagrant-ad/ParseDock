package org.parsedock.trace.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.file.entity.SourceFileEntity;
import org.parsedock.file.mapper.SourceFileMapper;
import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.publish.CandidateBundle;
import org.parsedock.publish.CandidateBundleReader;
import org.parsedock.publish.CandidateBundleValidator;
import org.parsedock.publish.CandidateDocument;
import org.parsedock.publish.CandidateValidationException;
import org.parsedock.publish.PublishedCheckReport;
import org.parsedock.publish.StepSnapshot;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ProcessStepEntity;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

@Component
@Profile("!mock")
public class RestoreCandidateLoader {

    private final StepSnapshotService snapshotService;
    private final CandidateBundleReader bundleReader;
    private final CandidateBundleValidator bundleValidator;
    private final SourceFileMapper sourceFileMapper;
    private final ObjectStorage objectStorage;
    private final ObjectMapper objectMapper;

    public RestoreCandidateLoader(
        StepSnapshotService snapshotService,
        CandidateBundleReader bundleReader,
        CandidateBundleValidator bundleValidator,
        SourceFileMapper sourceFileMapper,
        ObjectStorage objectStorage,
        ObjectMapper objectMapper
    ) {
        this.snapshotService = snapshotService;
        this.bundleReader = bundleReader;
        this.bundleValidator = bundleValidator;
        this.sourceFileMapper = sourceFileMapper;
        this.objectStorage = objectStorage;
        this.objectMapper = objectMapper;
    }

    public PreparedRestore prepare(
        ParseJobEntity job,
        ProcessStepEntity sourceStep
    ) {
        if (sourceStep == null
            || !Boolean.TRUE.equals(sourceStep.getCanRestore())
            || "RESTORE".equals(sourceStep.getStepCode())
            || sourceStep.getSnapshotKey() == null) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "STEP_NOT_RESTORABLE",
                "当前步骤没有可恢复的完整快照",
                false
            );
        }

        StepSnapshotService.SnapshotData snapshotData =
            snapshotService.readStepSnapshot(job, sourceStep);
        Integer attempt = snapshotData.snapshot().documentBefore();
        if (attempt == null || attempt < 1 || attempt > 2) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "STEP_NOT_RESTORABLE",
                "步骤前不存在可恢复的完整候选",
                false
            );
        }

        Path bundlePath = snapshotService.copyCandidateBundle(job);
        List<String> stagedKeys = new ArrayList<>();
        try {
            CandidateBundle bundle = bundleReader.read(
                bundlePath,
                job.getCandidateBundleSha256(),
                job.getRequestNo(),
                job.getApiVer()
            );
            StepSnapshot bundledSnapshot =
                bundle.stepSnapshots().get(sourceStep.getStepNo());
            if (bundledSnapshot == null
                || !Objects.equals(
                    snapshotData.snapshot(),
                    bundledSnapshot
                )) {
                throw new ApiException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "INVALID_SNAPSHOT",
                    "步骤快照与候选包不一致",
                    false
                );
            }

            SourceFileEntity source = sourceFileMapper.selectById(
                job.getFileId()
            );
            if (source == null) {
                throw new ApiException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "STEP_NOT_RESTORABLE",
                    "原文件信息不可用",
                    false
                );
            }
            CandidateDocument candidate =
                bundleValidator.validateRestoreSnapshot(
                    bundle,
                    job,
                    source.getFormatCode(),
                    attempt
                );
            Integer pageCount = bundleValidator.resolvePageCount(
                candidate,
                source.getFormatCode(),
                "INVALID_SNAPSHOT"
            );

            String bundleShaHex = HexFormat.of().formatHex(
                job.getCandidateBundleSha256()
            );
            String prefix = "published/"
                + job.getRequestNo()
                + "/restore-"
                + UUID.randomUUID()
                + "/"
                + bundleShaHex
                + "/assets/";
            List<StagedAsset> assets = stageAssets(
                bundlePath,
                bundle,
                candidate,
                attempt,
                prefix,
                stagedKeys
            );
            String checkReport = checkReport(
                job,
                bundleShaHex,
                candidate
            );
            return new PreparedRestore(
                candidate,
                List.copyOf(assets),
                List.copyOf(stagedKeys),
                checkReport,
                pageCount
            );
        } catch (CandidateValidationException ex) {
            cleanupKeysQuietly(stagedKeys);
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "INVALID_SNAPSHOT",
                "步骤恢复候选校验失败",
                false
            );
        } catch (ApiException ex) {
            cleanupKeysQuietly(stagedKeys);
            throw ex;
        } catch (RuntimeException ex) {
            cleanupKeysQuietly(stagedKeys);
            throw ex;
        } finally {
            deleteQuietly(bundlePath);
        }
    }

    private List<StagedAsset> stageAssets(
        Path bundlePath,
        CandidateBundle bundle,
        CandidateDocument candidate,
        int attempt,
        String prefix,
        List<String> stagedKeys
    ) {
        List<StagedAsset> staged = new ArrayList<>(
            candidate.assets().size()
        );
        try (ZipFile zip = new ZipFile(bundlePath.toFile())) {
            for (CandidateDocument.Asset asset : candidate.assets()) {
                String bundledPath = "snapshots/documents/"
                    + attempt
                    + "/"
                    + asset.path();
                CandidateBundle.BundleFileInfo info =
                    bundle.files().get(bundledPath);
                if (info == null) {
                    throw new ApiException(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        "INVALID_SNAPSHOT",
                        "恢复候选资产不存在",
                        false
                    );
                }
                ZipEntry entry = zip.getEntry(bundledPath);
                if (entry == null) {
                    throw new ApiException(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        "INVALID_SNAPSHOT",
                        "恢复候选资产不存在",
                        false
                    );
                }

                String fileName = asset.path().substring(
                    "assets/".length()
                );
                String objectKey = prefix + fileName;
                stagedKeys.add(objectKey);
                try (InputStream input = zip.getInputStream(entry)) {
                    objectStorage.store(objectKey, input);
                }
                staged.add(
                    new StagedAsset(
                        asset,
                        objectKey,
                        HexFormat.of().parseHex(info.sha256()),
                        fileName
                    )
                );
            }
            return staged;
        } catch (ApiException ex) {
            throw ex;
        } catch (IOException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "STORAGE_UNAVAILABLE",
                "恢复候选资产暂存失败",
                true
            );
        }
    }

    private String checkReport(
        ParseJobEntity job,
        String bundleShaHex,
        CandidateDocument candidate
    ) {
        PublishedCheckReport report = new PublishedCheckReport(
            job.getApiVer(),
            bundleShaHex,
            new PublishedCheckReport.Checks(
                true,
                true,
                true,
                true,
                true,
                true
            ),
            candidate.quality(),
            List.of()
        );
        try {
            return objectMapper.writeValueAsString(report);
        } catch (JsonProcessingException ex) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "INVALID_SNAPSHOT",
                "恢复候选检查报告生成失败",
                false
            );
        }
    }

    private void cleanupKeysQuietly(List<String> keys) {
        for (String key : keys) {
            try {
                objectStorage.delete(key);
            } catch (IOException ignored) {
                // 无引用恢复对象清理失败不影响原始异常
            }
        }
    }

    private void deleteQuietly(Path path) {
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // 临时候选包清理失败不影响原始异常
        }
    }

    public record PreparedRestore(
        CandidateDocument candidate,
        List<StagedAsset> assets,
        List<String> stagedKeys,
        String checkReportJson,
        Integer pageCount
    ) {
    }

    public record StagedAsset(
        CandidateDocument.Asset asset,
        String objectKey,
        byte[] sha256,
        String fileName
    ) {
    }
}
