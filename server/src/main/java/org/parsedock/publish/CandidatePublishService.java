package org.parsedock.publish;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.file.entity.SourceFileEntity;
import org.parsedock.file.mapper.SourceFileMapper;
import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.integration.AgentStep;
import org.parsedock.result.entity.AssetEntity;
import org.parsedock.result.entity.ContentBlockEntity;
import org.parsedock.result.entity.QualityIssueEntity;
import org.parsedock.result.entity.ResultRevEntity;
import org.parsedock.result.entity.SourceAnchorEntity;
import org.parsedock.result.mapper.AssetMapper;
import org.parsedock.result.mapper.ContentBlockMapper;
import org.parsedock.result.mapper.QualityIssueMapper;
import org.parsedock.result.mapper.ResultRevMapper;
import org.parsedock.result.mapper.SourceAnchorMapper;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ProcessStepEntity;
import org.parsedock.task.mapper.ParseJobMapper;
import org.parsedock.task.mapper.ProcessStepMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.math.RoundingMode;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipFile;

@Service
@Profile("!mock")
public class CandidatePublishService {

    private static final Logger logger =
        LoggerFactory.getLogger(CandidatePublishService.class);

    private final ParseJobMapper parseJobMapper;
    private final ProcessStepMapper processStepMapper;
    private final SourceFileMapper sourceFileMapper;
    private final ResultRevMapper resultRevMapper;
    private final ContentBlockMapper contentBlockMapper;
    private final SourceAnchorMapper sourceAnchorMapper;
    private final AssetMapper assetMapper;
    private final QualityIssueMapper qualityIssueMapper;
    private final ObjectStorage objectStorage;
    private final CandidateBundleReader bundleReader;
    private final CandidateBundleValidator bundleValidator;
    private final ObjectMapper objectMapper;
    private final TransactionTemplate transactionTemplate;
    private final PublishProperties properties;

    public CandidatePublishService(
        ParseJobMapper parseJobMapper,
        ProcessStepMapper processStepMapper,
        SourceFileMapper sourceFileMapper,
        ResultRevMapper resultRevMapper,
        ContentBlockMapper contentBlockMapper,
        SourceAnchorMapper sourceAnchorMapper,
        AssetMapper assetMapper,
        QualityIssueMapper qualityIssueMapper,
        ObjectStorage objectStorage,
        CandidateBundleReader bundleReader,
        CandidateBundleValidator bundleValidator,
        ObjectMapper objectMapper,
        PlatformTransactionManager transactionManager,
        PublishProperties properties
    ) {
        this.parseJobMapper = parseJobMapper;
        this.processStepMapper = processStepMapper;
        this.sourceFileMapper = sourceFileMapper;
        this.resultRevMapper = resultRevMapper;
        this.contentBlockMapper = contentBlockMapper;
        this.sourceAnchorMapper = sourceAnchorMapper;
        this.assetMapper = assetMapper;
        this.qualityIssueMapper = qualityIssueMapper;
        this.objectStorage = objectStorage;
        this.bundleReader = bundleReader;
        this.bundleValidator = bundleValidator;
        this.objectMapper = objectMapper;
        this.transactionTemplate =
            new TransactionTemplate(transactionManager);
        this.properties = properties;
    }

    public void tick() {
        int processed = 0;
        while (processed < properties.maxJobsPerTick()) {
            ClaimedJob claimed = claimReady();
            if (claimed == null) {
                return;
            }
            processClaim(claimed);
            processed++;
        }
    }

