package org.parsedock.evaluation.service;

import com.baomidou.mybatisplus.core.conditions.update.LambdaUpdateWrapper;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.evaluation.EvaluationProperties;
import org.parsedock.evaluation.dto.EvaluationResponse;
import org.parsedock.evaluation.entity.EvalCaseEntity;
import org.parsedock.evaluation.entity.EvalMetricEntity;
import org.parsedock.evaluation.entity.EvalPlanEntity;
import org.parsedock.evaluation.entity.EvalRunEntity;
import org.parsedock.evaluation.mapper.EvalCaseMapper;
import org.parsedock.evaluation.mapper.EvalMetricMapper;
import org.parsedock.evaluation.mapper.EvalPlanMapper;
import org.parsedock.evaluation.mapper.EvalRunMapper;
import org.parsedock.evaluation.model.EvaluationManifest;
import org.parsedock.evaluation.model.EvaluationScriptOutput;
import org.parsedock.result.dto.ResultDocumentResponse;
import org.parsedock.result.entity.ResultRevEntity;
import org.parsedock.result.service.ResultAccessService;
import org.parsedock.result.service.ResultQueryService;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.mapper.ParseJobMapper;
import org.parsedock.task.service.TaskService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.annotation.Profile;
import org.springframework.core.task.TaskExecutor;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.stream.Stream;

@Service
@Profile("!mock")
public class EvaluationExecutionService {

    private static final Logger log =
        LoggerFactory.getLogger(EvaluationExecutionService.class);
    private static final Set<String> TERMINAL_JOB_STATES =
        Set.of("DONE", "WARNED", "FAILED");

    private final EvaluationProperties properties;
    private final EvaluationCatalogService catalogService;
    private final EvaluationRunService runService;
    private final EvaluationScriptRunner scriptRunner;
    private final EvalRunMapper runMapper;
    private final EvalPlanMapper planMapper;
    private final EvalCaseMapper caseMapper;
    private final EvalMetricMapper metricMapper;
    private final ParseJobMapper parseJobMapper;
    private final TaskService taskService;
    private final ResultAccessService resultAccessService;
    private final ResultQueryService resultQueryService;
    private final ObjectMapper objectMapper;
    private final TransactionTemplate transactionTemplate;
    private final TaskExecutor executor;
    private final AtomicInteger activeWorkers = new AtomicInteger();

    public EvaluationExecutionService(
        EvaluationProperties properties,
        EvaluationCatalogService catalogService,
        EvaluationRunService runService,
        EvaluationScriptRunner scriptRunner,
        EvalRunMapper runMapper,
        EvalPlanMapper planMapper,
        EvalCaseMapper caseMapper,
        EvalMetricMapper metricMapper,
        ParseJobMapper parseJobMapper,
        TaskService taskService,
        ResultAccessService resultAccessService,
        ResultQueryService resultQueryService,
        ObjectMapper objectMapper,
        PlatformTransactionManager transactionManager,
        @Qualifier("evaluationExecutor") TaskExecutor executor
    ) {
        this.properties = properties;
        this.catalogService = catalogService;
        this.runService = runService;
        this.scriptRunner = scriptRunner;
        this.runMapper = runMapper;
        this.planMapper = planMapper;
        this.caseMapper = caseMapper;
        this.metricMapper = metricMapper;
        this.parseJobMapper = parseJobMapper;
        this.taskService = taskService;
        this.resultAccessService = resultAccessService;
        this.resultQueryService = resultQueryService;
        this.objectMapper = objectMapper;
        this.transactionTemplate =
            new TransactionTemplate(transactionManager);
        this.executor = executor;
    }

