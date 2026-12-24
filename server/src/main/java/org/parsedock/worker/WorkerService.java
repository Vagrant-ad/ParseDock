package org.parsedock.worker;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.file.entity.SourceFileEntity;
import org.parsedock.file.mapper.SourceFileMapper;
import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.integration.AgentCallException;
import org.parsedock.integration.AgentClient;
import org.parsedock.integration.AgentStep;
import org.parsedock.integration.BundleDownload;
import org.parsedock.integration.InternalMeta;
import org.parsedock.integration.WorkerSnapshot;
import org.parsedock.integration.WorkerStartResult;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ProcessStepEntity;
import org.parsedock.task.entity.RunPolicyEntity;
import org.parsedock.task.mapper.ParseJobMapper;
import org.parsedock.task.mapper.ProcessStepMapper;
import org.parsedock.task.mapper.RunPolicyMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.StringUtils;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

@Service
@Profile("!mock")
public class WorkerService {

    private static final Logger logger =
        LoggerFactory.getLogger(WorkerService.class);
    private static final int MAX_ATTEMPTS = 2;
    private static final String ACTOR_AGENT = "agent";
    private static final Set<String> WORKER_STATES =
        Set.of("RUNNING", "READY", "FAILED");
    private static final Set<String> OUTCOMES =
        Set.of("OK", "FAILED", "BLOCKED");
    private static final Set<String> CALL_KINDS =
        Set.of("OCR_LOCAL", "LLM_LOCAL", "EXTERNAL");
    private static final Set<String> MODEL_MODES =
        Set.of("OFF", "LOCAL", "EXTERNAL");
    private static final Set<String> ROUTES =
        Set.of("AUTO", "TEXT", "OCR", "MIXED", "NATIVE");

    private final ParseJobMapper parseJobMapper;
    private final ProcessStepMapper processStepMapper;
    private final RunPolicyMapper runPolicyMapper;
    private final SourceFileMapper sourceFileMapper;
    private final ObjectStorage objectStorage;
    private final AgentClient agentClient;
    private final ObjectMapper objectMapper;
    private final TransactionTemplate transactionTemplate;
    private final WorkerProperties properties;

    public WorkerService(
        ParseJobMapper parseJobMapper,
        ProcessStepMapper processStepMapper,
        RunPolicyMapper runPolicyMapper,
        SourceFileMapper sourceFileMapper,
        ObjectStorage objectStorage,
        AgentClient agentClient,
        ObjectMapper objectMapper,
        PlatformTransactionManager transactionManager,
        WorkerProperties properties
    ) {
        this.parseJobMapper = parseJobMapper;
        this.processStepMapper = processStepMapper;
        this.runPolicyMapper = runPolicyMapper;
        this.sourceFileMapper = sourceFileMapper;
        this.objectStorage = objectStorage;
        this.agentClient = agentClient;
        this.objectMapper = objectMapper;
        this.transactionTemplate =
            new TransactionTemplate(transactionManager);
        this.properties = properties;
    }

    public void tick() {
        int processed = 0;
        while (processed < properties.maxJobsPerTick()) {
            ClaimedJob claimed = claimExpired(utcNow());
            if (claimed == null) {
                claimed = claimQueued(utcNow());
            }
            if (claimed == null) {
                return;
            }

            processClaim(claimed);
            processed++;
        }
    }

    private ClaimedJob claimExpired(LocalDateTime now) {
        return transactionTemplate.execute(status -> {
            List<ParseJobEntity> candidates = parseJobMapper.selectList(
                Wrappers.<ParseJobEntity>lambdaQuery()
                    .eq(ParseJobEntity::getStatus, "RUNNING")
                    .eq(ParseJobEntity::getWorkerState, "RUNNING")
                    .and(filter -> filter
                        .isNull(ParseJobEntity::getLeaseUntil)
                        .or()
                        .le(ParseJobEntity::getLeaseUntil, now)
                    )
                    .orderByAsc(ParseJobEntity::getLeaseUntil)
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
                    .eq(ParseJobEntity::getWorkerState, "RUNNING")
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
                valueOrZero(job.getProgress())
            );
        });
    }