    private ClaimedJob claimReady() {
        return transactionTemplate.execute(status -> {
            LocalDateTime now = utcNow();
            List<ParseJobEntity> candidates = parseJobMapper.selectList(
                Wrappers.<ParseJobEntity>lambdaQuery()
                    .eq(ParseJobEntity::getStatus, "RUNNING")
                    .eq(ParseJobEntity::getWorkerState, "READY")
                    .isNotNull(ParseJobEntity::getCandidateBundleKey)
                    .isNotNull(ParseJobEntity::getCandidateBundleSha256)
                    .and(filter -> filter
                        .isNull(ParseJobEntity::getLeaseUntil)
                        .or()
                        .le(ParseJobEntity::getLeaseUntil, now)
                    )
                    .orderByAsc(ParseJobEntity::getCreatedAt)
                    .orderByAsc(ParseJobEntity::getJobId)
                    .last("LIMIT 1")
            );
            if (candidates.isEmpty()) {
                return null;
            }

            ParseJobEntity job = candidates.getFirst();
            String token = UUID.randomUUID().toString();
            LambdaUpdateWrapper<ParseJobEntity> update =
                Wrappers.<ParseJobEntity>lambdaUpdate()
                    .eq(ParseJobEntity::getJobId, job.getJobId())
                    .eq(ParseJobEntity::getStatus, "RUNNING")
                    .eq(ParseJobEntity::getWorkerState, "READY")
                    .and(filter -> filter
                        .isNull(ParseJobEntity::getLeaseUntil)
                        .or()
                        .le(ParseJobEntity::getLeaseUntil, now)
                    )
                    .set(ParseJobEntity::getClaimToken, token)
                    .set(
                        ParseJobEntity::getLeaseUntil,
                        leaseUntil(now)
                    );

            if (parseJobMapper.update(null, update) != 1) {
                return null;
            }
            return new ClaimedJob(
                job.getJobId(),
                job.getRequestNo(),
                token,
                job.getCandidateBundleKey(),
                job.getCandidateBundleSha256().clone()
            );
        });
    }

    private void processClaim(ClaimedJob claimed) {
        Path temporaryBundle = null;
        PreparedObjects staged = null;
        try {
            ParseJobEntity current = parseJobMapper.selectById(
                claimed.jobId()
            );
            if (!ownsClaim(current, claimed)) {
                return;
            }

            temporaryBundle = copyBundleToTemp(claimed);
            CandidateBundle bundle = bundleReader.read(
                temporaryBundle,
                claimed.bundleSha256(),
                claimed.requestNo(),
                current.getApiVer()
            );
            SourceFileEntity source = sourceFileMapper.selectById(
                current.getFileId()
            );
            if (source == null) {
                throw new CandidateValidationException(
                    "CANDIDATE_INVALID"
                );
            }
            List<ProcessStepEntity> existingSteps =
                processStepMapper.selectList(
                    Wrappers.<ProcessStepEntity>lambdaQuery()
                        .eq(
                            ProcessStepEntity::getJobId,
                            claimed.jobId()
                        )
                        .orderByAsc(ProcessStepEntity::getStepNo)
                );
            bundleValidator.validate(
                bundle,
                current,
                source.getFormatCode(),
                existingSteps
            );
            Integer pageCount = bundleValidator.resolvePageCount(
                bundle.candidate(),
                source.getFormatCode(),
                "CANDIDATE_INVALID"
            );

            if (!renewLease(claimed)) {
                return;
            }
            staged = stageObjects(claimed, bundle);
            if (!renewLease(claimed)) {
                cleanupIfOwner(claimed, staged.objectKeys());
                return;
            }
            boolean published = publishTransaction(
                claimed,
                bundle,
                staged,
                pageCount
            );
            if (!published) {
                cleanupIfOwner(claimed, staged.objectKeys());
            }
        } catch (CandidateValidationException ex) {
            cleanupIfOwner(
                claimed,
                staged == null ? List.of() : staged.objectKeys()
            );
            markFailedSafely(claimed, ex.getCode());
        } catch (RetryablePublishException ex) {
            cleanupIfOwner(
                claimed,
                staged == null ? List.of() : staged.objectKeys()
            );
            logger.warn(
                "Publish will retry jobId={} requestNo={} code={}",
                claimed.jobId(),
                claimed.requestNo(),
                ex.getCode()
            );
        } catch (StalePublishException ex) {
            if (staged != null) {
                cleanupIfOwner(claimed, staged.objectKeys());
            }
        } catch (DataIntegrityViolationException ex) {
            cleanupIfOwner(
                claimed,
                staged == null ? List.of() : staged.objectKeys()
            );
            markFailedSafely(claimed, "PUBLISH_FAILED");
        } catch (DataAccessException ex) {
            cleanupIfOwner(
                claimed,
                staged == null ? List.of() : staged.objectKeys()
            );
            logger.warn(
                "Publish database failure will retry jobId={} requestNo={} "
                    + "type={}",
                claimed.jobId(),
                claimed.requestNo(),
                ex.getClass().getSimpleName()
            );
        } catch (RuntimeException ex) {
            cleanupIfOwner(
                claimed,
                staged == null ? List.of() : staged.objectKeys()
            );
            logger.error(
                "Publish operation failed jobId={} requestNo={} type={}",
                claimed.jobId(),
                claimed.requestNo(),
                ex.getClass().getSimpleName()
            );
        } finally {
            deleteQuietly(temporaryBundle);
        }
    }

