package org.parsedock.trace.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.publish.CandidateDocument;
import org.parsedock.result.dto.ResultDocumentResponse;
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
import org.parsedock.result.service.PublishedReportReader;
import org.parsedock.result.service.ResultAccessService;
import org.parsedock.result.service.ResultQueryService;
import org.parsedock.result.service.StoredObjectException;
import org.parsedock.result.service.StoredObjectReader;
import org.parsedock.security.AccessLevel;
import org.parsedock.task.dto.RunResponse;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ParseTaskEntity;
import org.parsedock.task.entity.ProcessStepEntity;
import org.parsedock.task.mapper.ParseJobMapper;
import org.parsedock.task.mapper.ParseTaskMapper;
import org.parsedock.task.mapper.ProcessStepMapper;
import org.parsedock.trace.dto.RestoreRequest;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

@Service
@Profile("!mock")
public class RestoreService {

    private final ResultAccessService accessService;
    private final ResultQueryService queryService;
    private final RestoreCandidateLoader candidateLoader;
    private final StoredObjectReader storedObjectReader;
    private final ObjectStorage objectStorage;
    private final ParseJobMapper parseJobMapper;
    private final ParseTaskMapper parseTaskMapper;
    private final ProcessStepMapper processStepMapper;
    private final ResultRevMapper resultRevMapper;
    private final ContentBlockMapper contentBlockMapper;
    private final SourceAnchorMapper sourceAnchorMapper;
    private final AssetMapper assetMapper;
    private final QualityIssueMapper qualityIssueMapper;
    private final ObjectMapper objectMapper;
    private final TransactionTemplate transactionTemplate;

    public RestoreService(
        ResultAccessService accessService,
        ResultQueryService queryService,
        RestoreCandidateLoader candidateLoader,
        StoredObjectReader storedObjectReader,
        ObjectStorage objectStorage,
        ParseJobMapper parseJobMapper,
        ParseTaskMapper parseTaskMapper,
        ProcessStepMapper processStepMapper,
        ResultRevMapper resultRevMapper,
        ContentBlockMapper contentBlockMapper,
        SourceAnchorMapper sourceAnchorMapper,
        AssetMapper assetMapper,
        QualityIssueMapper qualityIssueMapper,
        ObjectMapper objectMapper,
        PlatformTransactionManager transactionManager
    ) {
        this.accessService = accessService;
        this.queryService = queryService;
        this.candidateLoader = candidateLoader;
        this.storedObjectReader = storedObjectReader;
        this.objectStorage = objectStorage;
        this.parseJobMapper = parseJobMapper;
        this.parseTaskMapper = parseTaskMapper;
        this.processStepMapper = processStepMapper;
        this.resultRevMapper = resultRevMapper;
        this.contentBlockMapper = contentBlockMapper;
        this.sourceAnchorMapper = sourceAnchorMapper;
        this.assetMapper = assetMapper;
        this.qualityIssueMapper = qualityIssueMapper;
        this.objectMapper = objectMapper;
        this.transactionTemplate =
            new TransactionTemplate(transactionManager);
    }

    public RunResponse restore(
        String userId,
        String requestNo,
        RestoreRequest request
    ) {
        validateRequest(request);
        ResultAccessService.AccessibleRun run =
            accessService.requireOwner(userId, requestNo);
        if (request.getSourceRev() != null) {
            return restoreRevision(
                run.job(),
                userId,
                request.getExpectedRev(),
                request.getSourceRev()
            );
        }
        return restoreStep(
            run.job(),
            userId,
            request.getExpectedRev(),
            request.getStepNo()
        );
    }

