package org.parsedock.result.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.parsedock.result.dto.LocationResponse;
import org.parsedock.result.dto.ResultDocumentResponse;
import org.parsedock.result.dto.RevisionResponse;
import org.parsedock.result.dto.StepResponse;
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
import org.parsedock.security.AccessLevel;
import org.parsedock.security.AppUserPrincipal;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ProcessStepEntity;
import org.parsedock.task.mapper.ProcessStepMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

@Service
@Profile("!mock")
public class ResultQueryService {

    private static final BigDecimal SCORE_TOLERANCE =
        new BigDecimal("0.0001");

    private final ResultAccessService accessService;
    private final PublishedReportReader reportReader;
    private final ResultRevMapper resultRevMapper;
    private final ContentBlockMapper contentBlockMapper;
    private final SourceAnchorMapper sourceAnchorMapper;
    private final AssetMapper assetMapper;
    private final QualityIssueMapper qualityIssueMapper;
    private final ProcessStepMapper processStepMapper;
    private final ObjectMapper objectMapper;

    public ResultQueryService(
        ResultAccessService accessService,
        PublishedReportReader reportReader,
        ResultRevMapper resultRevMapper,
        ContentBlockMapper contentBlockMapper,
        SourceAnchorMapper sourceAnchorMapper,
        AssetMapper assetMapper,
        QualityIssueMapper qualityIssueMapper,
        ProcessStepMapper processStepMapper,
        ObjectMapper objectMapper
    ) {
        this.accessService = accessService;
        this.reportReader = reportReader;
        this.resultRevMapper = resultRevMapper;
        this.contentBlockMapper = contentBlockMapper;
        this.sourceAnchorMapper = sourceAnchorMapper;
        this.assetMapper = assetMapper;
        this.qualityIssueMapper = qualityIssueMapper;
        this.processStepMapper = processStepMapper;
        this.objectMapper = objectMapper;
    }

    @Transactional(readOnly = true)
    public PageResponse<RevisionResponse> revisions(
        AppUserPrincipal principal,
        String requestNo,
        int page,
        int size
    ) {
        validatePagination(page, size);
        ResultAccessService.AccessibleRun run =
            accessService.requireLocationAccess(principal, requestNo);
        long jobId = run.job().getJobId();

        long total = resultRevMapper.selectCount(
            Wrappers.<ResultRevEntity>lambdaQuery()
                .eq(ResultRevEntity::getJobId, jobId)
        );
        long offset = (long) (page - 1) * size;
        List<ResultRevEntity> revisions = resultRevMapper.selectList(
            Wrappers.<ResultRevEntity>lambdaQuery()
                .eq(ResultRevEntity::getJobId, jobId)
                .orderByDesc(ResultRevEntity::getRevNo)
                .last("LIMIT " + size + " OFFSET " + offset)
        );

        List<RevisionResponse> items = revisions.stream()
            .map(revision -> toRevisionResponse(
                revision,
                run.accessLevel()
            ))
            .toList();
        return new PageResponse<>(items, total);
    }

    @Transactional(readOnly = true)
    public ResultDocumentResponse result(
        String userId,
        String requestNo,
        int revNo
    ) {
        return loadContext(userId, requestNo, revNo).document();
    }

    @Transactional(readOnly = true)
    public ResultDocumentResponse.Quality quality(
        String userId,
        String requestNo,
        int revNo
    ) {
        return loadContext(userId, requestNo, revNo).quality();
    }

    @Transactional(readOnly = true)
    public LocationResponse location(
        AppUserPrincipal principal,
        String requestNo,
        Integer requestedRevision
    ) {
        ResultAccessService.AccessibleRun run =
            accessService.requireLocationAccess(principal, requestNo);
        long jobId = run.job().getJobId();

        ResultRevEntity revision;
        if (requestedRevision == null) {
            revision = accessService.latestRevision(jobId);
            if (revision == null) {
                throw revisionNotFound();
            }
        } else {
            revision = accessService.requireRevision(
                jobId,
                requestedRevision
            );
        }

        List<QualityIssueEntity> issues = issues(jobId, revision.getRevNo());
        List<SourceAnchorEntity> anchors = anchors(
            jobId,
            revision.getRevNo()
        );
        Map<Integer, List<ResultDocumentResponse.Anchor>> byBlock =
            anchorsByBlock(anchors);

        Map<String, LinkedHashMap<String, ResultDocumentResponse.Anchor>>
            grouped = new LinkedHashMap<>();
        for (QualityIssueEntity issue : issues) {
            LinkedHashMap<String, ResultDocumentResponse.Anchor> targets =
                grouped.computeIfAbsent(
                    issue.getRuleCode(),
                    ignored -> new LinkedHashMap<>()
                );
            if (issue.getBlockNo() == null) {
                continue;
            }

            List<ResultDocumentResponse.Anchor> blockAnchors =
                byBlock.getOrDefault(issue.getBlockNo(), List.of());
            boolean matched = false;
            for (ResultDocumentResponse.Anchor anchor : blockAnchors) {
                if (issue.getPartNo() != null
                    && !issue.getPartNo().equals(anchor.partNo())) {
                    continue;
                }
                matched = true;
                targets.putIfAbsent(
                    issue.getBlockNo()
                        + ":"
                        + anchor.partNo()
                        + ":"
                        + anchor.kind(),
                    anchor
                );
            }
            if (issue.getPartNo() != null && !matched) {
                throw invalidData();
            }
        }

        List<LocationResponse.Location> locations = grouped.entrySet()
            .stream()
            .map(entry -> new LocationResponse.Location(
                entry.getKey(),
                List.copyOf(entry.getValue().values())
            ))
            .toList();
        return new LocationResponse(
            requestNo,
            revision.getRevNo(),
            locations
        );
    }