    private Path copyBundleToTemp(ClaimedJob claimed) {
        if (!objectStorage.exists(claimed.bundleKey())) {
            throw new CandidateValidationException(
                "CANDIDATE_BUNDLE_MISSING"
            );
        }

        Path temporary = null;
        try {
            temporary = Files.createTempFile(
                "parsedock-publish-",
                ".zip"
            );
            try (
                InputStream input =
                    objectStorage.open(claimed.bundleKey());
                OutputStream output = Files.newOutputStream(
                    temporary,
                    StandardOpenOption.TRUNCATE_EXISTING
                )
            ) {
                byte[] buffer = new byte[64 * 1024];
                long total = 0;
                int read;
                while ((read = input.read(buffer)) != -1) {
                    total = Math.addExact(total, read);
                    if (total > properties.maxExpandedBytes()) {
                        throw new CandidateValidationException(
                            "BUNDLE_TOO_LARGE"
                        );
                    }
                    output.write(buffer, 0, read);
                }
            }
            return temporary;
        } catch (CandidateValidationException ex) {
            deleteQuietly(temporary);
            throw ex;
        } catch (ArithmeticException ex) {
            deleteQuietly(temporary);
            throw new CandidateValidationException("BUNDLE_TOO_LARGE");
        } catch (IOException ex) {
            deleteQuietly(temporary);
            throw new RetryablePublishException(
                "STORAGE_UNAVAILABLE"
            );
        }
    }

    private PreparedObjects stageObjects(
        ClaimedJob claimed,
        CandidateBundle bundle
    ) {
        List<String> storedKeys = new ArrayList<>();
        try (ZipFile zip = new ZipFile(bundle.zipFile().toFile())) {
            String prefix = "published/"
                + claimed.requestNo()
                + "/"
                + claimed.claimToken()
                + "/"
                + HexFormat.of().formatHex(claimed.bundleSha256())
                + "/";

            Map<Integer, StagedAsset> assets = new LinkedHashMap<>();
            for (CandidateDocument.Asset asset : bundle.candidate().assets()) {
                String suffix = asset.path().substring("assets/".length());
                String key = prefix + "assets/" + suffix;
                storeEntry(zip, asset.path(), key, storedKeys);
                CandidateBundle.BundleFileInfo info =
                    bundle.files().get(asset.path());
                assets.put(
                    asset.blockNo(),
                    new StagedAsset(
                        asset,
                        key,
                        HexFormat.of().parseHex(info.sha256()),
                        suffix
                    )
                );
            }

            List<PublishedCheckReport.Preview> previews =
                new ArrayList<>();
            List<CandidateBundle.BundleFileInfo> previewFiles =
                bundle.files().values().stream()
                    .filter(file ->
                        file.path().startsWith("previews/")
                    )
                    .sorted(
                        Comparator.comparing(
                            CandidateBundle.BundleFileInfo::path
                        )
                    )
                    .toList();
            for (CandidateBundle.BundleFileInfo file : previewFiles) {
                String key = prefix + file.path();
                storeEntry(zip, file.path(), key, storedKeys);
                previews.add(
                    new PublishedCheckReport.Preview(
                        file.path(),
                        key,
                        file.sha256(),
                        file.sizeBytes()
                    )
                );
            }

            Map<Integer, String> snapshotKeys = new LinkedHashMap<>();
            List<Integer> stepNumbers = new ArrayList<>(
                bundle.stepSnapshots().keySet()
            );
            stepNumbers.sort(Integer::compareTo);
            for (Integer stepNo : stepNumbers) {
                String relative = String.format(
                    Locale.ROOT,
                    "snapshots/%06d.json",
                    stepNo
                );
                String key = prefix + relative;
                storeEntry(zip, relative, key, storedKeys);
                snapshotKeys.put(stepNo, key);
            }

            PublishedCheckReport report = new PublishedCheckReport(
                bundle.candidate().schemaVer(),
                HexFormat.of().formatHex(claimed.bundleSha256()),
                new PublishedCheckReport.Checks(
                    true,
                    true,
                    true,
                    true,
                    true,
                    true
                ),
                bundle.candidate().quality(),
                List.copyOf(previews)
            );
            String reportJson;
            try {
                reportJson = objectMapper.writeValueAsString(report);
            } catch (JsonProcessingException ex) {
                throw new CandidateValidationException(
                    "CANDIDATE_INVALID"
                );
            }

            return new PreparedObjects(
                assets,
                snapshotKeys,
                List.copyOf(storedKeys),
                reportJson
            );
        } catch (CandidateValidationException ex) {
            cleanupIfOwner(claimed, storedKeys);
            throw ex;
        } catch (ZipException ex) {
            cleanupIfOwner(claimed, storedKeys);
            throw new CandidateValidationException("BUNDLE_INVALID");
        } catch (IOException ex) {
            cleanupIfOwner(claimed, storedKeys);
            throw new RetryablePublishException(
                "STORAGE_UNAVAILABLE"
            );
        } catch (RuntimeException ex) {
            cleanupIfOwner(claimed, storedKeys);
            throw ex;
        }
    }