    private ClaimedJob claimQueued(LocalDateTime now) {
        return transactionTemplate.execute(status -> {
            List<ParseJobEntity> candidates = parseJobMapper.selectList(
                Wrappers.<ParseJobEntity>lambdaQuery()
                    .eq(ParseJobEntity::getStatus, "QUEUED")
                    .orderByAsc(ParseJobEntity::getCreatedAt)
                    .orderByAsc(ParseJobEntity::getTaskId)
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
                    .eq(ParseJobEntity::getStatus, "QUEUED")
                    .set(ParseJobEntity::getStatus, "RUNNING")
                    .set(ParseJobEntity::getWorkerState, "RUNNING")
                    .set(ParseJobEntity::getProgress, 0)
                    .set(ParseJobEntity::getErrorCode, null)
                    .set(ParseJobEntity::getFinishedAt, null)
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
                0
            );
        });
    }

    private void processClaim(ClaimedJob claimed) {
        try {
            Optional<WorkerSnapshot> snapshot =
                agentClient.findWorker(claimed.requestNo());
            if (snapshot.isPresent()) {
                handleSnapshot(claimed, snapshot.get());
            } else {
                startAndHandle(claimed);
            }
        } catch (AgentCallException ex) {
            if (isTransient(ex)) {
                logger.warn(
                    "Worker call will retry jobId={} requestNo={} "
                        + "status={} code={}",
                    claimed.jobId(),
                    claimed.requestNo(),
                    ex.getStatus(),
                    normalizeErrorCode(ex.getCode(), "SERVICE_UNAVAILABLE")
                );
                return;
            }
            markFailedSafely(
                claimed,
                normalizeErrorCode(ex.getCode(), "WORKER_FAILED")
            );
        } catch (WorkerFailure ex) {
            if (ex.isRetryable()) {
                logger.warn(
                    "Worker operation will retry jobId={} requestNo={} "
                        + "code={}",
                    claimed.jobId(),
                    claimed.requestNo(),
                    ex.getCode()
                );
                return;
            }
            markFailedSafely(claimed, ex.getCode());
        } catch (RuntimeException ex) {
            logger.error(
                "Worker operation failed jobId={} requestNo={} type={}",
                claimed.jobId(),
                claimed.requestNo(),
                ex.getClass().getSimpleName()
            );
        }
    }

    private void startAndHandle(ClaimedJob claimed) {
        if (!renewLease(claimed)) {
            return;
        }

        InternalMeta meta = buildMeta(claimed);
        Path sourceFile = null;
        try {
            sourceFile = materializeSource(claimed);
            if (!renewLease(claimed)) {
                return;
            }

            WorkerStartResult result =
                agentClient.startRun(sourceFile, meta);
            validateStartResult(claimed, result);

            if ("RUNNING".equals(result.state())) {
                updateLease(claimed, properties.pollDelayMs());
                return;
            }

            if (!renewLease(claimed)) {
                return;
            }
            WorkerSnapshot snapshot = agentClient
                .findWorker(claimed.requestNo())
                .orElseThrow(() -> new WorkerFailure(
                    "AGENT_PROTOCOL_ERROR",
                    false
                ));
            handleSnapshot(claimed, snapshot);
        } finally {
            deleteQuietly(sourceFile);
        }
    }

    private void handleSnapshot(
        ClaimedJob claimed,
        WorkerSnapshot snapshot
    ) {
        if (snapshot == null
            || !WORKER_STATES.contains(snapshot.state())) {
            throw new WorkerFailure("AGENT_PROTOCOL_ERROR", false);
        }
        if (snapshot.progress() < 0 || snapshot.progress() > 100
            || snapshot.steps() == null) {
            throw new WorkerFailure("AGENT_PROTOCOL_ERROR", false);
        }

        List<ProcessStepEntity> steps = prepareSteps(
            claimed.jobId(),
            snapshot.steps()
        );

        switch (snapshot.state()) {
            case "RUNNING" -> {
                int progress = Math.max(
                    claimed.progress(),
                    snapshot.progress()
                );
                persistRunning(
                    claimed,
                    progress,
                    properties.pollDelayMs(),
                    steps
                );
            }
            case "READY" -> {
                boolean updated = persistRunning(
                    claimed,
                    100,
                    properties.leaseDurationMs(),
                    steps
                );
                if (updated) {
                    stageReadyBundle(claimed);
                }
            }
            case "FAILED" -> {
                String errorCode = normalizeErrorCode(
                    snapshot.errorCode(),
                    "EXECUTION_FAILED"
                );
                persistFailure(claimed, steps, errorCode);
            }
            default -> throw new WorkerFailure(
                "AGENT_PROTOCOL_ERROR",
                false
            );
        }
    }