    @Scheduled(
        fixedDelayString =
            "${parsedock.evaluation.fixed-delay-ms:2000}"
    )
    public void schedule() {
        if (!properties.enabled()) {
            return;
        }
        int available =
            properties.maxRunsPerTick() - activeWorkers.get();
        if (available <= 0) {
            return;
        }

        List<EvalRunEntity> candidates;
        try {
            LocalDateTime now = utcNow();
            candidates = runMapper.findClaimable(
                now,
                Math.max(available * 2, available)
            );
        } catch (DataAccessException ex) {
            log.warn("Unable to query evaluation runs", ex);
            return;
        }

        int submitted = 0;
        for (EvalRunEntity candidate : candidates) {
            if (submitted >= available) {
                break;
            }
            String token = UUID.randomUUID().toString();
            LocalDateTime now = utcNow();
            LocalDateTime leaseUntil = now.plusNanos(
                TimeUnit.MILLISECONDS.toNanos(
                    properties.leaseDurationMs()
                )
            );
            int claimed;
            try {
                claimed = runMapper.claim(
                    candidate.getRunId(),
                    token,
                    leaseUntil,
                    now
                );
            } catch (DataAccessException ex) {
                log.warn("Unable to claim evaluation run", ex);
                continue;
            }
            if (claimed != 1) {
                continue;
            }

            activeWorkers.incrementAndGet();
            submitted++;
            try {
                executor.execute(() ->
                    process(candidate.getRunId(), token)
                );
            } catch (RuntimeException ex) {
                activeWorkers.decrementAndGet();
                failRun(
                    candidate.getRunId(),
                    token,
                    "EVALUATION_EXECUTOR_UNAVAILABLE: 评测执行队列暂不可用"
                );
            }
        }
    }

    private void process(long runId, String claimToken) {
        try {
            execute(runId, claimToken);
        } catch (ClaimLostException ex) {
            log.debug("Evaluation run {} lease was taken over", runId);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            log.info("Evaluation run {} interrupted; lease remains", runId);
        } catch (ApiException ex) {
            failRun(
                runId,
                claimToken,
                ex.getCode() + ": " + ex.getMessage()
            );
        } catch (RuntimeException ex) {
            log.error("Evaluation run {} failed unexpectedly", runId, ex);
            failRun(
                runId,
                claimToken,
                "EVALUATION_INTERNAL_ERROR: 评测执行失败"
            );
        } finally {
            activeWorkers.decrementAndGet();
        }
    }