    private void storeEntry(
        ZipFile zip,
        String entryName,
        String objectKey,
        List<String> storedKeys
    ) {
        ZipEntry entry = zip.getEntry(entryName);
        if (entry == null) {
            throw new CandidateValidationException("BUNDLE_INVALID");
        }
        storedKeys.add(objectKey);
        try (InputStream input = zip.getInputStream(entry)) {
            objectStorage.store(objectKey, input);
        } catch (IOException ex) {
            throw new RetryablePublishException(
                "STORAGE_UNAVAILABLE"
            );
        }
    }

    private boolean publishTransaction(
        ClaimedJob claimed,
        CandidateBundle bundle,
        PreparedObjects staged,
        Integer pageCount
    ) {
        Boolean published = transactionTemplate.execute(status -> {
            ParseJobEntity job = parseJobMapper.selectOne(
                Wrappers.<ParseJobEntity>lambdaQuery()
                    .eq(ParseJobEntity::getJobId, claimed.jobId())
                    .last("FOR UPDATE")
            );
            if (!ownsClaim(job, claimed)) {
                return false;
            }

            int revision = nextRevision(job.getJobId());
            LocalDateTime now = utcNow();
            insertRevision(
                job,
                bundle,
                revision,
                staged.checkReportJson(),
                pageCount,
                now
            );
            insertBlocksAndAnchors(job, bundle, revision);
            insertAssets(job, bundle, staged, revision);
            insertIssues(job, bundle, revision);
            persistSteps(job, bundle, staged, revision);

            boolean warned = bundleValidator.isWarned(
                bundle.candidate()
            );
            LambdaUpdateWrapper<ParseJobEntity> update =
                claimedUpdate(claimed)
                    .set(
                        ParseJobEntity::getStatus,
                        warned ? "WARNED" : "DONE"
                    )
                    .set(ParseJobEntity::getProgress, 100)
                    .set(ParseJobEntity::getErrorCode, null)
                    .set(ParseJobEntity::getFinishedAt, now)
                    .set(ParseJobEntity::getLeaseUntil, null);
            if (parseJobMapper.update(null, update) != 1) {
                throw new StalePublishException();
            }
            return true;
        });
        return Boolean.TRUE.equals(published);
    }

    private int nextRevision(long jobId) {
        ResultRevEntity latest = resultRevMapper.selectOne(
            Wrappers.<ResultRevEntity>lambdaQuery()
                .eq(ResultRevEntity::getJobId, jobId)
                .orderByDesc(ResultRevEntity::getRevNo)
                .last("LIMIT 1")
        );
        if (latest != null) {
            throw new CandidateValidationException(
                "PUBLISH_STATE_CONFLICT"
            );
        }
        return 1;
    }

    private void insertRevision(
        ParseJobEntity job,
        CandidateBundle bundle,
        int revision,
        String checkReport,
        Integer pageCount,
        LocalDateTime now
    ) {
        ResultRevEntity entity = new ResultRevEntity();
        entity.setJobId(job.getJobId());
        entity.setRevNo(revision);
        entity.setSchemaVer(job.getApiVer());
        entity.setPageCount(pageCount);
        entity.setCheckReport(checkReport);
        entity.setQualityScore(
            bundle.candidate().quality().qualityScore()
                .setScale(4, RoundingMode.HALF_UP)
        );
        entity.setPublishedAt(now);
        requireInserted(
            resultRevMapper.insert(entity),
            "PUBLISH_FAILED"
        );
    }