    private boolean persistRunning(
        ClaimedJob claimed,
        int progress,
        long leaseDelayMs,
        List<ProcessStepEntity> steps
    ) {
        Boolean persisted = transactionTemplate.execute(status -> {
            LocalDateTime now = utcNow();
            LambdaUpdateWrapper<ParseJobEntity> update =
                claimedUpdate(claimed)
                    .set(ParseJobEntity::getProgress, progress)
                    .set(
                        ParseJobEntity::getLeaseUntil,
                        now.plusNanos(millisToNanos(leaseDelayMs))
                    );

            if (parseJobMapper.update(null, update) != 1) {
                return false;
            }
            insertMissingSteps(claimed.jobId(), steps);
            return true;
        });
        return Boolean.TRUE.equals(persisted);
    }

    private void stageReadyBundle(ClaimedJob claimed) {
        BundleDownload bundle = null;
        String objectKey = null;
        boolean readySaved = false;

        try {
            bundle = agentClient.downloadBundle(
                claimed.requestNo(),
                properties.maxBundleBytes()
            );
            validateDownloadedBundle(bundle);

            byte[] digest = sha256(
                bundle.file(),
                "BUNDLE_UNREADABLE"
            );
            String digestHex = HexFormat.of().formatHex(digest);
            objectKey = "candidates/"
                + claimed.requestNo()
                + "/"
                + claimed.claimToken()
                + "-"
                + digestHex
                + ".zip";

            try (InputStream input = Files.newInputStream(bundle.file())) {
                objectStorage.store(objectKey, input);
            } catch (IOException ex) {
                throw new WorkerFailure("STORAGE_UNAVAILABLE", true);
            }

            String storedKey = objectKey;
            byte[] candidateDigest = digest;
            Boolean saved = transactionTemplate.execute(status -> {
                LambdaUpdateWrapper<ParseJobEntity> update =
                    claimedUpdate(claimed)
                        .set(ParseJobEntity::getWorkerState, "READY")
                        .set(ParseJobEntity::getProgress, 100)
                        .set(
                            ParseJobEntity::getCandidateBundleKey,
                            storedKey
                        )
                        .set(
                            ParseJobEntity::getCandidateBundleSha256,
                            candidateDigest
                        )
                        .set(ParseJobEntity::getLeaseUntil, null)
                        .set(ParseJobEntity::getErrorCode, null);
                return parseJobMapper.update(null, update) == 1;
            });
            readySaved = Boolean.TRUE.equals(saved);
            if (!readySaved) {
                logger.warn(
                    "Stale worker discarded bundle jobId={} requestNo={}",
                    claimed.jobId(),
                    claimed.requestNo()
                );
            }
        } finally {
            if (bundle != null) {
                deleteQuietly(bundle.file());
            }
            if (!readySaved && objectKey != null) {
                deleteObjectQuietly(objectKey);
            }
        }
    }

    private boolean persistFailure(
        ClaimedJob claimed,
        List<ProcessStepEntity> steps,
        String errorCode
    ) {
        Boolean persisted = transactionTemplate.execute(status -> {
            LocalDateTime now = utcNow();
            LambdaUpdateWrapper<ParseJobEntity> update =
                claimedUpdate(claimed)
                    .set(ParseJobEntity::getStatus, "FAILED")
                    .set(ParseJobEntity::getWorkerState, "FAILED")
                    .set(ParseJobEntity::getProgress, 100)
                    .set(ParseJobEntity::getErrorCode, errorCode)
                    .set(ParseJobEntity::getFinishedAt, now)
                    .set(ParseJobEntity::getLeaseUntil, null);

            if (parseJobMapper.update(null, update) != 1) {
                return false;
            }
            insertMissingSteps(claimed.jobId(), steps);
            return true;
        });
        return Boolean.TRUE.equals(persisted);
    }

