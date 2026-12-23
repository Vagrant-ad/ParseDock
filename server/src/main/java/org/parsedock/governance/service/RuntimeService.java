package org.parsedock.governance.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import org.parsedock.common.error.ApiException;
import org.parsedock.governance.HealthService;
import org.parsedock.governance.dto.RuntimeResponse;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ProcessStepEntity;
import org.parsedock.task.entity.RunPolicyEntity;
import org.parsedock.task.mapper.ParseJobMapper;
import org.parsedock.task.mapper.ProcessStepMapper;
import org.parsedock.task.mapper.RunPolicyMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.ZoneOffset;
import java.util.List;

@Service
@Profile("!mock")
public class RuntimeService {

    private final ManifestService manifestService;
    private final HealthService healthService;
    private final RunPolicyMapper runPolicyMapper;
    private final ParseJobMapper parseJobMapper;
    private final ProcessStepMapper processStepMapper;

    public RuntimeService(
        ManifestService manifestService,
        HealthService healthService,
        RunPolicyMapper runPolicyMapper,
        ParseJobMapper parseJobMapper,
        ProcessStepMapper processStepMapper
    ) {
        this.manifestService = manifestService;
        this.healthService = healthService;
        this.runPolicyMapper = runPolicyMapper;
        this.parseJobMapper = parseJobMapper;
        this.processStepMapper = processStepMapper;
    }

    public RuntimeResponse runtime() {
        boolean registered = manifestService.registered();
        boolean healthy = healthService.isReady();
        try {
            RunPolicyEntity policy = runPolicyMapper.selectOne(
                Wrappers.<RunPolicyEntity>lambdaQuery()
                    .orderByDesc(RunPolicyEntity::getEffectiveAt)
                    .orderByDesc(RunPolicyEntity::getPolicyId)
                    .last("LIMIT 1")
            );
            if (policy == null || policy.getEffectiveAt() == null) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "RUN_POLICY_UNAVAILABLE",
                    "没有可用的运行策略",
                    false
                );
            }

            ParseJobEntity latestJob = parseJobMapper.selectOne(
                Wrappers.<ParseJobEntity>lambdaQuery()
                    .orderByDesc(ParseJobEntity::getCreatedAt)
                    .orderByDesc(ParseJobEntity::getJobId)
                    .last("LIMIT 1")
            );
            RuntimeResponse.Counts counts = counts(latestJob);
            return new RuntimeResponse(
                registered,
                healthy,
                String.valueOf(policy.getPolicyId()),
                policy.getModelMode(),
                policy.getModelVer(),
                policy.getEffectiveAt().toInstant(ZoneOffset.UTC),
                latestJob == null ? null : latestJob.getRequestNo(),
                counts
            );
        } catch (ApiException ex) {
            throw ex;
        } catch (DataAccessException ex) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "运行治理数据暂不可用",
                true
            );
        }
    }

    private RuntimeResponse.Counts counts(ParseJobEntity job) {
        if (job == null) {
            return new RuntimeResponse.Counts(0, 0, 0, 0);
        }
        List<ProcessStepEntity> steps = processStepMapper.selectList(
            Wrappers.<ProcessStepEntity>lambdaQuery()
                .eq(ProcessStepEntity::getJobId, job.getJobId())
        );
        long ocrLocal = 0;
        long llmLocal = 0;
        long external = 0;
        long blocked = 0;
        for (ProcessStepEntity step : steps) {
            if ("BLOCKED".equals(step.getOutcome())) {
                blocked++;
                continue;
            }
            if ("OCR_LOCAL".equals(step.getCallKind())) {
                ocrLocal++;
            } else if ("LLM_LOCAL".equals(step.getCallKind())) {
                llmLocal++;
            } else if ("EXTERNAL".equals(step.getCallKind())) {
                external++;
            }
        }
        return new RuntimeResponse.Counts(
            ocrLocal,
            llmLocal,
            external,
            blocked
        );
    }
}