    private void insertBlocksAndAnchors(
        ParseJobEntity job,
        CandidateBundle bundle,
        int revision
    ) {
        List<CandidateDocument.Block> blocks = new ArrayList<>(
            bundle.candidate().blocks()
        );
        blocks.sort(
            Comparator.comparing(CandidateDocument.Block::readOrder)
        );

        for (CandidateDocument.Block block : blocks) {
            ContentBlockEntity entity = new ContentBlockEntity();
            entity.setJobId(job.getJobId());
            entity.setRevNo(revision);
            entity.setBlockNo(block.blockNo());
            entity.setReadOrder(block.readOrder());
            entity.setBlockType(block.type());
            entity.setParentNo(block.parentNo());
            entity.setHeadingLevel(block.headingLevel());
            entity.setBodyText(block.text());
            entity.setConfidence(block.confidence());
            requireInserted(
                contentBlockMapper.insert(entity),
                "PUBLISH_FAILED"
            );
        }

        for (CandidateDocument.Block block : blocks) {
            for (CandidateDocument.Anchor anchor : block.anchors()) {
                SourceAnchorEntity entity = new SourceAnchorEntity();
                entity.setJobId(job.getJobId());
                entity.setRevNo(revision);
                entity.setBlockNo(block.blockNo());
                entity.setPartNo(anchor.partNo());
                entity.setKind(anchor.kind());
                entity.setPageNo(anchor.pageNo());
                entity.setBbox(writeJson(anchor.bbox()));
                entity.setSheetName(anchor.sheetName());
                entity.setCellRange(anchor.cellRange());
                entity.setNodePath(anchor.nodePath());
                requireInserted(
                    sourceAnchorMapper.insert(entity),
                    "PUBLISH_FAILED"
                );
            }
        }
    }

    private void insertAssets(
        ParseJobEntity job,
        CandidateBundle bundle,
        PreparedObjects staged,
        int revision
    ) {
        List<CandidateDocument.Asset> assets = new ArrayList<>(
            bundle.candidate().assets()
        );
        assets.sort(
            Comparator.comparing(CandidateDocument.Asset::blockNo)
        );

        for (CandidateDocument.Asset asset : assets) {
            StagedAsset stagedAsset =
                staged.assets().get(asset.blockNo());
            if (stagedAsset == null) {
                throw new StalePublishException();
            }
            AssetEntity entity = new AssetEntity();
            entity.setJobId(job.getJobId());
            entity.setRevNo(revision);
            entity.setBlockNo(asset.blockNo());
            entity.setAssetType(asset.assetType());
            entity.setFileName(stagedAsset.fileName());
            entity.setObjectKey(stagedAsset.objectKey());
            entity.setSha256(stagedAsset.sha256());
            entity.setMimeType(asset.mimeType());
            entity.setCaption(asset.caption());
            entity.setConfidence(asset.confidence());
            requireInserted(
                assetMapper.insert(entity),
                "PUBLISH_FAILED"
            );
        }
    }

    private void insertIssues(
        ParseJobEntity job,
        CandidateBundle bundle,
        int revision
    ) {
        List<CandidateDocument.Issue> issues = new ArrayList<>(
            bundle.candidate().quality().issues()
        );
        issues.sort(
            Comparator.comparing(CandidateDocument.Issue::issueNo)
        );
        for (CandidateDocument.Issue issue : issues) {
            QualityIssueEntity entity = new QualityIssueEntity();
            entity.setJobId(job.getJobId());
            entity.setRevNo(revision);
            entity.setIssueNo(issue.issueNo());
            entity.setBlockNo(issue.blockNo());
            entity.setPartNo(issue.partNo());
            entity.setRuleCode(issue.ruleCode());
            entity.setSeverity(issue.severity());
            entity.setReason(issue.reason());
            requireInserted(
                qualityIssueMapper.insert(entity),
                "PUBLISH_FAILED"
            );
        }
    }