    private void markFailedSafely(
        ClaimedJob claimed,
        String errorCode
    ) {
        try {
            persistFailure(claimed, List.of(), errorCode);
        } catch (RuntimeException ex) {
            logger.error(
                "Worker failure persistence failed jobId={} requestNo={} "
                    + "type={}",
                claimed.jobId(),
                claimed.requestNo(),
                ex.getClass().getSimpleName()
            );
        }
    }

    private InternalMeta buildMeta(ClaimedJob claimed) {
        ParseJobEntity job = parseJobMapper.selectById(claimed.jobId());
        if (job == null
            || !claimed.claimToken().equals(job.getClaimToken())
            || !"RUNNING".equals(job.getStatus())
            || !"RUNNING".equals(job.getWorkerState())) {
            throw new WorkerFailure("CLAIM_LOST", true);
        }

        RunPolicyEntity policy = runPolicyMapper.selectById(job.getPolicyId());
        if (policy == null) {
            throw new WorkerFailure("RUN_POLICY_UNAVAILABLE", false);
        }
        if (!MODEL_MODES.contains(policy.getModelMode())) {
            throw new WorkerFailure("RUN_POLICY_UNAVAILABLE", false);
        }

        String route = readRoute(job);
        if (!ROUTES.contains(route)) {
            throw new WorkerFailure("AGENT_PROTOCOL_ERROR", false);
        }
        if (!"1.0".equals(job.getApiVer())
            || !StringUtils.hasText(job.getParserVer())) {
            throw new WorkerFailure("AGENT_PROTOCOL_ERROR", false);
        }

        String modelVer = "OFF".equals(policy.getModelMode())
            ? null
            : trimToNull(policy.getModelVer());
        if (!"OFF".equals(policy.getModelMode())
            && modelVer == null) {
            throw new WorkerFailure("RUN_POLICY_UNAVAILABLE", false);
        }

        return new InternalMeta(
            job.getApiVer(),
            new InternalMeta.RouteConfig(route),
            job.getRequestNo(),
            policy.getModelMode(),
            modelVer,
            String.valueOf(job.getPolicyId()),
            job.getParserVer(),
            properties.templateVer(),
            MAX_ATTEMPTS
        );
    }

    private String readRoute(ParseJobEntity job) {
        try {
            JsonNode config = objectMapper.readTree(job.getConfig());
            String route = config == null
                ? null
                : trimToNull(config.path("route").asText(null));
            if (route == null || !route.equals(job.getRouteCode())) {
                throw new WorkerFailure(
                    "AGENT_PROTOCOL_ERROR",
                    false
                );
            }
            return route;
        } catch (JsonProcessingException ex) {
            throw new WorkerFailure("AGENT_PROTOCOL_ERROR", false);
        }
    }

    private Path materializeSource(ClaimedJob claimed) {
        ParseJobEntity job = parseJobMapper.selectById(claimed.jobId());
        if (job == null) {
            throw new WorkerFailure("SOURCE_FILE_MISSING", false);
        }
        SourceFileEntity source =
            sourceFileMapper.selectById(job.getFileId());
        if (source == null
            || !StringUtils.hasText(source.getObjectKey())
            || source.getSha256() == null) {
            throw new WorkerFailure("SOURCE_FILE_MISSING", false);
        }
        if (!objectStorage.exists(source.getObjectKey())) {
            throw new WorkerFailure("SOURCE_FILE_MISSING", false);
        }

        Path temp = null;
        try {
            temp = Files.createTempFile(
                "parsedock-worker-source-",
                sourceExtension(source)
            );
            try (
                InputStream input =
                    objectStorage.open(source.getObjectKey());
                OutputStream output = Files.newOutputStream(
                    temp,
                    StandardOpenOption.TRUNCATE_EXISTING
                )
            ) {
                input.transferTo(output);
            }

            byte[] actual = sha256(temp, "STORAGE_UNAVAILABLE");
            if (!MessageDigest.isEqual(source.getSha256(), actual)) {
                deleteQuietly(temp);
                throw new WorkerFailure(
                    "SOURCE_FILE_CORRUPTED",
                    false
                );
            }
            return temp;
        } catch (WorkerFailure ex) {
            deleteQuietly(temp);
            throw ex;
        } catch (IOException ex) {
            deleteQuietly(temp);
            throw new WorkerFailure("STORAGE_UNAVAILABLE", true);
        }
    }