    private RunResponse restoreRevision(
        ParseJobEntity job,
        String userId,
        int expectedRev,
        int sourceRev
    ) {
        ResultQueryService.RevisionContext source =
            queryService.loadContext(
                userId,
                job.getRequestNo(),
                sourceRev
            );
        verifySourceObjects(job.getRequestNo(), source);

        SourcePlan plan = new SourcePlan(
            source.blocks(),
            source.anchors(),
            source.assets(),
            source.issues(),
            source.quality()
        );
        try {
            RunResponse response = transactionTemplate.execute(status ->
                publishRestoredRevision(
                    job,
                    userId,
                    expectedRev,
                    sourceRev,
                    plan
                )
            );
            if (response == null) {
                throw restoreFailed();
            }
            return response;
        } catch (RestoreConflictException ex) {
            throw revisionConflict();
        } catch (ApiException ex) {
            throw ex;
        } catch (DataAccessException ex) {
            throw restoreFailed();
        }
    }

    private RunResponse restoreStep(
        ParseJobEntity job,
        String userId,
        int expectedRev,
        int sourceStepNo
    ) {
        ProcessStepEntity sourceStep = processStepMapper.selectOne(
            Wrappers.<ProcessStepEntity>lambdaQuery()
                .eq(ProcessStepEntity::getJobId, job.getJobId())
                .eq(ProcessStepEntity::getStepNo, sourceStepNo)
                .last("LIMIT 1")
        );
        if (sourceStep == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "STEP_NOT_FOUND",
                "恢复步骤不存在",
                false
            );
        }

