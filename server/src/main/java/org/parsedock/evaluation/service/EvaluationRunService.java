package org.parsedock.evaluation.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.parsedock.evaluation.EvaluationProperties;
import org.parsedock.evaluation.dto.EvalRunResponse;
import org.parsedock.evaluation.dto.EvaluationResponse;
import org.parsedock.evaluation.dto.StartEvaluationRequest;
import org.parsedock.evaluation.entity.EvalCaseEntity;
import org.parsedock.evaluation.entity.EvalMetricEntity;
import org.parsedock.evaluation.entity.EvalPlanEntity;
import org.parsedock.evaluation.entity.EvalRunEntity;
import org.parsedock.evaluation.mapper.EvalCaseMapper;
import org.parsedock.evaluation.mapper.EvalMetricMapper;
import org.parsedock.evaluation.mapper.EvalRunMapper;
import org.parsedock.security.AppUserPrincipal;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.mapper.ParseJobMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Clock;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
@Profile("!mock")
public class EvaluationRunService {

    private static final List<String> METRIC_ORDER = List.of(
        "DIGIT_ACC",
        "CER_OCR",
        "READING_ORDER",
        "HEADING_TREE",
        "STRUCT_COMPLETE",
        "ANCHOR_COMPLETE",
        "ASSET_IMAGE",
        "ASSET_TABLE",
        "ASSET_FORMULA",
        "ASSET_LINK",
        "LOWQ_RECALL",
        "TIME_100P"
    );
    private static final Set<String> UNITS =
        Set.of("RATIO", "SECOND");

    private final EvaluationProperties properties;
    private final EvaluationPlanService planService;
    private final EvalRunMapper runMapper;
    private final EvalCaseMapper caseMapper;
    private final EvalMetricMapper metricMapper;
    private final ParseJobMapper parseJobMapper;
    private final ObjectMapper objectMapper;

    public EvaluationRunService(
        EvaluationProperties properties,
        EvaluationPlanService planService,
        EvalRunMapper runMapper,
        EvalCaseMapper caseMapper,
        EvalMetricMapper metricMapper,
        ParseJobMapper parseJobMapper,
        ObjectMapper objectMapper
    ) {
        this.properties = properties;
        this.planService = planService;
        this.runMapper = runMapper;
        this.caseMapper = caseMapper;
        this.metricMapper = metricMapper;
        this.parseJobMapper = parseJobMapper;
        this.objectMapper = objectMapper;
    }

