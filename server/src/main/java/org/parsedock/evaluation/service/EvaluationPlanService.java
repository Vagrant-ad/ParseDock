package org.parsedock.evaluation.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.parsedock.evaluation.dto.PlanInputRequest;
import org.parsedock.evaluation.dto.PlanResponse;
import org.parsedock.evaluation.entity.EvalPlanEntity;
import org.parsedock.evaluation.mapper.EvalPlanMapper;
import org.parsedock.task.entity.RunPolicyEntity;
import org.parsedock.task.mapper.RunPolicyMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.List;

@Service
@Profile("!mock")
public class EvaluationPlanService {

    private final EvalPlanMapper planMapper;
    private final RunPolicyMapper runPolicyMapper;
    private final EvaluationCatalogService catalogService;
    private final ObjectMapper objectMapper;

    public EvaluationPlanService(
        EvalPlanMapper planMapper,
        RunPolicyMapper runPolicyMapper,
        EvaluationCatalogService catalogService,
        ObjectMapper objectMapper
    ) {
        this.planMapper = planMapper;
        this.runPolicyMapper = runPolicyMapper;
        this.catalogService = catalogService;
        this.objectMapper = objectMapper;
    }

    public PlanResponse create(PlanInputRequest request) {
        long policyId = parsePositiveLong(
            request.getPolicyId(),
            "policy_id"
        );
        RunPolicyEntity policy = runPolicyMapper.selectById(policyId);
        if (policy == null
            || policy.getModelMode() == null) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "POLICY_NOT_AVAILABLE",
                "所选策略版本不可用",
                false
            );
        }

        EvaluationCatalogService.LockedEvaluation locked =
            catalogService.lock(request, policy);
        String environmentJson = writeJson(locked.environment());

        EvalPlanEntity entity = new EvalPlanEntity();
        entity.setDatasetVer(request.getDatasetVer().trim());
        entity.setManifestKey(locked.manifestKey());
        entity.setMetricVer(request.getMetricVer().trim());
        entity.setScriptVer(request.getScriptVer().trim());
        entity.setPolicyId(policyId);
        entity.setEnvironment(environmentJson);
        entity.setCreatedAt(
            LocalDateTime.now(Clock.systemUTC())
                .truncatedTo(ChronoUnit.MILLIS)
        );
        try {
            if (planMapper.insert(entity) != 1
                || entity.getPlanId() == null) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "EVALUATION_PLAN_PERSIST_FAILED",
                    "评测方案保存失败",
                    true
                );
            }
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "EVALUATION_PLAN_PERSIST_FAILED",
                "评测方案保存失败",
                true
            );
        }
        return toResponse(entity);
    }

    public PageResponse<PlanResponse> list(int page, int size) {
        validatePagination(page, size);
        long total;
        List<EvalPlanEntity> entities;
        try {
            total = planMapper.selectCount(null);
            long offset = (long) (page - 1) * size;
            entities = planMapper.selectList(
                Wrappers.<EvalPlanEntity>lambdaQuery()
                    .orderByDesc(EvalPlanEntity::getPlanId)
                    .last("LIMIT " + size + " OFFSET " + offset)
            );
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "评测方案暂不可用",
                true
            );
        }
        return new PageResponse<>(
            entities.stream().map(this::toResponse).toList(),
            total
        );
    }

    public EvalPlanEntity requirePlan(long planId) {
        EvalPlanEntity plan;
        try {
            plan = planMapper.selectById(planId);
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "评测方案暂不可用",
                true
            );
        }
        if (plan == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "EVAL_PLAN_NOT_FOUND",
                "评测方案不存在",
                false
            );
        }
        return plan;
    }

    private PlanResponse toResponse(EvalPlanEntity entity) {
        JsonNode environment =
            catalogService.parseEnvironment(entity.getEnvironment());
        return new PlanResponse(
            entity.getDatasetVer(),
            entity.getMetricVer(),
            entity.getScriptVer(),
            String.valueOf(entity.getPolicyId()),
            String.valueOf(entity.getPlanId()),
            environment
        );
    }

    private String writeJson(Object value) {
        try {
            return objectMapper.writeValueAsString(value);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException(
                "Cannot serialize evaluation environment",
                ex
            );
        }
    }

    private long parsePositiveLong(String raw, String field) {
        try {
            long value = Long.parseLong(raw);
            if (value <= 0) {
                throw new NumberFormatException();
            }
            return value;
        } catch (NumberFormatException ex) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_REQUEST",
                field + " 必须是正整数",
                false
            );
        }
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
}