    @Transactional(readOnly = true)
    public RevisionContext loadContext(
        String userId,
        String requestNo,
        int revNo
    ) {
        ResultAccessService.AccessibleRun run =
            accessService.requireOwner(userId, requestNo);
        return loadContext(run, revNo);
    }

    private RevisionContext loadContext(
        ResultAccessService.AccessibleRun run,
        int revNo
    ) {
        ParseJobEntity job = run.job();
        ResultRevEntity revision =
            accessService.requireRevision(job.getJobId(), revNo);
        PublishedReportReader.ParsedReport report =
            reportReader.read(revision.getCheckReport());
        List<ContentBlockEntity> blocks = blocks(
            job.getJobId(),
            revNo
        );
        List<SourceAnchorEntity> anchors = anchors(
            job.getJobId(),
            revNo
        );
        List<AssetEntity> assets = assets(job.getJobId(), revNo);
        List<QualityIssueEntity> issues = issues(job.getJobId(), revNo);
        ResultDocumentResponse.Quality quality = buildQuality(
            revision,
            report.quality(),
            issues
        );
        ResultDocumentResponse document = buildDocument(
            job,
            revision,
            report,
            blocks,
            anchors,
            assets,
            quality
        );
        return new RevisionContext(
            job,
            revision,
            report,
            List.copyOf(blocks),
            List.copyOf(anchors),
            List.copyOf(assets),
            List.copyOf(issues),
            document,
            quality
        );
    }

    private ResultDocumentResponse buildDocument(
        ParseJobEntity job,
        ResultRevEntity revision,
        PublishedReportReader.ParsedReport report,
        List<ContentBlockEntity> blocks,
        List<SourceAnchorEntity> anchors,
        List<AssetEntity> assets,
        ResultDocumentResponse.Quality quality
    ) {
        Map<Integer, List<ResultDocumentResponse.Anchor>> anchorsByBlock =
            anchorsByBlock(anchors);
        List<ResultDocumentResponse.Block> blockResponses =
            new ArrayList<>(blocks.size());
        for (ContentBlockEntity block : blocks) {
            blockResponses.add(
                new ResultDocumentResponse.Block(
                    block.getBlockNo(),
                    block.getReadOrder(),
                    block.getBlockType(),
                    block.getParentNo(),
                    block.getHeadingLevel(),
                    block.getBodyText(),
                    block.getConfidence(),
                    anchorsByBlock.getOrDefault(
                        block.getBlockNo(),
                        List.of()
                    )
                )
            );
        }

        List<ResultDocumentResponse.Asset> assetResponses = assets.stream()
            .map(asset -> new ResultDocumentResponse.Asset(
                asset.getBlockNo(),
                asset.getAssetType(),
                "assets/" + asset.getFileName(),
                asset.getMimeType(),
                asset.getCaption(),
                asset.getConfidence()
            ))
            .toList();

        return new ResultDocumentResponse(
            job.getRequestNo(),
            revision.getSchemaVer(),
            revision.getPageCount(),
            List.copyOf(blockResponses),
            assetResponses,
            quality,
            revision.getRevNo()
        );
    }