    private String sourceExtension(SourceFileEntity source) {
        String format = source.getFormatCode() == null
            ? ""
            : source.getFormatCode().trim().toUpperCase(Locale.ROOT);
        String byFormat = switch (format) {
            case "PDF" -> ".pdf";
            case "PNG" -> ".png";
            case "JPEG", "JPG" -> ".jpg";
            case "TIFF" -> ".tiff";
            case "BMP" -> ".bmp";
            case "WEBP" -> ".webp";
            case "DOCX" -> ".docx";
            case "DOC" -> ".doc";
            case "PPTX" -> ".pptx";
            case "PPT" -> ".ppt";
            case "XLSX" -> ".xlsx";
            case "XLS" -> ".xls";
            case "CSV" -> ".csv";
            case "HTML", "HTM" -> ".html";
            case "MD", "MARKDOWN" -> ".md";
            case "TXT" -> ".txt";
            default -> null;
        };
        if (byFormat != null) {
            return byFormat;
        }
        String name = source.getFileName();
        if (StringUtils.hasText(name)) {
            int dot = name.lastIndexOf('.');
            if (dot > 0 && dot < name.length() - 1) {
                String ext = name.substring(dot).toLowerCase(Locale.ROOT);
                if (ext.matches("\\.[a-z0-9]{1,10}")) {
                    return ext;
                }
            }
        }
        return ".bin";
    }

    private void validateStartResult(
        ClaimedJob claimed,
        WorkerStartResult result
    ) {
        if (result == null
            || !claimed.requestNo().equals(result.requestNo())
            || !WORKER_STATES.contains(result.state())) {
            throw new WorkerFailure("AGENT_PROTOCOL_ERROR", false);
        }
    }

    private List<ProcessStepEntity> prepareSteps(
        long jobId,
        List<AgentStep> steps
    ) {
        Set<Integer> seen = new HashSet<>();
        List<ProcessStepEntity> entities = new ArrayList<>(steps.size());

        for (AgentStep step : steps) {
            if (step == null
                || step.stepNo() <= 0
                || step.attempt() < 1
                || step.attempt() > MAX_ATTEMPTS
                || !seen.add(step.stepNo())
                || !StringUtils.hasText(step.stepCode())
                || step.stepCode().length() > 48
                || !OUTCOMES.contains(step.outcome())
                || (step.callKind() != null
                    && !CALL_KINDS.contains(step.callKind()))
                || step.startedAt() == null
                || step.endedAt() == null
                || step.endedAt().isBefore(step.startedAt())) {
                throw new WorkerFailure(
                    "AGENT_PROTOCOL_ERROR",
                    false
                );
            }

            ProcessStepEntity entity = new ProcessStepEntity();
            entity.setJobId(jobId);
            entity.setStepNo(step.stepNo());
            entity.setAttempt(step.attempt());
            entity.setStepCode(step.stepCode());
            entity.setOutcome(step.outcome());
            entity.setCallKind(step.callKind());
            entity.setActorId(ACTOR_AGENT);
            entity.setBeforeValue(writeJson(step.beforeValue()));
            entity.setAfterValue(writeJson(step.afterValue()));
            entity.setCanRestore(step.canRestore());
            entity.setReason(step.reason() == null ? "" : step.reason());
            entity.setStartedAt(toUtc(step.startedAt()));
            entity.setEndedAt(toUtc(step.endedAt()));
            entities.add(entity);
        }

        entities.sort(
            Comparator.comparing(ProcessStepEntity::getStepNo)
        );
        return List.copyOf(entities);
    }

    private void insertMissingSteps(
        long jobId,
        List<ProcessStepEntity> steps
    ) {
        if (steps.isEmpty()) {
            return;
        }

        List<ProcessStepEntity> existing = processStepMapper.selectList(
            Wrappers.<ProcessStepEntity>lambdaQuery()
                .eq(ProcessStepEntity::getJobId, jobId)
        );
        Set<Integer> existingNumbers = new HashSet<>();
        for (ProcessStepEntity step : existing) {
            existingNumbers.add(step.getStepNo());
        }

        for (ProcessStepEntity step : steps) {
            if (existingNumbers.add(step.getStepNo())) {
                processStepMapper.insert(step);
            }
        }
    }