        RestoreCandidateLoader.PreparedRestore prepared =
            candidateLoader.prepare(job, sourceStep);
        boolean committed = false;
        try {
            StepPlan plan = new StepPlan(
                sourceStepNo,
                prepared
            );
            RunResponse response = transactionTemplate.execute(status ->
                publishStepRestore(
                    job,
                    userId,
                    expectedRev,
                    plan
                )
            );
            if (response == null) {
                throw restoreFailed();
            }
            committed = true;
            return response;
        } catch (RestoreConflictException ex) {
            throw revisionConflict();
        } catch (DataAccessException ex) {
            throw restoreFailed();
        } finally {
            if (!committed) {
                cleanupKeys(prepared.stagedKeys());
            }
        }
    }

    private RunResponse publishRestoredRevision(
        ParseJobEntity originalJob,
        String userId,
        int expectedRev,
        int sourceRev,
        SourcePlan plan
    ) {
        ParseJobEntity job = lockJob(originalJob.getJobId());
        ensureExpectedRevision(job.getJobId(), expectedRev);
        int newRev = expectedRev + 1;
        LocalDateTime now = utcNow();

        ResultRevEntity source = resultRevMapper.selectOne(
            Wrappers.<ResultRevEntity>lambdaQuery()
                .eq(ResultRevEntity::getJobId, job.getJobId())
                .eq(ResultRevEntity::getRevNo, sourceRev)
                .last("LIMIT 1")
        );
        if (source == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "REVISION_NOT_FOUND",
                "恢复来源版本不存在",
                false
            );
        }

        ResultRevEntity revision = new ResultRevEntity();
        revision.setJobId(job.getJobId());
        revision.setRevNo(newRev);
        revision.setRestoredFrom(sourceRev);
        revision.setSchemaVer(source.getSchemaVer());
        revision.setPageCount(source.getPageCount());
        revision.setCheckReport(source.getCheckReport());
        revision.setQualityScore(source.getQualityScore());
        revision.setPublishedAt(now);
        requireInserted(resultRevMapper.insert(revision));

        for (ContentBlockEntity block : plan.blocks()) {
            ContentBlockEntity copy = copyBlock(block, newRev);
            requireInserted(contentBlockMapper.insert(copy));
        }
        for (SourceAnchorEntity anchor : plan.anchors()) {
            SourceAnchorEntity copy = copyAnchor(anchor, newRev);
            requireInserted(sourceAnchorMapper.insert(copy));
        }
        for (AssetEntity asset : plan.assets()) {
            AssetEntity copy = copyAsset(asset, newRev);
            requireInserted(assetMapper.insert(copy));
        }
        for (QualityIssueEntity issue : plan.issues()) {
            QualityIssueEntity copy = copyIssue(issue, newRev);
            requireInserted(qualityIssueMapper.insert(copy));
        }

        String status = warned(plan.quality()) ? "WARNED" : "DONE";
        insertRestoreStep(
            job,
            userId,
            expectedRev,
            sourceRev,
            null,
            newRev,
            status,
            now
        );
        updateJobTerminal(job.getJobId(), status);
        return toRunResponse(job, newRev, status);
    }

    private RunResponse publishStepRestore(
        ParseJobEntity originalJob,
        String userId,
        int expectedRev,
        StepPlan plan
    ) {
        ParseJobEntity job = lockJob(originalJob.getJobId());
        ensureExpectedRevision(job.getJobId(), expectedRev);
        ProcessStepEntity sourceStep = processStepMapper.selectOne(
            Wrappers.<ProcessStepEntity>lambdaQuery()
                .eq(ProcessStepEntity::getJobId, job.getJobId())
                .eq(ProcessStepEntity::getStepNo, plan.sourceStepNo())
                .last("LIMIT 1")
        );
        if (sourceStep == null
            || !Boolean.TRUE.equals(sourceStep.getCanRestore())) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "STEP_NOT_RESTORABLE",
                "当前步骤没有可恢复的完整快照",
                false
            );
        }

        int newRev = expectedRev + 1;
        LocalDateTime now = utcNow();
        CandidateDocument candidate =
            plan.prepared().candidate();
        ResultRevEntity revision = new ResultRevEntity();
        revision.setJobId(job.getJobId());
        revision.setRevNo(newRev);
        revision.setRestoredFrom(null);
        revision.setSchemaVer(job.getApiVer());
        revision.setPageCount(plan.prepared().pageCount());
        revision.setCheckReport(plan.prepared().checkReportJson());
        revision.setQualityScore(
            candidate.quality().qualityScore()
                .setScale(4, RoundingMode.HALF_UP)
        );
        revision.setPublishedAt(now);
        requireInserted(resultRevMapper.insert(revision));

        insertCandidateContent(job, candidate, plan.prepared(), newRev);

        String status = warned(candidate.quality())
            ? "WARNED"
            : "DONE";
        insertRestoreStep(
            job,
            userId,
            expectedRev,
            null,
            plan.sourceStepNo(),
            newRev,
            status,
            now
        );
        updateJobTerminal(job.getJobId(), status);
        return toRunResponse(job, newRev, status);
    }

    private void insertCandidateContent(
        ParseJobEntity job,
        CandidateDocument candidate,
        RestoreCandidateLoader.PreparedRestore prepared,
        int revNo
    ) {
        Map<Integer, RestoreCandidateLoader.StagedAsset> assets =
            new HashMap<>();
        for (RestoreCandidateLoader.StagedAsset asset :
            prepared.assets()) {
            assets.put(asset.asset().blockNo(), asset);
        }

        for (CandidateDocument.Block block : candidate.blocks()) {
            ContentBlockEntity entity = new ContentBlockEntity();
            entity.setJobId(job.getJobId());
            entity.setRevNo(revNo);
            entity.setBlockNo(block.blockNo());
            entity.setReadOrder(block.readOrder());
            entity.setBlockType(block.type());
            entity.setParentNo(block.parentNo());
            entity.setHeadingLevel(block.headingLevel());
            entity.setBodyText(block.text());
            entity.setConfidence(block.confidence());
            requireInserted(contentBlockMapper.insert(entity));

            for (CandidateDocument.Anchor anchor : block.anchors()) {
                SourceAnchorEntity anchorEntity =
                    new SourceAnchorEntity();
                anchorEntity.setJobId(job.getJobId());
                anchorEntity.setRevNo(revNo);
                anchorEntity.setBlockNo(block.blockNo());
                anchorEntity.setPartNo(anchor.partNo());
                anchorEntity.setKind(anchor.kind());
                anchorEntity.setPageNo(anchor.pageNo());
                anchorEntity.setBbox(writeJson(anchor.bbox()));
                anchorEntity.setSheetName(anchor.sheetName());
                anchorEntity.setCellRange(anchor.cellRange());
                anchorEntity.setNodePath(anchor.nodePath());
                requireInserted(
                    sourceAnchorMapper.insert(anchorEntity)
                );
            }
        }

        List<CandidateDocument.Asset> candidateAssets =
            new ArrayList<>(candidate.assets());
        candidateAssets.sort(
            Comparator.comparing(CandidateDocument.Asset::blockNo)
        );
        for (CandidateDocument.Asset asset : candidateAssets) {
            RestoreCandidateLoader.StagedAsset staged =
                assets.get(asset.blockNo());
            if (staged == null) {
                throw new ApiException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "INVALID_SNAPSHOT",
                    "恢复候选资产不完整",
                    false
                );
            }
            AssetEntity entity = new AssetEntity();
            entity.setJobId(job.getJobId());
            entity.setRevNo(revNo);
            entity.setBlockNo(asset.blockNo());
            entity.setAssetType(asset.assetType());
            entity.setFileName(staged.fileName());
            entity.setObjectKey(staged.objectKey());
            entity.setSha256(staged.sha256());
            entity.setMimeType(asset.mimeType());
            entity.setCaption(asset.caption());
            entity.setConfidence(asset.confidence());
            requireInserted(assetMapper.insert(entity));
        }

        List<CandidateDocument.Issue> issues =
            new ArrayList<>(candidate.quality().issues());
        issues.sort(
            Comparator.comparing(CandidateDocument.Issue::issueNo)
        );
        for (CandidateDocument.Issue issue : issues) {
            QualityIssueEntity entity = new QualityIssueEntity();
            entity.setJobId(job.getJobId());
            entity.setRevNo(revNo);
            entity.setIssueNo(issue.issueNo());
            entity.setBlockNo(issue.blockNo());
            entity.setPartNo(issue.partNo());
            entity.setRuleCode(issue.ruleCode());
            entity.setSeverity(issue.severity());
            entity.setReason(issue.reason());
            requireInserted(qualityIssueMapper.insert(entity));
        }
    }

    private void insertRestoreStep(
        ParseJobEntity job,
        String userId,
        int expectedRev,
        Integer sourceRev,
        Integer restoredStepNo,
        int newRev,
        String status,
        LocalDateTime now
    ) {
        ProcessStepEntity latest = processStepMapper.selectOne(
            Wrappers.<ProcessStepEntity>lambdaQuery()
                .eq(ProcessStepEntity::getJobId, job.getJobId())
                .orderByDesc(ProcessStepEntity::getStepNo)
                .last("LIMIT 1")
        );
        int nextStepNo = latest == null ? 1 : latest.getStepNo() + 1;

        Map<String, Object> before = new LinkedHashMap<>();
        before.put("expected_rev", expectedRev);
        if (sourceRev != null) {
            before.put("source_rev", sourceRev);
        } else {
            before.put("step_no", restoredStepNo);
        }
        Map<String, Object> after = new LinkedHashMap<>();
        after.put("rev_no", newRev);
        after.put("restored_from", sourceRev);

        ProcessStepEntity step = new ProcessStepEntity();
        step.setJobId(job.getJobId());
        step.setStepNo(nextStepNo);
        step.setStepCode("RESTORE");
        step.setAttempt(1);
        step.setCallKind(null);
        step.setOutcome("OK");
        step.setActorId(userId);
        step.setBeforeValue(writeJson(before));
        step.setAfterValue(writeJson(after));
        step.setCanRestore(false);
        step.setReason(
            sourceRev != null
                ? "按历史版本恢复"
                : "按步骤前快照恢复"
        );
        step.setSnapshotKey(null);
        step.setSourceRev(
            sourceRev != null ? sourceRev : expectedRev
        );
        step.setOutputRev(newRev);
        step.setStartedAt(now);
        step.setEndedAt(now);
        requireInserted(processStepMapper.insert(step));
    }

    private void updateJobTerminal(long jobId, String status) {
        LambdaUpdateWrapper<ParseJobEntity> update =
            Wrappers.<ParseJobEntity>lambdaUpdate()
                .eq(ParseJobEntity::getJobId, jobId)
                .set(ParseJobEntity::getStatus, status)
                .set(ParseJobEntity::getProgress, 100)
                .set(ParseJobEntity::getErrorCode, null);
        if (parseJobMapper.update(null, update) != 1) {
            throw new RestoreConflictException();
        }
    }

    private RunResponse toRunResponse(
        ParseJobEntity job,
        int revNo,
        String status
    ) {
        ParseTaskEntity task = parseTaskMapper.selectById(job.getTaskId());
        boolean archived = task != null && task.getArchivedAt() != null;
        return new RunResponse(
            job.getRequestNo(),
            String.valueOf(job.getTaskId()),
            String.valueOf(job.getFileId()),
            revNo,
            status,
            100,
            null,
            archived,
            AccessLevel.FULL
        );
    }

    private ParseJobEntity lockJob(long jobId) {
        ParseJobEntity job = parseJobMapper.selectOne(
            Wrappers.<ParseJobEntity>lambdaQuery()
                .eq(ParseJobEntity::getJobId, jobId)
                .last("FOR UPDATE")
        );
        if (job == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "RUN_NOT_FOUND",
                "解析运行不存在",
                false
            );
        }
        return job;
    }

    private void ensureExpectedRevision(long jobId, int expectedRev) {
        ResultRevEntity latest = resultRevMapper.selectOne(
            Wrappers.<ResultRevEntity>lambdaQuery()
                .eq(ResultRevEntity::getJobId, jobId)
                .orderByDesc(ResultRevEntity::getRevNo)
                .last("LIMIT 1")
        );
        if (latest == null
            || !Objects.equals(latest.getRevNo(), expectedRev)) {
            throw new RestoreConflictException();
        }
    }

    private void verifySourceObjects(
        String requestNo,
        ResultQueryService.RevisionContext source
    ) {
        try {
            for (AssetEntity asset : source.assets()) {
                storedObjectReader.verifyPublished(
                    asset.getObjectKey(),
                    requestNo,
                    asset.getSha256(),
                    -1
                );
            }
            for (PublishedReportReader.PreviewFile preview :
                source.report().previews()) {
                storedObjectReader.verifyPublished(
                    preview.objectKey(),
                    requestNo,
                    preview.sha256(),
                    preview.sizeBytes()
                );
            }
        } catch (StoredObjectException ex) {
            if (ex.getReason()
                == StoredObjectException.Reason.UNAVAILABLE) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "STORAGE_UNAVAILABLE",
                    "恢复来源存储暂不可用",
                    true
                );
            }
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "RESTORE_SOURCE_INVALID",
                "恢复来源完整性校验失败",
                false
            );
        }
    }

    private void validateRequest(RestoreRequest request) {
        if (request == null
            || request.getExpectedRev() == null
            || request.getExpectedRev() < 1
            || (request.getSourceRev() == null)
                == (request.getStepNo() == null)
            || (request.getSourceRev() != null
                && request.getSourceRev() < 1)
            || (request.getStepNo() != null
                && request.getStepNo() < 1)) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_RESTORE_REQUEST",
                "expected_rev 必填，且 source_rev 与 step_no 必须二选一",
                false
            );
        }
    }

    private boolean warned(ResultDocumentResponse.Quality quality) {
        return quality.warned() != null && quality.warned() > 0
            || quality.issues().stream().anyMatch(
                issue -> "WARN".equals(issue.severity())
            );
    }

    private boolean warned(CandidateDocument.Quality quality) {
        return quality.warned() != null && quality.warned() > 0
            || quality.issues().stream().anyMatch(
                issue -> "WARN".equals(issue.severity())
            );
    }

    private ContentBlockEntity copyBlock(
        ContentBlockEntity source,
        int revNo
    ) {
        ContentBlockEntity copy = new ContentBlockEntity();
        copy.setJobId(source.getJobId());
        copy.setRevNo(revNo);
        copy.setBlockNo(source.getBlockNo());
        copy.setReadOrder(source.getReadOrder());
        copy.setBlockType(source.getBlockType());
        copy.setParentNo(source.getParentNo());
        copy.setHeadingLevel(source.getHeadingLevel());
        copy.setBodyText(source.getBodyText());
        copy.setConfidence(source.getConfidence());
        return copy;
    }

    private SourceAnchorEntity copyAnchor(
        SourceAnchorEntity source,
        int revNo
    ) {
        SourceAnchorEntity copy = new SourceAnchorEntity();
        copy.setJobId(source.getJobId());
        copy.setRevNo(revNo);
        copy.setBlockNo(source.getBlockNo());
        copy.setPartNo(source.getPartNo());
        copy.setKind(source.getKind());
        copy.setPageNo(source.getPageNo());
        copy.setBbox(source.getBbox());
        copy.setSheetName(source.getSheetName());
        copy.setCellRange(source.getCellRange());
        copy.setNodePath(source.getNodePath());
        return copy;
    }

    private AssetEntity copyAsset(AssetEntity source, int revNo) {
        AssetEntity copy = new AssetEntity();
        copy.setJobId(source.getJobId());
        copy.setRevNo(revNo);
        copy.setBlockNo(source.getBlockNo());
        copy.setAssetType(source.getAssetType());
        copy.setFileName(source.getFileName());
        copy.setObjectKey(source.getObjectKey());
        copy.setSha256(source.getSha256());
        copy.setMimeType(source.getMimeType());
        copy.setCaption(source.getCaption());
        copy.setConfidence(source.getConfidence());
        return copy;
    }

    private QualityIssueEntity copyIssue(
        QualityIssueEntity source,
        int revNo
    ) {
        QualityIssueEntity copy = new QualityIssueEntity();
        copy.setJobId(source.getJobId());
        copy.setRevNo(revNo);
        copy.setIssueNo(source.getIssueNo());
        copy.setBlockNo(source.getBlockNo());
        copy.setPartNo(source.getPartNo());
        copy.setRuleCode(source.getRuleCode());
        copy.setSeverity(source.getSeverity());
        copy.setReason(source.getReason());
        return copy;
    }

    private void requireInserted(int count) {
        if (count != 1) {
            throw new RestoreConflictException();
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
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "RESULT_DATA_INVALID",
                "恢复步骤无法序列化",
                false
            );
        }
    }

    private void cleanupKeys(List<String> keys) {
        for (String key : keys) {
            try {
                objectStorage.delete(key);
            } catch (IOException ignored) {
                // 无引用恢复对象清理失败不覆盖原始异常
            }
        }
    }

    private LocalDateTime utcNow() {
        return LocalDateTime.now(Clock.systemUTC());
    }

    private ApiException revisionConflict() {
        return new ApiException(
            HttpStatus.CONFLICT,
            "REV_CONFLICT",
            "版本已更新，请重新核对。",
            false
        );
    }

    private ApiException restoreFailed() {
        return new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "RESTORE_FAILED",
            "恢复事务暂不可用",
            true
        );
    }

    private record SourcePlan(
        List<ContentBlockEntity> blocks,
        List<SourceAnchorEntity> anchors,
        List<AssetEntity> assets,
        List<QualityIssueEntity> issues,
        ResultDocumentResponse.Quality quality
    ) {
    }

    private record StepPlan(
        int sourceStepNo,
        RestoreCandidateLoader.PreparedRestore prepared
    ) {
    }

    private static final class RestoreConflictException
        extends RuntimeException {

        private RestoreConflictException() {
            super(null, null, false, false);
        }
    }
}