    private ResultDocumentResponse.Quality buildQuality(
        ResultRevEntity revision,
        ResultDocumentResponse.Quality reported,
        List<QualityIssueEntity> persistedIssues
    ) {
        if (revision.getQualityScore() == null
            || reported.qualityScore() == null
            || reported.qualityScore().subtract(
                revision.getQualityScore()
            ).abs().compareTo(SCORE_TOLERANCE) > 0) {
            throw invalidData();
        }

        List<ResultDocumentResponse.Issue> dbIssues =
            persistedIssues.stream()
                .map(issue -> new ResultDocumentResponse.Issue(
                    issue.getIssueNo(),
                    issue.getBlockNo(),
                    issue.getPartNo(),
                    issue.getRuleCode(),
                    issue.getSeverity(),
                    issue.getReason()
                ))
                .toList();
        List<ResultDocumentResponse.Issue> reportedIssues =
            new ArrayList<>(reported.issues());
        reportedIssues.sort(
            Comparator.comparing(ResultDocumentResponse.Issue::issueNo)
        );
        if (!sameIssues(reportedIssues, dbIssues)) {
            throw invalidData();
        }

        return new ResultDocumentResponse.Quality(
            revision.getQualityScore(),
            reported.unit(),
            reported.checked(),
            reported.warned(),
            reported.ruleVer(),
            reported.checks(),
            dbIssues
        );
    }

    private boolean sameIssues(
        List<ResultDocumentResponse.Issue> left,
        List<ResultDocumentResponse.Issue> right
    ) {
        if (left.size() != right.size()) {
            return false;
        }
        for (int index = 0; index < left.size(); index++) {
            ResultDocumentResponse.Issue first = left.get(index);
            ResultDocumentResponse.Issue second = right.get(index);
            if (!Objects.equals(first.issueNo(), second.issueNo())
                || !Objects.equals(first.blockNo(), second.blockNo())
                || !Objects.equals(first.partNo(), second.partNo())
                || !Objects.equals(first.ruleCode(), second.ruleCode())
                || !Objects.equals(first.severity(), second.severity())
                || !Objects.equals(first.reason(), second.reason())) {
                return false;
            }
        }
        return true;
    }

    private Map<Integer, List<ResultDocumentResponse.Anchor>>
    anchorsByBlock(List<SourceAnchorEntity> anchors) {
        Map<Integer, List<ResultDocumentResponse.Anchor>> result =
            new LinkedHashMap<>();
        for (SourceAnchorEntity anchor : anchors) {
            result.computeIfAbsent(
                anchor.getBlockNo(),
                ignored -> new ArrayList<>()
            ).add(toAnchor(anchor));
        }
        return result;
    }

    private ResultDocumentResponse.Anchor toAnchor(
        SourceAnchorEntity anchor
    ) {
        if (anchor == null || anchor.getKind() == null
            || anchor.getPartNo() == null) {
            throw invalidData();
        }
        List<BigDecimal> bbox = null;
        if (anchor.getBbox() != null) {
            try {
                bbox = objectMapper.readValue(
                    anchor.getBbox(),
                    new TypeReference<List<BigDecimal>>() {
                    }
                );
            } catch (JsonProcessingException ex) {
                throw invalidData();
            }
            if (bbox == null || bbox.size() != 4) {
                throw invalidData();
            }
        }
        switch (anchor.getKind()) {
            case "PAGE" -> {
                if (anchor.getPageNo() == null
                    || anchor.getPageNo() <= 0
                    || bbox == null
                    || anchor.getSheetName() != null
                    || anchor.getCellRange() != null
                    || anchor.getNodePath() != null) {
                    throw invalidData();
                }
            }
            case "GRID" -> {
                if (anchor.getPageNo() != null
                    || bbox != null
                    || anchor.getCellRange() == null
                    || anchor.getNodePath() != null) {
                    throw invalidData();
                }
            }
            case "NODE" -> {
                if (anchor.getPageNo() != null
                    || bbox != null
                    || anchor.getSheetName() != null
                    || anchor.getCellRange() != null
                    || anchor.getNodePath() == null
                    || anchor.getNodePath().isBlank()) {
                    throw invalidData();
                }
            }
            default -> throw invalidData();
        }
        return new ResultDocumentResponse.Anchor(
            anchor.getPartNo(),
            anchor.getKind(),
            anchor.getPageNo(),
            bbox,
            anchor.getSheetName(),
            anchor.getCellRange(),
            anchor.getNodePath()
        );
    }

    @Transactional(readOnly = true)
    public List<StepResponse> stepsForRevision(
        long jobId,
        int revNo
    ) {
        List<ProcessStepEntity> entities = processStepMapper.selectList(
            Wrappers.<ProcessStepEntity>lambdaQuery()
                .eq(ProcessStepEntity::getJobId, jobId)
                .isNotNull(ProcessStepEntity::getOutputRev)
                .le(ProcessStepEntity::getOutputRev, revNo)
                .orderByAsc(ProcessStepEntity::getStepNo)
        );
        return entities.stream().map(this::toStep).toList();
    }