    private String writeJson(JsonNode value) {
        if (value == null || value.isNull()) {
            return null;
        }
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new WorkerFailure(
                "AGENT_PROTOCOL_ERROR",
                false
            );
        }
    }

    private boolean renewLease(ClaimedJob claimed) {
        return updateLease(
            claimed,
            properties.leaseDurationMs()
        );
    }

    private boolean updateLease(
        ClaimedJob claimed,
        long delayMs
    ) {
        Boolean updated = transactionTemplate.execute(status -> {
            LambdaUpdateWrapper<ParseJobEntity> update =
                claimedUpdate(claimed)
                    .set(
                        ParseJobEntity::getLeaseUntil,
                        utcNow().plusNanos(millisToNanos(delayMs))
                    );
            return parseJobMapper.update(null, update) == 1;
        });
        return Boolean.TRUE.equals(updated);
    }

    private LambdaUpdateWrapper<ParseJobEntity> claimedUpdate(
        ClaimedJob claimed
    ) {
        return Wrappers.<ParseJobEntity>lambdaUpdate()
            .eq(ParseJobEntity::getJobId, claimed.jobId())
            .eq(ParseJobEntity::getClaimToken, claimed.claimToken())
            .eq(ParseJobEntity::getStatus, "RUNNING")
            .eq(ParseJobEntity::getWorkerState, "RUNNING");
    }

    private byte[] sha256(Path file, String failureCode) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream input = Files.newInputStream(file)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    digest.update(buffer, 0, read);
                }
            }
            return digest.digest();
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        } catch (IOException ex) {
            throw new WorkerFailure(failureCode, true);
        }
    }

    private void validateDownloadedBundle(BundleDownload bundle) {
        if (bundle == null
            || bundle.file() == null
            || bundle.sizeBytes() <= 0
            || bundle.sizeBytes() > properties.maxBundleBytes()) {
            throw new WorkerFailure("AGENT_PROTOCOL_ERROR", false);
        }
        try {
            if (!Files.isRegularFile(bundle.file())
                || Files.size(bundle.file()) != bundle.sizeBytes()) {
                throw new WorkerFailure(
                    "AGENT_PROTOCOL_ERROR",
                    false
                );
            }
        } catch (IOException ex) {
            throw new WorkerFailure("BUNDLE_UNREADABLE", true);
        }
    }

    private boolean isTransient(AgentCallException ex) {
        return ex.isRetryable()
            || "BUNDLE_NOT_READY".equals(ex.getCode());
    }

    private String normalizeErrorCode(
        String raw,
        String fallback
    ) {
        String value = raw == null ? "" : raw.trim();
        value = value.replaceAll("[^A-Za-z0-9_-]", "_")
            .toUpperCase(Locale.ROOT);
        if (value.isBlank() || value.replace("_", "").isBlank()) {
            return fallback;
        }
        return value.length() > 48 ? value.substring(0, 48) : value;
    }

    private LocalDateTime leaseUntil(LocalDateTime now) {
        return now.plusNanos(
            millisToNanos(properties.leaseDurationMs())
        );
    }

    private long millisToNanos(long millis) {
        return Math.multiplyExact(millis, 1_000_000L);
    }

    private LocalDateTime utcNow() {
        return LocalDateTime.now(Clock.systemUTC());
    }

    private LocalDateTime toUtc(Instant instant) {
        return LocalDateTime.ofInstant(instant, ZoneOffset.UTC);
    }

    private int valueOrZero(Integer value) {
        return value == null ? 0 : value;
    }

    private String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private void deleteQuietly(Path file) {
        if (file == null) {
            return;
        }
        try {
            Files.deleteIfExists(file);
        } catch (IOException ignored) {
            // 临时文件清理失败不影响任务状态
        }
    }

    private void deleteObjectQuietly(String objectKey) {
        try {
            objectStorage.delete(objectKey);
        } catch (IOException ignored) {
            // 对象清理失败留给后续清理流程
        }
    }

    private record ClaimedJob(
        long jobId,
        String requestNo,
        String claimToken,
        int progress
    ) {
    }

    private static final class WorkerFailure extends RuntimeException {

        private final String code;
        private final boolean retryable;

        private WorkerFailure(String code, boolean retryable) {
            super(code, null, false, false);
            this.code = code;
            this.retryable = retryable;
        }

        public String getCode() {
            return code;
        }

        public boolean isRetryable() {
            return retryable;
        }
    }
}
