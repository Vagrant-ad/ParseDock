package org.parsedock.publish;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.preview.PreviewPolicy;
import org.parsedock.integration.AgentStep;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ProcessStepEntity;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Component
@Profile("!mock")
public class CandidateBundleValidator {

    private static final Set<String> BLOCK_TYPES = Set.of(
        "heading", "paragraph", "list", "code",
        "image", "table", "formula"
    );
    private static final Pattern ASSET_PLACEHOLDER =
        Pattern.compile("^\\[\\[asset:\\d+]]$");
    private static final Set<String> ASSET_BLOCK_TYPES =
        Set.of("image", "table", "formula");
    private static final Set<String> ASSET_TYPES =
        Set.of("IMAGE", "TABLE", "FORMULA");
    private static final Set<String> ANCHOR_KINDS =
        Set.of("PAGE", "GRID", "NODE");
    private static final Set<String> QUALITY_UNITS =
        Set.of("page", "block");
    private static final Set<String> SEVERITIES =
        Set.of("INFO", "WARN");
    private static final Set<String> OUTCOMES =
        Set.of("OK", "FAILED", "BLOCKED");
    private static final Set<String> CALL_KINDS =
        Set.of("OCR_LOCAL", "LLM_LOCAL", "EXTERNAL");
    private static final Set<String> PAGE_FORMATS = Set.of(
        "PDF", "PPTX", "PPT", "DOCX", "DOC", "PNG", "JPEG", "TIFF", "BMP", "WEBP"
    );
    private static final Set<String> WORD_FORMATS =
        Set.of("DOCX", "DOC");
    private static final Set<String> GRID_FORMATS =
        Set.of("XLSX", "XLS", "CSV");
    private static final Set<String> NODE_FORMATS =
        Set.of("DOCX", "DOC", "HTML", "TXT", "MD");
    private static final Set<String> EXCEL_FORMATS =
        Set.of("XLSX", "XLS");
    private static final Set<String> BLOCKED_MIME_TYPES = Set.of(
        "text/html",
        "application/xhtml+xml",
        "image/svg+xml",
        "application/javascript",
        "text/javascript",
        "application/x-javascript"
    );
    private static final Pattern ASSET_PATH = Pattern.compile(
        "^assets/[A-Za-z0-9_-]+\\.[A-Za-z0-9]+$"
    );
    private static final Pattern MIME_TYPE = Pattern.compile(
        "^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*/"
            + "[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]*$"
    );
    private static final Pattern CELL_RANGE = Pattern.compile(
        "^([A-Z]+)([1-9][0-9]*)(?::([A-Z]+)([1-9][0-9]*))?$"
    );
    private static final BigDecimal SCORE_TOLERANCE =
        new BigDecimal("0.0001");

    private final ObjectMapper objectMapper;