    @Transactional(readOnly = true)
    public PageResponse<StepResponse> steps(
        String userId,
        String requestNo,
        int page,
        int size
    ) {
        validatePagination(page, size);
        ResultAccessService.AccessibleRun run =
            accessService.requireOwner(userId, requestNo);
        long jobId = run.job().getJobId();
        long total = processStepMapper.selectCount(
            Wrappers.<ProcessStepEntity>lambdaQuery()
                .eq(ProcessStepEntity::getJobId, jobId)
        );
        long offset = (long) (page - 1) * size;
        List<ProcessStepEntity> entities =
            processStepMapper.selectList(
                Wrappers.<ProcessStepEntity>lambdaQuery()
                    .eq(ProcessStepEntity::getJobId, jobId)
                    .orderByAsc(ProcessStepEntity::getStepNo)
                    .last("LIMIT " + size + " OFFSET " + offset)
            );
        return new PageResponse<>(
            entities.stream().map(this::toStep).toList(),
            total
        );
    }

    private StepResponse toStep(ProcessStepEntity step) {
        if (step.getStartedAt() == null || step.getEndedAt() == null) {
            throw invalidData();
        }
        return new StepResponse(
            step.getStepNo(),
            step.getAttempt(),
            step.getStepCode(),
            step.getOutcome(),
            readJson(step.getBeforeValue()),
            readJson(step.getAfterValue()),
            step.getReason(),
            Boolean.TRUE.equals(step.getCanRestore()),
            step.getCallKind(),
            step.getStartedAt().toInstant(ZoneOffset.UTC),
            step.getEndedAt().toInstant(ZoneOffset.UTC)
        );
    }

    private JsonNode readJson(String value) {
        if (value == null) {
            return null;
        }
        try {
            JsonNode node = objectMapper.readTree(value);
            return node == null || node.isNull() ? null : node;
        } catch (JsonProcessingException ex) {
            throw invalidData();
        }
    }

    private RevisionResponse toRevisionResponse(
        ResultRevEntity revision,
        AccessLevel accessLevel
    ) {
        if (revision.getPublishedAt() == null) {
            throw invalidData();
        }
        return new RevisionResponse(
            revision.getRevNo(),
            revision.getPublishedAt().toInstant(ZoneOffset.UTC),
            revision.getPageCount(),
            revision.getRestoredFrom(),
            accessLevel
        );
    }

    private List<ContentBlockEntity> blocks(long jobId, int revNo) {
        return contentBlockMapper.selectList(
            Wrappers.<ContentBlockEntity>lambdaQuery()
                .eq(ContentBlockEntity::getJobId, jobId)
                .eq(ContentBlockEntity::getRevNo, revNo)
                .orderByAsc(ContentBlockEntity::getReadOrder)
        );
    }

    private List<SourceAnchorEntity> anchors(long jobId, int revNo) {
        return sourceAnchorMapper.selectList(
            Wrappers.<SourceAnchorEntity>lambdaQuery()
                .eq(SourceAnchorEntity::getJobId, jobId)
                .eq(SourceAnchorEntity::getRevNo, revNo)
                .orderByAsc(SourceAnchorEntity::getBlockNo)
                .orderByAsc(SourceAnchorEntity::getPartNo)
        );
    }

    private List<AssetEntity> assets(long jobId, int revNo) {
        return assetMapper.selectList(
            Wrappers.<AssetEntity>lambdaQuery()
                .eq(AssetEntity::getJobId, jobId)
                .eq(AssetEntity::getRevNo, revNo)
                .orderByAsc(AssetEntity::getBlockNo)
        );
    }

    private List<QualityIssueEntity> issues(long jobId, int revNo) {
        return qualityIssueMapper.selectList(
            Wrappers.<QualityIssueEntity>lambdaQuery()
                .eq(QualityIssueEntity::getJobId, jobId)
                .eq(QualityIssueEntity::getRevNo, revNo)
                .orderByAsc(QualityIssueEntity::getIssueNo)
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

    private ApiException invalidData() {
        return new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "RESULT_DATA_INVALID",
            "版本结果数据不可用",
            false
        );
    }

    private ApiException revisionNotFound() {
        return new ApiException(
            HttpStatus.NOT_FOUND,
            "REVISION_NOT_FOUND",
            "解析版本不存在",
            false
        );
    }

    public record RevisionContext(
        ParseJobEntity job,
        ResultRevEntity revision,
        PublishedReportReader.ParsedReport report,
        List<ContentBlockEntity> blocks,
        List<SourceAnchorEntity> anchors,
        List<AssetEntity> assets,
        List<QualityIssueEntity> issues,
        ResultDocumentResponse document,
        ResultDocumentResponse.Quality quality
    ) {
    }
}