    public EvalRunResponse start(
        AppUserPrincipal principal,
        String rawPlanId,
        StartEvaluationRequest request
    ) {
        long planId = parsePositiveLong(rawPlanId, "plan_id");
        EvalPlanEntity plan = planService.requirePlan(planId);
        String parserVer = request.getParserVer().trim();
        if (!normalizedParsers().contains(parserVer)
            || !planAllowsParser(plan, parserVer)) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "PARSER_VERSION_UNAVAILABLE",
                "所选解析器版本不可用",
                false
            );
        }

        Long baselineId = null;
        if (request.getBaselineId() != null) {
            baselineId = parsePositiveLong(
                request.getBaselineId(),
                "baseline_id"
            );
            EvalRunEntity baseline = requireRunOrNull(baselineId);
            if (baseline == null
                || !planIdEquals(baseline.getPlanId(), plan.getPlanId())) {
                throw new ApiException(
                    HttpStatus.CONFLICT,
                    "BASELINE_INVALID",
                    "基线必须来自同一评测方案",
                    false
                );
            }
            if (!"DONE".equals(baseline.getStatus())) {
                throw new ApiException(
                    HttpStatus.CONFLICT,
                    "BASELINE_NOT_COMPLETED",
                    "基线评测尚未成功完成",
                    false
                );
            }
        }

        EvalRunEntity run = new EvalRunEntity();
        run.setPlanId(planId);
        run.setOperatorId(principal.userId());
        run.setBaselineId(baselineId);
        run.setParserVer(parserVer);
        run.setStatus("QUEUED");
        run.setCreatedAt(
            LocalDateTime.now(Clock.systemUTC())
                .truncatedTo(ChronoUnit.MILLIS)
        );
        try {
            if (runMapper.insert(run) != 1
                || run.getRunId() == null) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "EVAL_RUN_PERSIST_FAILED",
                    "评测运行创建失败",
                    true
                );
            }
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "EVAL_RUN_PERSIST_FAILED",
                "评测运行创建失败",
                true
            );
        }
        return toRunResponse(run);
    }

    public PageResponse<EvalRunResponse> listRuns(
        String rawPlanId,
        int page,
        int size
    ) {
        long planId = parsePositiveLong(rawPlanId, "plan_id");
        planService.requirePlan(planId);
        validatePagination(page, size);
        try {
            long total = runMapper.selectCount(
                Wrappers.<EvalRunEntity>lambdaQuery()
                    .eq(EvalRunEntity::getPlanId, planId)
            );
            long offset = (long) (page - 1) * size;
            List<EvalRunEntity> runs = runMapper.selectList(
                Wrappers.<EvalRunEntity>lambdaQuery()
                    .eq(EvalRunEntity::getPlanId, planId)
                    .orderByAsc(EvalRunEntity::getRunId)
                    .last("LIMIT " + size + " OFFSET " + offset)
            );
            return new PageResponse<>(
                runs.stream().map(this::toRunResponse).toList(),
                total
            );
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "评测运行暂不可用",
                true
            );
        }
    }

    public EvaluationResponse detail(String rawRunId) {
        return detail(parsePositiveLong(rawRunId, "run_id"));
    }

    public EvaluationResponse detail(long runId) {
        EvalRunEntity run;
        List<EvalMetricEntity> metrics;
        List<EvalCaseEntity> cases;
        try {
            run = runMapper.selectById(runId);
            if (run == null) {
                throw new ApiException(
                    HttpStatus.NOT_FOUND,
                    "EVAL_RUN_NOT_FOUND",
                    "评测运行不存在",
                    false
                );
            }
            metrics = metricMapper.selectList(
                Wrappers.<EvalMetricEntity>lambdaQuery()
                    .eq(EvalMetricEntity::getRunId, runId)
            );
            cases = caseMapper.selectList(
                Wrappers.<EvalCaseEntity>lambdaQuery()
                    .eq(EvalCaseEntity::getRunId, runId)
                    .orderByAsc(EvalCaseEntity::getCaseCode)
            );
        } catch (ApiException ex) {
            throw ex;
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "评测结果暂不可用",
                true
            );
        }

        metrics.sort(metricComparator());
        Map<String, BigDecimal> baselineValues;
        try {
            baselineValues = baselineValues(run.getBaselineId());
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "基线指标暂不可用",
                true
            );
        }
        List<EvaluationResponse.Metric> metricResponses = new ArrayList<>();
        for (EvalMetricEntity metric : metrics) {
            if (metric.getMetricCode() == null
                || metric.getSampleCount() == null
                || metric.getSampleCount() < 0
                || !UNITS.contains(metric.getUnitCode())) {
                throw invalidData();
            }
            metricResponses.add(
                new EvaluationResponse.Metric(
                    metric.getMetricCode(),
                    metric.getMetricValue(),
                    metric.getUnitCode(),
                    metric.getSampleCount(),
                    requiredJson(metric.getEvidence(), true),
                    delta(metric, baselineValues)
                )
            );
        }

        Map<Long, ParseJobEntity> jobs;
        try {
            jobs = loadJobs(cases);
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "评测请求信息暂不可用",
                true
            );
        }
        List<EvaluationResponse.Case> caseResponses = cases.stream()
            .map(item -> new EvaluationResponse.Case(
                item.getCaseCode(),
                item.getJobId() == null
                    ? ""
                    : requiredJob(jobs, item.getJobId()).getRequestNo(),
                item.getRevNo(),
                item.getVerdict(),
                requiredJson(item.getDetail(), false)
            ))
            .toList();

        return new EvaluationResponse(
            String.valueOf(run.getRunId()),
            String.valueOf(run.getPlanId()),
            run.getParserVer(),
            run.getBaselineId() == null
                ? null
                : String.valueOf(run.getBaselineId()),
            run.getStatus(),
            run.getFailureReason(),
            List.copyOf(metricResponses),
            caseResponses
        );
    }

    public EvalRunEntity requireRun(long runId) {
        EvalRunEntity run = requireRunOrNull(runId);
        if (run == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "EVAL_RUN_NOT_FOUND",
                "评测运行不存在",
                false
            );
        }
        return run;
    }

    private EvalRunEntity requireRunOrNull(long runId) {
        try {
            return runMapper.selectById(runId);
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "评测运行暂不可用",
                true
            );
        }
    }

    private Map<String, BigDecimal> baselineValues(Long baselineId) {
        Map<String, BigDecimal> result = new HashMap<>();
        if (baselineId == null) {
            return result;
        }
        List<EvalMetricEntity> baseline = metricMapper.selectList(
            Wrappers.<EvalMetricEntity>lambdaQuery()
                .eq(EvalMetricEntity::getRunId, baselineId)
        );
        for (EvalMetricEntity metric : baseline) {
            if (metric.getMetricCode() != null) {
                result.put(
                    metric.getMetricCode(),
                    metric.getMetricValue()
                );
            }
        }
        return result;
    }

    private BigDecimal delta(
        EvalMetricEntity metric,
        Map<String, BigDecimal> baselineValues
    ) {
        if (!baselineValues.containsKey(metric.getMetricCode())
            || metric.getMetricValue() == null
            || baselineValues.get(metric.getMetricCode()) == null) {
            return null;
        }
        BigDecimal difference = metric.getMetricValue().subtract(
            baselineValues.get(metric.getMetricCode())
        );
        if ("RATIO".equals(metric.getUnitCode())) {
            return difference
                .multiply(BigDecimal.valueOf(100))
                .setScale(4, RoundingMode.HALF_UP);
        }
        if ("SECOND".equals(metric.getUnitCode())) {
            return difference.setScale(3, RoundingMode.HALF_UP);
        }
        throw invalidData();
    }

    private Map<Long, ParseJobEntity> loadJobs(
        List<EvalCaseEntity> cases
    ) {
        Set<Long> jobIds = new HashSet<>();
        for (EvalCaseEntity item : cases) {
            if (item.getJobId() != null) {
                jobIds.add(item.getJobId());
            }
        }
        if (jobIds.isEmpty()) {
            return Map.of();
        }
        Map<Long, ParseJobEntity> result = new HashMap<>();
        for (ParseJobEntity job : parseJobMapper.selectByIds(jobIds)) {
            result.put(job.getJobId(), job);
        }
        return result;
    }

    private ParseJobEntity requiredJob(
        Map<Long, ParseJobEntity> jobs,
        long jobId
    ) {
        ParseJobEntity job = jobs.get(jobId);
        if (job == null || job.getRequestNo() == null) {
            throw invalidData();
        }
        return job;
    }

    private JsonNode requiredJson(String raw, boolean required) {
        if (raw == null) {
            if (required) {
                throw invalidData();
            }
            return null;
        }
        try {
            JsonNode node = objectMapper.readTree(raw);
            if (node == null || node.isNull()) {
                if (required) {
                    throw invalidData();
                }
                return null;
            }
            return node;
        } catch (JsonProcessingException ex) {
            throw invalidData();
        }
    }

    private Comparator<EvalMetricEntity> metricComparator() {
        return Comparator
            .comparingInt((EvalMetricEntity item) -> {
                int index = METRIC_ORDER.indexOf(item.getMetricCode());
                return index < 0 ? Integer.MAX_VALUE : index;
            })
            .thenComparing(
                EvalMetricEntity::getMetricCode,
                Comparator.nullsLast(String::compareTo)
            );
    }

    private EvalRunResponse toRunResponse(EvalRunEntity entity) {
        return new EvalRunResponse(
            String.valueOf(entity.getRunId()),
            String.valueOf(entity.getPlanId()),
            entity.getParserVer(),
            entity.getBaselineId() == null
                ? null
                : String.valueOf(entity.getBaselineId()),
            entity.getStatus()
        );
    }

    private Set<String> normalizedParsers() {
        Set<String> result = new HashSet<>();
        for (String value : properties.parserVersions()) {
            if (value != null && !value.isBlank()) {
                result.add(value.trim());
            }
        }
        return result;
    }

    private boolean planAllowsParser(
        EvalPlanEntity plan,
        String parserVer
    ) {
        try {
            JsonNode environment =
                objectMapper.readTree(plan.getEnvironment());
            JsonNode versions = environment == null
                ? null
                : environment.get("parser_versions");
            if (versions == null || !versions.isArray()) {
                throw invalidData();
            }
            for (JsonNode version : versions) {
                if (version.isTextual()
                    && parserVer.equals(version.asText())) {
                    return true;
                }
            }
            return false;
        } catch (JsonProcessingException ex) {
            throw invalidData();
        }
    }

    private boolean planIdEquals(Long left, Long right) {
        return left != null && right != null && left.equals(right);
    }

    private long parsePositiveLong(String raw, String field) {
        if (raw == null || !raw.matches("[1-9][0-9]*")) {
            throw invalidPositiveLong(field);
        }
        try {
            long value = Long.parseLong(raw);
            if (value <= 0) {
                throw new NumberFormatException();
            }
            return value;
        } catch (NumberFormatException ex) {
            throw invalidPositiveLong(field);
        }
    }

    private ApiException invalidPositiveLong(String field) {
        return new ApiException(
            HttpStatus.BAD_REQUEST,
            "INVALID_REQUEST",
            field + " 必须是正整数",
            false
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
            "EVALUATION_DATA_INVALID",
            "评测结果数据不可用",
            false
        );
    }
}