    private void persistSteps(
        ParseJobEntity job,
        CandidateBundle bundle,
        PreparedObjects staged,
        int revision
    ) {
        List<ProcessStepEntity> existing =
            processStepMapper.selectList(
                Wrappers.<ProcessStepEntity>lambdaQuery()
                    .eq(ProcessStepEntity::getJobId, job.getJobId())
            );
        Map<Integer, ProcessStepEntity> byNumber = new HashMap<>();
        for (ProcessStepEntity step : existing) {
            byNumber.put(step.getStepNo(), step);
        }

        Set<Integer> bundleNumbers = new HashSet<>();
        for (AgentStep step : bundle.steps()) {
            bundleNumbers.add(step.stepNo());
            String snapshotKey =
                staged.snapshotKeys().get(step.stepNo());
            if (snapshotKey == null) {
                throw new StalePublishException();
            }

            ProcessStepEntity current = byNumber.get(step.stepNo());
            if (current == null) {
                ProcessStepEntity entity = toStepEntity(
                    job.getJobId(),
                    step,
                    snapshotKey,
                    revision
                );
                requireInserted(
                    processStepMapper.insert(entity),
                    "PUBLISH_FAILED"
                );
            } else {
                LambdaUpdateWrapper<ProcessStepEntity> update =
                    Wrappers.<ProcessStepEntity>lambdaUpdate()
                        .eq(
                            ProcessStepEntity::getJobId,
                            job.getJobId()
                        )
                        .eq(
                            ProcessStepEntity::getStepNo,
                            step.stepNo()
                        )
                        .set(
                            ProcessStepEntity::getSnapshotKey,
                            snapshotKey
                        )
                        .set(
                            ProcessStepEntity::getSourceRev,
                            null
                        )
                        .set(
                            ProcessStepEntity::getOutputRev,
                            revision
                        );
                if (processStepMapper.update(null, update) != 1) {
                    throw new StalePublishException();
                }
            }
        }
        if (!bundleNumbers.containsAll(byNumber.keySet())) {
            throw new StalePublishException();
        }
    }

    private ProcessStepEntity toStepEntity(
        long jobId,
        AgentStep step,
        String snapshotKey,
        int revision
    ) {
        ProcessStepEntity entity = new ProcessStepEntity();
        entity.setJobId(jobId);
        entity.setStepNo(step.stepNo());
        entity.setStepCode(step.stepCode());
        entity.setAttempt(step.attempt());
        entity.setCallKind(step.callKind());
        entity.setOutcome(step.outcome());
        entity.setActorId("agent");
        entity.setBeforeValue(writeJson(step.beforeValue()));
        entity.setAfterValue(writeJson(step.afterValue()));
        entity.setCanRestore(step.canRestore());
        entity.setReason(step.reason());
        entity.setSnapshotKey(snapshotKey);
        entity.setSourceRev(null);
        entity.setOutputRev(revision);
        entity.setStartedAt(toUtc(step.startedAt()));
        entity.setEndedAt(toUtc(step.endedAt()));
        return entity;
    }

    private void markFailedSafely(
        ClaimedJob claimed,
        String rawErrorCode
    ) {
        try {
            transactionTemplate.executeWithoutResult(status -> {
                LambdaUpdateWrapper<ParseJobEntity> update =
                    claimedUpdate(claimed)
                        .set(ParseJobEntity::getStatus, "FAILED")
                        .set(ParseJobEntity::getWorkerState, "FAILED")
                        .set(ParseJobEntity::getProgress, 100)
                        .set(
                            ParseJobEntity::getErrorCode,
                            normalizeErrorCode(rawErrorCode)
                        )
                        .set(
                            ParseJobEntity::getFinishedAt,
                            utcNow()
                        )
                        .set(ParseJobEntity::getLeaseUntil, null);
                int updated = parseJobMapper.update(null, update);
                if (updated != 1) {
                    logger.warn(
                        "Stale publish token rejected failure write "
                            + "jobId={} requestNo={}",
                        claimed.jobId(),
                        claimed.requestNo()
                    );
                }
            });
        } catch (RuntimeException ex) {
            logger.error(
                "Publish failure persistence failed jobId={} requestNo={} "
                    + "type={}",
                claimed.jobId(),
                claimed.requestNo(),
                ex.getClass().getSimpleName()
            );
        }
    }