    private void execute(
        long runId,
        String claimToken
    ) throws InterruptedException {
        if (!renewLease(runId, claimToken)) {
            throw new ClaimLostException();
        }

        EvalRunEntity run = runMapper.selectById(runId);
        if (run == null
            || !"RUNNING".equals(run.getStatus())
            || !claimToken.equals(run.getClaimToken())) {
            throw new ClaimLostException();
        }
        if (run.getOperatorId() == null) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "EVALUATION_OPERATOR_MISSING",
                "评测运行缺少触发用户",
                false
            );
        }
        EvalPlanEntity plan = planMapper.selectById(run.getPlanId());
        if (plan == null) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "EVAL_PLAN_NOT_FOUND",
                "评测方案不存在",
                false
            );
        }

        EvaluationCatalogService.LockedEvaluation locked =
            catalogService.verifyPlan(plan);
        prepareCases(runId, locked.manifest());

        Path workDir = null;
        try {
            workDir = Files.createTempDirectory(
                "parsedock-evaluation-"
            );
            Path resultsDir = Files.createDirectories(
                workDir.resolve("results")
            );
            Path manifestFile = workDir.resolve("cases.json");
            Files.write(manifestFile, locked.manifestBytes());

            for (EvaluationManifest.Case item
                : locked.manifest().cases()) {
                if (!renewLease(runId, claimToken)) {
                    throw new ClaimLostException();
                }
                EvalCaseEntity evalCase = requireCase(
                    runId,
                    item.caseCode()
                );
                CaseResultFile result = executeCase(
                    run,
                    plan,
                    locked,
                    item,
                    evalCase,
                    claimToken
                );
                writeJson(
                    resultsDir.resolve(item.caseCode() + ".json"),
                    result
                );
            }

            Path baselineFile = null;
            String baselineId = run.getBaselineId() == null
                ? null
                : String.valueOf(run.getBaselineId());
            if (run.getBaselineId() != null) {
                EvaluationResponse baseline =
                    runService.detail(run.getBaselineId());
                if (!"DONE".equals(baseline.status())) {
                    throw new ApiException(
                        HttpStatus.CONFLICT,
                        "BASELINE_NOT_COMPLETED",
                        "基线评测尚未完成",
                        false
                    );
                }
                baselineFile = workDir.resolve("baseline.json");
                writeJson(baselineFile, baseline);
            }

            if (!renewLease(runId, claimToken)) {
                throw new ClaimLostException();
            }
            Path outputFile = workDir.resolve("evaluation.json");
            EvaluationScriptOutput output = scriptRunner.run(
                locked.scriptPath(),
                manifestFile,
                locked.annotationsDir(),
                resultsDir,
                baselineFile,
                outputFile,
                locked.root(),
                run.getParserVer(),
                runId,
                run.getPlanId(),
                baselineId
            );
            validateOutput(
                run,
                locked.manifest(),
                output
            );
            persistSuccess(runId, claimToken, output);
        } catch (IOException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "EVALUATION_WORKSPACE_FAILED",
                "评测临时目录不可用",
                true
            );
        } finally {
            deleteTree(workDir);
        }
    }

    private void prepareCases(
        long runId,
        EvaluationManifest manifest
    ) {
        Map<String, EvalCaseEntity> existing = caseMap(runId);
        for (EvaluationManifest.Case item : manifest.cases()) {
            if (existing.containsKey(item.caseCode())) {
                continue;
            }
            EvalCaseEntity entity = new EvalCaseEntity();
            entity.setRunId(runId);
            entity.setCaseCode(item.caseCode());
            entity.setVerdict("PENDING");
            caseMapper.insert(entity);
        }
    }

    private CaseResultFile executeCase(
        EvalRunEntity run,
        EvalPlanEntity plan,
        EvaluationCatalogService.LockedEvaluation locked,
        EvaluationManifest.Case definition,
        EvalCaseEntity evalCase,
        String claimToken
    ) throws InterruptedException {
        String requestNo = evaluationRequestNo(
            run.getRunId(),
            definition.caseCode()
        );
        ParseJobEntity job = null;
        if (evalCase.getJobId() != null) {
            job = parseJobMapper.selectById(evalCase.getJobId());
            if (job == null) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "EVALUATION_JOB_MISSING",
                    "评测样例关联的解析运行不存在",
                    false
                );
            }
        } else {
            job = findJob(requestNo);
            if (job != null) {
                attachJob(
                    run.getRunId(),
                    definition.caseCode(),
                    job.getJobId()
                );
            }
        }

        if (job == null) {
            Path sourcePath = verifiedSourcePath(locked, definition);
            Instant startedAt = Instant.now();
            try {
                taskService.acceptEvaluationCase(
                    run.getOperatorId(),
                    requestNo,
                    sourcePath,
                    definition.route(),
                    plan.getPolicyId(),
                    run.getParserVer()
                );
            } catch (ApiException ex) {
                if (ex.getStatus().is5xxServerError()
                    || ex.getStatus() == HttpStatus.CONFLICT) {
                    throw ex;
                }
                return recordEarlyFailure(
                    run.getRunId(),
                    definition.caseCode(),
                    "",
                    ex.getCode(),
                    startedAt
                );
            }

            job = findJob(requestNo);
            if (job == null || job.getJobId() == null) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "EVALUATION_JOB_MISSING",
                    "评测样例受理后未找到解析运行",
                    false
                );
            }
            attachJob(
                run.getRunId(),
                definition.caseCode(),
                job.getJobId()
            );
        }

        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(
            properties.jobTimeoutMs()
        );
        while (true) {
            if (!renewLease(run.getRunId(), claimToken)) {
                throw new ClaimLostException();
            }
            job = parseJobMapper.selectById(job.getJobId());
            if (job == null) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "EVALUATION_JOB_MISSING",
                    "评测样例关联的解析运行不存在",
                    false
                );
            }
            if (TERMINAL_JOB_STATES.contains(job.getStatus())) {
                break;
            }
            if (System.nanoTime() >= deadline) {
                return recordTerminalFailure(
                    run.getRunId(),
                    definition.caseCode(),
                    job,
                    null,
                    "EVALUATION_JOB_TIMEOUT",
                    "评测样例解析超时",
                    Instant.now()
                );
            }
            Thread.sleep(properties.pollDelayMs());
        }

        if ("FAILED".equals(job.getStatus())) {
            String errorCode = job.getErrorCode() == null
                ? "PARSE_FAILED"
                : job.getErrorCode();
            return recordTerminalFailure(
                run.getRunId(),
                definition.caseCode(),
                job,
                null,
                errorCode,
                "解析运行失败",
                localToInstant(job.getFinishedAt())
            );
        }

        ResultRevEntity revision;
        try {
            revision = resultAccessService.latestRevision(job.getJobId());
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "评测版本读取失败",
                true
            );
        }
        if (revision == null) {
            return recordTerminalFailure(
                run.getRunId(),
                definition.caseCode(),
                job,
                null,
                "REVISION_MISSING",
                "解析完成但未找到发布版本",
                localToInstant(job.getFinishedAt())
            );
        }

        updateCaseState(
            run.getRunId(),
            definition.caseCode(),
            revision.getRevNo(),
            "PENDING",
            null
        );

        ResultDocumentResponse document;
        try {
            document = resultQueryService.result(
                run.getOperatorId(),
                job.getRequestNo(),
                revision.getRevNo()
            );
        } catch (ApiException ex) {
            return recordTerminalFailure(
                run.getRunId(),
                definition.caseCode(),
                job,
                revision.getRevNo(),
                ex.getCode(),
                ex.getMessage(),
                localToInstant(job.getFinishedAt())
            );
        }

        Instant acceptedAt = localToInstant(job.getCreatedAt());
        Instant finishedAt = localToInstant(job.getFinishedAt());
        return new CaseResultFile(
            definition.caseCode(),
            job.getRequestNo(),
            revision.getRevNo(),
            job.getStatus(),
            acceptedAt,
            finishedAt,
            elapsedSeconds(acceptedAt, finishedAt),
            null,
            objectMapper.valueToTree(document)
        );
    }

    private CaseResultFile recordEarlyFailure(
        long runId,
        String caseCode,
        String requestNo,
        String errorCode,
        Instant startedAt
    ) {
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("reason", "acceptance_failed");
        detail.put("error_code", errorCode);
        updateCaseState(
            runId,
            caseCode,
            null,
            "ERROR",
            json(detail)
        );
        Instant finishedAt = Instant.now();
        return new CaseResultFile(
            caseCode,
            requestNo,
            null,
            "FAILED",
            startedAt,
            finishedAt,
            elapsedSeconds(startedAt, finishedAt),
            errorCode,
            null
        );
    }

    private CaseResultFile recordTerminalFailure(
        long runId,
        String caseCode,
        ParseJobEntity job,
        Integer revNo,
        String errorCode,
        String reason,
        Instant finishedAt
    ) {
        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("reason", reason);
        detail.put("error_code", errorCode);
        updateCaseState(
            runId,
            caseCode,
            revNo,
            "ERROR",
            json(detail)
        );
        Instant acceptedAt = localToInstant(job.getCreatedAt());
        Instant actualFinishedAt = finishedAt == null
            ? Instant.now()
            : finishedAt;
        return new CaseResultFile(
            caseCode,
            job.getRequestNo(),
            revNo,
            "FAILED",
            acceptedAt,
            actualFinishedAt,
            elapsedSeconds(acceptedAt, actualFinishedAt),
            errorCode,
            null
        );
    }

    private void validateOutput(
        EvalRunEntity run,
        EvaluationManifest manifest,
        EvaluationScriptOutput output
    ) {
        Set<String> expectedCodes = new HashSet<>();
        for (EvaluationManifest.Case item : manifest.cases()) {
            expectedCodes.add(item.caseCode());
        }
        Set<String> outputCodes = new HashSet<>();
        for (EvaluationScriptOutput.Case item : output.cases()) {
            if (!outputCodes.add(item.caseCode())) {
                throw invalidOutput();
            }
        }
        if (!expectedCodes.equals(outputCodes)) {
            throw invalidOutput();
        }

        Map<String, EvalCaseEntity> cases = caseMap(run.getRunId());
        for (EvaluationScriptOutput.Case item : output.cases()) {
            EvalCaseEntity stored = cases.get(item.caseCode());
            if (stored == null) {
                throw invalidOutput();
            }
            if (stored.getJobId() == null) {
                if (!item.requestNo().isEmpty()
                    || item.revNo() != null) {
                    throw invalidOutput();
                }
                continue;
            }
            ParseJobEntity job =
                parseJobMapper.selectById(stored.getJobId());
            if (job == null
                || !Objects.equals(job.getRequestNo(), item.requestNo())
                || !Objects.equals(stored.getRevNo(), item.revNo())) {
                throw invalidOutput();
            }
        }
    }

    private void persistSuccess(
        long runId,
        String claimToken,
        EvaluationScriptOutput output
    ) {
        transactionTemplate.executeWithoutResult(status -> {
            for (EvaluationScriptOutput.Case item : output.cases()) {
                LambdaUpdateWrapper<EvalCaseEntity> update =
                    Wrappers.<EvalCaseEntity>lambdaUpdate()
                        .eq(EvalCaseEntity::getRunId, runId)
                        .eq(EvalCaseEntity::getCaseCode, item.caseCode())
                        .set(EvalCaseEntity::getVerdict, item.verdict())
                        .set(
                            EvalCaseEntity::getDetail,
                            nullableJson(item.detail())
                        );
                if (caseMapper.update(null, update) != 1) {
                    throw invalidOutput();
                }
            }

            metricMapper.delete(
                Wrappers.<EvalMetricEntity>lambdaQuery()
                    .eq(EvalMetricEntity::getRunId, runId)
            );
            for (EvaluationScriptOutput.Metric metric
                : output.metrics()) {
                EvalMetricEntity entity = new EvalMetricEntity();
                entity.setRunId(runId);
                entity.setMetricCode(metric.metricCode());
                entity.setMetricValue(metric.metricValue());
                entity.setUnitCode(metric.unitCode());
                entity.setSampleCount(metric.sampleCount());
                entity.setEvidence(json(metric.evidence()));
                if (metricMapper.insert(entity) != 1) {
                    throw new IllegalStateException(
                        "Evaluation metric insert failed"
                    );
                }
            }
            if (runMapper.finish(
                runId,
                claimToken,
                utcNow()
            ) != 1) {
                throw new ClaimLostException();
            }
        });
    }

    private void failRun(
        long runId,
        String claimToken,
        String reason
    ) {
        String failureReason = abbreviate(reason, 512);
        String detail = json(Map.of(
            "reason", "evaluation_failed",
            "message", failureReason
        ));
        try {
            transactionTemplate.executeWithoutResult(status -> {
                if (runMapper.fail(
                    runId,
                    claimToken,
                    utcNow(),
                    failureReason
                ) != 1) {
                    throw new ClaimLostException();
                }
                caseMapper.update(
                    null,
                    Wrappers.<EvalCaseEntity>lambdaUpdate()
                        .eq(EvalCaseEntity::getRunId, runId)
                        .eq(EvalCaseEntity::getVerdict, "PENDING")
                        .set(EvalCaseEntity::getVerdict, "ERROR")
                        .set(EvalCaseEntity::getDetail, detail)
                );
            });
        } catch (ClaimLostException ignored) {
            // 租约已经转交，旧执行器不能覆盖新状态
        } catch (DataAccessException ex) {
            log.error(
                "Unable to persist failure for evaluation run {}",
                runId,
                ex
            );
        }
    }

    private void attachJob(
        long runId,
        String caseCode,
        long jobId
    ) {
        int updated = caseMapper.update(
            null,
            Wrappers.<EvalCaseEntity>lambdaUpdate()
                .eq(EvalCaseEntity::getRunId, runId)
                .eq(EvalCaseEntity::getCaseCode, caseCode)
                .set(EvalCaseEntity::getJobId, jobId)
                .set(EvalCaseEntity::getVerdict, "PENDING")
                .set(EvalCaseEntity::getDetail, null)
        );
        if (updated != 1) {
            throw new IllegalStateException(
                "Evaluation case attach failed"
            );
        }
    }

    private void updateCaseState(
        long runId,
        String caseCode,
        Integer revNo,
        String verdict,
        String detail
    ) {
        LambdaUpdateWrapper<EvalCaseEntity> update =
            Wrappers.<EvalCaseEntity>lambdaUpdate()
                .eq(EvalCaseEntity::getRunId, runId)
                .eq(EvalCaseEntity::getCaseCode, caseCode)
                .set(EvalCaseEntity::getVerdict, verdict)
                .set(EvalCaseEntity::getDetail, detail);
        if (revNo != null) {
            update.set(EvalCaseEntity::getRevNo, revNo);
        }
        if (caseMapper.update(null, update) != 1) {
            throw new IllegalStateException(
                "Evaluation case update failed"
            );
        }
    }

    private EvalCaseEntity requireCase(
        long runId,
        String caseCode
    ) {
        EvalCaseEntity entity = caseMapper.selectOne(
            Wrappers.<EvalCaseEntity>lambdaQuery()
                .eq(EvalCaseEntity::getRunId, runId)
                .eq(EvalCaseEntity::getCaseCode, caseCode)
                .last("LIMIT 1")
        );
        if (entity == null) {
            throw new IllegalStateException(
                "Evaluation case row missing"
            );
        }
        return entity;
    }

    private Map<String, EvalCaseEntity> caseMap(long runId) {
        Map<String, EvalCaseEntity> result = new HashMap<>();
        for (EvalCaseEntity entity : caseMapper.selectList(
            Wrappers.<EvalCaseEntity>lambdaQuery()
                .eq(EvalCaseEntity::getRunId, runId)
        )) {
            result.put(entity.getCaseCode(), entity);
        }
        return result;
    }

    private ParseJobEntity findJob(String requestNo) {
        return parseJobMapper.selectOne(
            Wrappers.<ParseJobEntity>lambdaQuery()
                .eq(ParseJobEntity::getRequestNo, requestNo)
                .last("LIMIT 1")
        );
    }

    private Path verifiedSourcePath(
        EvaluationCatalogService.LockedEvaluation locked,
        EvaluationManifest.Case definition
    ) {
        return catalogService.verifyCaseSource(locked, definition);
    }

    private boolean renewLease(long runId, String claimToken) {
        return runMapper.renew(
            runId,
            claimToken,
            utcNow().plusNanos(
                TimeUnit.MILLISECONDS.toNanos(
                    properties.leaseDurationMs()
                )
            )
        ) == 1;
    }

    private String evaluationRequestNo(
        long runId,
        String caseCode
    ) {
        return "EV-" + runId + "-"
            + sha256(caseCode).substring(0, 24);
    }

    private String sha256(String raw) {
        try {
            return java.util.HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256")
                    .digest(raw.getBytes(StandardCharsets.UTF_8))
            );
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private void writeJson(Path target, Object value) {
        try {
            objectMapper.writeValue(target.toFile(), value);
        } catch (IOException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "EVALUATION_WORKSPACE_FAILED",
                "评测数据写入失败",
                true
            );
        }
    }

    private String json(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(
                "Cannot serialize evaluation JSON",
                ex
            );
        }
    }

    private String nullableJson(JsonNode node) {
        if (node == null || node.isNull()) {
            return null;
        }
        return json(node);
    }

    private double elapsedSeconds(
        Instant acceptedAt,
        Instant finishedAt
    ) {
        if (acceptedAt == null || finishedAt == null) {
            return 0.0;
        }
        long millis = Math.max(
            0,
            Duration.between(acceptedAt, finishedAt).toMillis()
        );
        return millis / 1000.0;
    }

    private Instant localToInstant(LocalDateTime value) {
        return value == null
            ? Instant.now()
            : value.toInstant(ZoneOffset.UTC);
    }

    private LocalDateTime utcNow() {
        return LocalDateTime.now(Clock.systemUTC())
            .truncatedTo(ChronoUnit.MILLIS);
    }

    private void deleteTree(Path root) {
        if (root == null) {
            return;
        }
        try (Stream<Path> paths = Files.walk(root)) {
            paths.sorted(Comparator.reverseOrder())
                .forEach(path -> {
                    try {
                        Files.deleteIfExists(path);
                    } catch (IOException ignored) {
                        // 临时目录清理失败不影响评测结果
                    }
                });
        } catch (IOException ignored) {
            // 临时目录清理失败不影响评测结果
        }
    }

    private String abbreviate(String raw, int maxLength) {
        String value = raw == null ? "" : raw;
        value = value
            .replace('\r', ' ')
            .replace('\n', ' ')
            .replaceAll("\\s+", " ")
            .trim();
        return value.length() <= maxLength
            ? value
            : value.substring(0, maxLength);
    }

    private ApiException artifactChanged() {
        return new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "EVALUATION_ARTIFACTS_INVALID",
            "评测资料在运行期间发生变化",
            false
        );
    }

    private ApiException invalidOutput() {
        return new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "EVALUATION_SCRIPT_FAILED",
            "评测脚本输出与锁定样例不一致",
            false
        );
    }

    private static final class ClaimLostException
        extends RuntimeException {
    }

    private record CaseResultFile(
        @JsonProperty("case_code") String caseCode,
        @JsonProperty("request_no") String requestNo,
        @JsonProperty("rev_no") Integer revNo,
        String status,
        @JsonProperty("accepted_at") Instant acceptedAt,
        @JsonProperty("finished_at") Instant finishedAt,
        @JsonProperty("elapsed_seconds") double elapsedSeconds,
        @JsonProperty("error_code") String errorCode,
        JsonNode ir
    ) {
    }
}