    public CandidateBundleValidator(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public void validate(
        CandidateBundle bundle,
        ParseJobEntity job,
        String rawSourceFormat,
        List<ProcessStepEntity> existingSteps
    ) {
        if (bundle == null
            || bundle.candidate() == null
            || bundle.manifest() == null
            || bundle.steps() == null
            || bundle.stepSnapshots() == null
            || bundle.snapshotCandidates() == null
            || bundle.files() == null) {
            throw invalid("CANDIDATE_INVALID");
        }

        String sourceFormat = normalizeFormat(rawSourceFormat);
        if (!supportedFormat(sourceFormat)) {
            throw invalid("CANDIDATE_INVALID");
        }

        CandidateDocument candidate = bundle.candidate();
        validateCandidate(
            candidate,
            job,
            sourceFormat,
            bundle.files(),
            "",
            "CANDIDATE_INVALID"
        );
        validateStepsAndSnapshots(
            bundle,
            job,
            sourceFormat,
            existingSteps
        );
    }

    public boolean isWarned(CandidateDocument candidate) {
        if (candidate == null || candidate.quality() == null) {
            return false;
        }
        return candidate.quality().warned() > 0
            || candidate.quality().issues().stream()
            .anyMatch(issue -> "WARN".equals(issue.severity()));
    }

    public CandidateDocument validateRestoreSnapshot(
        CandidateBundle bundle,
        ParseJobEntity job,
        String rawSourceFormat,
        int attempt
    ) {
        if (bundle == null
            || bundle.snapshotCandidates() == null
            || bundle.files() == null
            || attempt < 1
            || attempt > 2) {
            throw invalid("INVALID_SNAPSHOT");
        }
        String sourceFormat = normalizeFormat(rawSourceFormat);
        if (!supportedFormat(sourceFormat)) {
            throw invalid("INVALID_SNAPSHOT");
        }
        String prefix = "snapshots/documents/" + attempt + "/";
        CandidateDocument candidate = bundle.snapshotCandidates().get(
            prefix + "candidate.json"
        );
        if (candidate == null) {
            throw invalid("INVALID_SNAPSHOT");
        }
        validateCandidate(
            candidate,
            job,
            sourceFormat,
            bundle.files(),
            prefix,
            "INVALID_SNAPSHOT"
        );
        return candidate;
    }

    public Integer resolvePageCount(
        CandidateDocument candidate,
        String rawSourceFormat,
        String errorCode
    ) {
        String sourceFormat = normalizeFormat(rawSourceFormat);
        if (candidate == null || !supportedFormat(sourceFormat)) {
            throw invalid(errorCode);
        }
        return validatePageCount(
            candidate,
            sourceFormat,
            errorCode
        );
    }

    private void validateCandidate(
        CandidateDocument candidate,
        ParseJobEntity job,
        String sourceFormat,
        Map<String, CandidateBundle.BundleFileInfo> files,
        String basePrefix,
        String errorCode
    ) {
        if (candidate == null
            || candidate.blocks() == null
            || candidate.blocks().isEmpty()
            || candidate.assets() == null
            || candidate.quality() == null
            || !job.getRequestNo().equals(candidate.requestNo())
            || !"1.0".equals(candidate.schemaVer())
            || !job.getApiVer().equals(candidate.schemaVer())) {
            throw invalid(errorCode);
        }
        Integer effectivePageCount = validatePageCount(
            candidate,
            sourceFormat,
            errorCode
        );

        Map<Integer, CandidateDocument.Block> blocksByNo =
            new LinkedHashMap<>();
        Map<Integer, Integer> anchorCounts = new HashMap<>();
        Map<Integer, String> earlierTypes = new HashMap<>();
        for (int index = 0; index < candidate.blocks().size(); index++) {
            CandidateDocument.Block block =
                candidate.blocks().get(index);
            if (block == null
                || block.blockNo() == null
                || block.blockNo() <= 0
                || blocksByNo.containsKey(block.blockNo())
                || block.readOrder() == null
                || block.readOrder() != index + 1
                || !BLOCK_TYPES.contains(block.type())
                || block.text() == null
                || (block.confidence() != null
                    && !unitInterval(block.confidence()))) {
                throw invalid(errorCode);
            }

            if (block.parentNo() != null) {
                String parentType = earlierTypes.get(block.parentNo());
                if (!"heading".equals(parentType)) {
                    throw invalid(errorCode);
                }
            }
            if ("heading".equals(block.type())) {
                if (block.headingLevel() == null
                    || block.headingLevel() <= 0) {
                    throw invalid(errorCode);
                }
            } else if (block.headingLevel() != null
                && (block.headingLevel() <= 0
                    || block.headingLevel() > Short.MAX_VALUE)) {
                throw invalid(errorCode);
            }
            if (block.headingLevel() != null
                && block.headingLevel() > Short.MAX_VALUE) {
                throw invalid(errorCode);
            }

            if (block.anchors() == null || block.anchors().isEmpty()) {
                throw invalid(errorCode);
            }
            for (int partIndex = 0;
                 partIndex < block.anchors().size();
                 partIndex++) {
                CandidateDocument.Anchor anchor =
                    block.anchors().get(partIndex);
                validateAnchor(
                    anchor,
                    partIndex + 1,
                    sourceFormat,
                    effectivePageCount,
                    errorCode
                );
            }
            anchorCounts.put(block.blockNo(), block.anchors().size());

            if (ASSET_BLOCK_TYPES.contains(block.type())) {
                if (!("[[asset:" + block.blockNo() + "]]")
                    .equals(block.text())) {
                    throw invalid(errorCode);
                }
            } else if (ASSET_PLACEHOLDER.matcher(block.text().trim()).matches()) {
                throw invalid(errorCode);
            }

            blocksByNo.put(block.blockNo(), block);
            earlierTypes.put(block.blockNo(), block.type());
        }

        validateAssets(
            candidate,
            blocksByNo,
            files,
            basePrefix,
            errorCode
        );
        validatePreviews(
            effectivePageCount,
            files,
            errorCode
        );
        validateQuality(
            candidate.quality(),
            blocksByNo,
            anchorCounts,
            errorCode
        );
    }

    private void validateAnchor(
        CandidateDocument.Anchor anchor,
        int expectedPartNo,
        String sourceFormat,
        Integer pageCount,
        String errorCode
    ) {
        if (anchor == null
            || anchor.partNo() == null
            || anchor.partNo() != expectedPartNo
            || !ANCHOR_KINDS.contains(anchor.kind())
            || !anchorMatchesFormat(anchor.kind(), sourceFormat)) {
            throw invalid(errorCode);
        }

        switch (anchor.kind()) {
            case "PAGE" -> validatePageAnchor(
                anchor,
                pageCount,
                errorCode
            );
            case "GRID" -> validateGridAnchor(
                anchor,
                sourceFormat,
                errorCode
            );
            case "NODE" -> validateNodeAnchor(anchor, errorCode);
            default -> throw invalid(errorCode);
        }
    }

    private void validatePageAnchor(
        CandidateDocument.Anchor anchor,
        Integer pageCount,
        String errorCode
    ) {
        if (anchor.pageNo() == null
            || anchor.pageNo() <= 0
            || pageCount == null
            || anchor.pageNo() > pageCount
            || anchor.bbox() == null
            || anchor.bbox().size() != 4
            || anchor.sheetName() != null
            || anchor.cellRange() != null
            || anchor.nodePath() != null) {
            throw invalid(errorCode);
        }
        List<BigDecimal> box = anchor.bbox();
        for (BigDecimal value : box) {
            if (value == null || value.compareTo(BigDecimal.ZERO) < 0
                || value.compareTo(BigDecimal.ONE) > 0) {
                throw invalid(errorCode);
            }
        }
        if (box.get(0).compareTo(box.get(2)) >= 0
            || box.get(1).compareTo(box.get(3)) >= 0) {
            throw invalid(errorCode);
        }
    }

    private Integer validatePageCount(
        CandidateDocument candidate,
        String sourceFormat,
        String errorCode
    ) {
        Integer pageCount = candidate.pageCount();
        int maxPage = 0;
        if (candidate.blocks() != null) {
            for (CandidateDocument.Block block
                : candidate.blocks()) {
                if (block == null || block.anchors() == null) {
                    continue;
                }
                for (CandidateDocument.Anchor anchor
                    : block.anchors()) {
                    if (anchor != null
                        && "PAGE".equals(anchor.kind())
                        && anchor.pageNo() != null
                        && anchor.pageNo() > maxPage) {
                        maxPage = anchor.pageNo();
                    }
                }
            }
        }
        boolean expectPages = PAGE_FORMATS.contains(sourceFormat)
            && (!WORD_FORMATS.contains(sourceFormat) || maxPage > 0);
        if (expectPages) {
            if (maxPage <= 0
                || (pageCount != null
                    && (pageCount <= 0 || pageCount < maxPage))) {
                throw invalid(errorCode);
            }
            return pageCount == null ? maxPage : pageCount;
        }
        if (pageCount != null) {
            throw invalid(errorCode);
        }
        return null;
    }

    private void validatePreviews(
        Integer pageCount,
        Map<String, CandidateBundle.BundleFileInfo> files,
        String errorCode
    ) {
        for (String path : files.keySet()) {
            if (!path.startsWith("previews/")) {
                continue;
            }
            PreviewPolicy.Descriptor preview =
                PreviewPolicy.describe(path)
                    .orElseThrow(() -> invalid(errorCode));
            if (pageCount == null
                || preview.pageNo() > pageCount) {
                throw invalid(errorCode);
            }
        }
    }

    private void validateGridAnchor(
        CandidateDocument.Anchor anchor,
        String sourceFormat,
        String errorCode
    ) {
        if (anchor.pageNo() != null
            || anchor.bbox() != null
            || anchor.nodePath() != null
            || !StringUtils.hasText(anchor.cellRange())
            || anchor.cellRange().length() > 64
            || (anchor.sheetName() != null
                && anchor.sheetName().length() > 128)
            || (EXCEL_FORMATS.contains(sourceFormat)
                && !StringUtils.hasText(anchor.sheetName()))) {
            throw invalid(errorCode);
        }

        Matcher matcher = CELL_RANGE.matcher(anchor.cellRange());
        if (!matcher.matches()) {
            throw invalid(errorCode);
        }
        int startColumn = columnNumber(matcher.group(1));
        int startRow = parsePositiveInt(matcher.group(2));
        if (matcher.group(3) != null) {
            int endColumn = columnNumber(matcher.group(3));
            int endRow = parsePositiveInt(matcher.group(4));
            if (startColumn > endColumn || startRow > endRow) {
                throw invalid(errorCode);
            }
        }
    }

    private void validateNodeAnchor(
        CandidateDocument.Anchor anchor,
        String errorCode
    ) {
        if (anchor.pageNo() != null
            || anchor.bbox() != null
            || anchor.sheetName() != null
            || anchor.cellRange() != null
            || !StringUtils.hasText(anchor.nodePath())
            || utf8Length(anchor.nodePath()) > 65_535) {
            throw invalid(errorCode);
        }
    }

    private void validateAssets(
        CandidateDocument candidate,
        Map<Integer, CandidateDocument.Block> blocksByNo,
        Map<String, CandidateBundle.BundleFileInfo> files,
        String basePrefix,
        String errorCode
    ) {
        Map<Integer, CandidateDocument.Asset> assetsByBlock =
            new HashMap<>();
        Set<String> foldedPaths = new HashSet<>();

        for (CandidateDocument.Asset asset : candidate.assets()) {
            if (asset == null
                || asset.blockNo() == null
                || asset.blockNo() <= 0
                || assetsByBlock.containsKey(asset.blockNo())
                || !ASSET_TYPES.contains(asset.assetType())
                || asset.path() == null
                || !ASSET_PATH.matcher(asset.path()).matches()
                || asset.mimeType() == null
                || asset.mimeType().length() > 96
                || !MIME_TYPE.matcher(asset.mimeType()).matches()
                || blockedMime(asset.mimeType())
                || asset.caption() == null
                || utf8Length(asset.caption()) > 65_535
                || asset.confidence() == null
                || !unitInterval(asset.confidence())) {
                throw invalid(errorCode);
            }
            String fileName = asset.path().substring("assets/".length());
            if (fileName.length() > 255) {
                throw invalid(errorCode);
            }

            CandidateDocument.Block block =
                blocksByNo.get(asset.blockNo());
            if (block == null
                || !ASSET_BLOCK_TYPES.contains(block.type())
                || !block.type().toUpperCase(Locale.ROOT)
                .equals(asset.assetType())) {
                throw invalid(errorCode);
            }
            String folded = asset.path().toLowerCase(Locale.ROOT);
            if (!foldedPaths.add(folded)) {
                throw invalid(errorCode);
            }
            String entryName = basePrefix + asset.path();
            if (!files.containsKey(entryName)) {
                throw invalid(errorCode);
            }
            assetsByBlock.put(asset.blockNo(), asset);
        }

        Set<Integer> requiredBlocks = new HashSet<>();
        for (CandidateDocument.Block block : blocksByNo.values()) {
            if (ASSET_BLOCK_TYPES.contains(block.type())) {
                requiredBlocks.add(block.blockNo());
            }
        }
        if (!assetsByBlock.keySet().equals(requiredBlocks)) {
            throw invalid(errorCode);
        }
    }

    private void validateQuality(
        CandidateDocument.Quality quality,
        Map<Integer, CandidateDocument.Block> blocksByNo,
        Map<Integer, Integer> anchorCounts,
        String errorCode
    ) {
        if (quality.qualityScore() == null
            || !unitInterval(quality.qualityScore())
            || !QUALITY_UNITS.contains(quality.unit())
            || quality.checked() == null
            || quality.checked() < 1
            || quality.warned() == null
            || quality.warned() < 0
            || quality.warned() > quality.checked()
            || !StringUtils.hasText(quality.ruleVer())
            || quality.checks() == null
            || !quality.checks().schema()
            || !quality.checks().anchors()
            || !quality.checks().links()
            || quality.issues() == null) {
            throw invalid(errorCode);
        }

        BigDecimal expected = BigDecimal.valueOf(
                (long) quality.checked() - quality.warned()
            )
            .divide(
                BigDecimal.valueOf(quality.checked()),
                8,
                RoundingMode.HALF_UP
            );
        if (quality.qualityScore().subtract(expected).abs()
            .compareTo(SCORE_TOLERANCE) > 0) {
            throw invalid(errorCode);
        }

        Set<Integer> issueNumbers = new HashSet<>();
        boolean hasWarn = false;
        for (CandidateDocument.Issue issue : quality.issues()) {
            if (issue == null
                || issue.issueNo() == null
                || issue.issueNo() <= 0
                || !issueNumbers.add(issue.issueNo())
                || !SEVERITIES.contains(issue.severity())
                || !StringUtils.hasText(issue.ruleCode())
                || issue.ruleCode().length() > 48
                || issue.reason() == null
                || utf8Length(issue.reason()) > 65_535) {
                throw invalid(errorCode);
            }
            if (issue.partNo() != null && issue.blockNo() == null) {
                throw invalid(errorCode);
            }
            if (issue.blockNo() != null) {
                if (!blocksByNo.containsKey(issue.blockNo())) {
                    throw invalid(errorCode);
                }
                if (issue.partNo() != null
                    && (issue.partNo() <= 0
                        || issue.partNo()
                        > anchorCounts.get(issue.blockNo()))) {
                    throw invalid(errorCode);
                }
            }
            hasWarn |= "WARN".equals(issue.severity());
        }
        if ((quality.warned() > 0) != hasWarn) {
            throw invalid(errorCode);
        }
    }

    private void validateStepsAndSnapshots(
        CandidateBundle bundle,
        ParseJobEntity job,
        String sourceFormat,
        List<ProcessStepEntity> existingSteps
    ) {
        List<AgentStep> steps = bundle.steps();
        if (steps.isEmpty()) {
            throw invalid("CANDIDATE_STEPS_INVALID");
        }

        Map<Integer, AgentStep> stepsByNumber = new LinkedHashMap<>();
        for (int index = 0; index < steps.size(); index++) {
            AgentStep step = steps.get(index);
            if (step == null
                || step.stepNo() != index + 1
                || !validStep(step)
                || stepsByNumber.put(step.stepNo(), step) != null) {
                throw invalid("CANDIDATE_STEPS_INVALID");
            }
        }

        Map<Integer, ProcessStepEntity> existingByNumber =
            new HashMap<>();
        if (existingSteps != null) {
            for (ProcessStepEntity existing : existingSteps) {
                if (existing == null
                    || existing.getStepNo() == null
                    || !stepsByNumber.containsKey(existing.getStepNo())
                    || existingByNumber.put(
                        existing.getStepNo(),
                        existing
                    ) != null
                    || !samePersistedStep(
                        stepsByNumber.get(existing.getStepNo()),
                        existing
                    )) {
                    throw invalid("CANDIDATE_STEPS_INVALID");
                }
            }
        }

        if (!bundle.stepSnapshots().keySet().equals(
            stepsByNumber.keySet()
        )) {
            throw invalid("CANDIDATE_SNAPSHOT_INVALID");
        }

        for (Map.Entry<Integer, StepSnapshot> item :
            bundle.stepSnapshots().entrySet()) {
            int stepNo = item.getKey();
            StepSnapshot snapshot = item.getValue();
            AgentStep step = stepsByNumber.get(stepNo);
            if (snapshot == null
                || !"1".equals(snapshot.snapshotVer())
                || !job.getRequestNo().equals(snapshot.requestNo())
                || !job.getApiVer().equals(snapshot.schemaVer())
                || !job.getParserVer().equals(snapshot.parserVer())
                || !StringUtils.hasText(snapshot.templateVer())
                || !StringUtils.hasText(snapshot.ruleVer())
                || snapshot.step() == null
                || !sameAgentStep(step, snapshot.step())) {
                throw invalid("CANDIDATE_SNAPSHOT_INVALID");
            }

            validateSnapshotDocumentRef(
                snapshot.documentBefore(),
                bundle.snapshotCandidates()
            );
            validateSnapshotDocumentRef(
                snapshot.documentAfter(),
                bundle.snapshotCandidates()
            );
            if (step.canRestore()
                && snapshot.documentBefore() == null) {
                throw invalid("CANDIDATE_SNAPSHOT_INVALID");
            }
        }

        for (Map.Entry<String, CandidateDocument> item :
            bundle.snapshotCandidates().entrySet()) {
            String path = item.getKey();
            String prefix = path.substring(
                0,
                path.lastIndexOf("candidate.json")
            );
            validateCandidate(
                item.getValue(),
                job,
                sourceFormat,
                bundle.files(),
                prefix,
                "CANDIDATE_SNAPSHOT_INVALID"
            );
        }

        JsonNode mainCandidate = objectMapper.valueToTree(
            bundle.candidate()
        );
        boolean matched = bundle.snapshotCandidates().values().stream()
            .map(value ->
                objectMapper.convertValue(value, JsonNode.class)
            )
            .anyMatch(candidate -> jsonEquals(
                mainCandidate,
                candidate
            ));
        if (!matched) {
            throw invalid("CANDIDATE_SNAPSHOT_INVALID");
        }
    }

    private boolean validStep(AgentStep step) {
        return step.attempt() >= 1
            && step.attempt() <= 2
            && StringUtils.hasText(step.stepCode())
            && step.stepCode().length() <= 48
            && OUTCOMES.contains(step.outcome())
            && (step.callKind() == null
                || CALL_KINDS.contains(step.callKind()))
            && step.reason() != null
            && utf8Length(step.reason()) <= 65_535
            && step.startedAt() != null
            && step.endedAt() != null
            && !step.endedAt().isBefore(step.startedAt());
    }

    private boolean samePersistedStep(
        AgentStep step,
        ProcessStepEntity existing
    ) {
        return Objects.equals(existing.getAttempt(), step.attempt())
            && Objects.equals(existing.getStepCode(), step.stepCode())
            && Objects.equals(existing.getOutcome(), step.outcome())
            && Objects.equals(existing.getCallKind(), step.callKind())
            && Boolean.valueOf(step.canRestore())
            .equals(existing.getCanRestore())
            && Objects.equals(existing.getReason(), step.reason())
            && sameJson(existing.getBeforeValue(), step.beforeValue())
            && sameJson(existing.getAfterValue(), step.afterValue())
            && sameTime(existing.getStartedAt(), step.startedAt())
            && sameTime(existing.getEndedAt(), step.endedAt());
    }

    private boolean sameJson(String persisted, JsonNode bundled) {
        JsonNode expected = normalizeNode(bundled);
        JsonNode actual;
        try {
            actual = persisted == null
                ? null
                : normalizeNode(objectMapper.readTree(persisted));
        } catch (JsonProcessingException ex) {
            throw invalid("CANDIDATE_STEPS_INVALID");
        }
        return jsonEquals(expected, actual);
    }

    private JsonNode normalizeNode(JsonNode node) {
        return node == null || node.isNull() ? null : node;
    }

    private boolean sameAgentStep(
        AgentStep left,
        AgentStep right
    ) {
        return left != null
            && right != null
            && left.stepNo() == right.stepNo()
            && left.attempt() == right.attempt()
            && Objects.equals(left.stepCode(), right.stepCode())
            && Objects.equals(left.outcome(), right.outcome())
            && Objects.equals(left.reason(), right.reason())
            && left.canRestore() == right.canRestore()
            && Objects.equals(left.callKind(), right.callKind())
            && Objects.equals(left.startedAt(), right.startedAt())
            && Objects.equals(left.endedAt(), right.endedAt())
            && jsonEquals(left.beforeValue(), right.beforeValue())
            && jsonEquals(left.afterValue(), right.afterValue());
    }

    private boolean jsonEquals(JsonNode left, JsonNode right) {
        boolean leftNull = left == null || left.isNull();
        boolean rightNull = right == null || right.isNull();
        if (leftNull || rightNull) {
            return leftNull && rightNull;
        }
        if (left.isNumber() && right.isNumber()) {
            return left.decimalValue().compareTo(
                right.decimalValue()
            ) == 0;
        }
        if (left.isObject() && right.isObject()) {
            if (left.size() != right.size()) {
                return false;
            }
            var names = left.fieldNames();
            while (names.hasNext()) {
                String name = names.next();
                if (!right.has(name)
                    || !jsonEquals(left.get(name), right.get(name))) {
                    return false;
                }
            }
            return true;
        }
        if (left.isArray() && right.isArray()) {
            if (left.size() != right.size()) {
                return false;
            }
            for (int index = 0; index < left.size(); index++) {
                if (!jsonEquals(
                    left.get(index),
                    right.get(index)
                )) {
                    return false;
                }
            }
            return true;
        }
        return left.equals(right);
    }

    private boolean sameTime(LocalDateTime persisted, Instant bundled) {
        if (persisted == null || bundled == null) {
            return false;
        }
        LocalDateTime expected = LocalDateTime.ofInstant(
            bundled,
            ZoneOffset.UTC
        );
        return Math.abs(
            ChronoUnit.MILLIS.between(persisted, expected)
        ) <= 1;
    }

    private void validateSnapshotDocumentRef(
        Integer attempt,
        Map<String, CandidateDocument> snapshotCandidates
    ) {
        if (attempt == null) {
            return;
        }
        if (attempt < 1 || attempt > 2
            || !snapshotCandidates.containsKey(
                "snapshots/documents/" + attempt + "/candidate.json"
            )) {
            throw invalid("CANDIDATE_SNAPSHOT_INVALID");
        }
    }

    private boolean anchorMatchesFormat(
        String kind,
        String sourceFormat
    ) {
        return switch (kind) {
            case "PAGE" -> PAGE_FORMATS.contains(sourceFormat);
            case "GRID" -> GRID_FORMATS.contains(sourceFormat);
            case "NODE" -> NODE_FORMATS.contains(sourceFormat);
            default -> false;
        };
    }

    private String normalizeFormat(String raw) {
        if (raw == null) {
            return "";
        }
        return switch (raw.trim().toUpperCase(Locale.ROOT)) {
            case "JPG" -> "JPEG";
            case "MARKDOWN" -> "MD";
            case "HTM" -> "HTML";
            default -> raw.trim().toUpperCase(Locale.ROOT);
        };
    }

    private boolean supportedFormat(String format) {
        return PAGE_FORMATS.contains(format)
            || GRID_FORMATS.contains(format)
            || NODE_FORMATS.contains(format);
    }

    private boolean unitInterval(BigDecimal value) {
        return value != null
            && value.compareTo(BigDecimal.ZERO) >= 0
            && value.compareTo(BigDecimal.ONE) <= 0;
    }

    private int utf8Length(String value) {
        return value.getBytes(StandardCharsets.UTF_8).length;
    }

    private boolean blockedMime(String mimeType) {
        String normalized = mimeType.split(";", 2)[0]
            .trim()
            .toLowerCase(Locale.ROOT);
        return BLOCKED_MIME_TYPES.contains(normalized);
    }

    private int columnNumber(String letters) {
        long value = 0;
        for (int index = 0; index < letters.length(); index++) {
            value = value * 26 + (letters.charAt(index) - 'A' + 1);
            if (value > Integer.MAX_VALUE) {
                throw invalid("CANDIDATE_INVALID");
            }
        }
        return (int) value;
    }

    private int parsePositiveInt(String value) {
        try {
            int result = Integer.parseInt(value);
            if (result <= 0) {
                throw invalid("CANDIDATE_INVALID");
            }
            return result;
        } catch (NumberFormatException ex) {
            throw invalid("CANDIDATE_INVALID");
        }
    }

    private CandidateValidationException invalid(String code) {
        return new CandidateValidationException(code);
    }
}