    private void cleanupIfOwner(
        ClaimedJob claimed,
        List<String> objectKeys
    ) {
        if (objectKeys.isEmpty()) {
            return;
        }
        try {
            ParseJobEntity current = parseJobMapper.selectById(
                claimed.jobId()
            );
            if (!ownsClaim(current, claimed)) {
                return;
            }
            cleanupKeysQuietly(objectKeys);
        } catch (RuntimeException ex) {
            logger.warn(
                "Unable to verify publish claim before cleanup jobId={} "
                    + "requestNo={} type={}",
                claimed.jobId(),
                claimed.requestNo(),
                ex.getClass().getSimpleName()
            );
        }
    }

    private void cleanupKeysQuietly(List<String> objectKeys) {
        for (String key : objectKeys) {
            try {
                objectStorage.delete(key);
            } catch (IOException ignored) {
                // 无引用对象清理失败不影响主事务结果
            }
        }
    }

    private boolean ownsClaim(
        ParseJobEntity job,
        ClaimedJob claimed
    ) {
        return job != null
            && Objects.equals(job.getJobId(), claimed.jobId())
            && Objects.equals(job.getClaimToken(), claimed.claimToken())
            && "RUNNING".equals(job.getStatus())
            && "READY".equals(job.getWorkerState());
    }

    private LambdaUpdateWrapper<ParseJobEntity> claimedUpdate(
        ClaimedJob claimed
    ) {
        return Wrappers.<ParseJobEntity>lambdaUpdate()
            .eq(ParseJobEntity::getJobId, claimed.jobId())
            .eq(ParseJobEntity::getClaimToken, claimed.claimToken())
            .eq(ParseJobEntity::getStatus, "RUNNING")
            .eq(ParseJobEntity::getWorkerState, "READY");
    }

    private boolean renewLease(ClaimedJob claimed) {
        Boolean updated = transactionTemplate.execute(status -> {
            LambdaUpdateWrapper<ParseJobEntity> update =
                claimedUpdate(claimed)
                    .set(
                        ParseJobEntity::getLeaseUntil,
                        leaseUntil(utcNow())
                    );
            return parseJobMapper.update(null, update) == 1;
        });
        return Boolean.TRUE.equals(updated);
    }

    private void requireInserted(int count, String code) {
        if (count != 1) {
            throw new CandidateValidationException(code);
        }
    }

    private String writeJson(Object value) {
        if (value == null
            || value instanceof JsonNode node && node.isNull()) {
            return null;
        }
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new CandidateValidationException("CANDIDATE_INVALID");
        }
    }

    private LocalDateTime leaseUntil(LocalDateTime now) {
        return now.plusNanos(
            Math.multiplyExact(
                properties.leaseDurationMs(),
                1_000_000L
            )
        );
    }

    private LocalDateTime utcNow() {
        return LocalDateTime.now(Clock.systemUTC());
    }

    private LocalDateTime toUtc(Instant instant) {
        return LocalDateTime.ofInstant(instant, ZoneOffset.UTC);
    }

    private String normalizeErrorCode(String raw) {
        String value = raw == null ? "" : raw.trim();
        value = value.replaceAll("[^A-Za-z0-9_-]", "_")
            .toUpperCase(Locale.ROOT);
        if (value.isBlank() || value.replace("_", "").isBlank()) {
            return "PUBLISH_FAILED";
        }
        return value.length() > 48 ? value.substring(0, 48) : value;
    }

    private void deleteQuietly(Path file) {
        if (file == null) {
            return;
        }
        try {
            Files.deleteIfExists(file);
        } catch (IOException ignored) {
            // 临时文件清理失败不影响发布状态
        }
    }

    private record ClaimedJob(
        long jobId,
        String requestNo,
        String claimToken,
        String bundleKey,
        byte[] bundleSha256
    ) {
    }

    private record StagedAsset(
        CandidateDocument.Asset asset,
        String objectKey,
        byte[] sha256,
        String fileName
    ) {
    }

    private record PreparedObjects(
        Map<Integer, StagedAsset> assets,
        Map<Integer, String> snapshotKeys,
        List<String> objectKeys,
        String checkReportJson
    ) {
    }

    private static final class RetryablePublishException
        extends RuntimeException {

        private final String code;

        private RetryablePublishException(String code) {
            super(code, null, false, false);
            this.code = code;
        }

        private String getCode() {
            return code;
        }
    }

    private static final class StalePublishException
        extends RuntimeException {

        private StalePublishException() {
            super(null, null, false, false);
        }
    }
}
