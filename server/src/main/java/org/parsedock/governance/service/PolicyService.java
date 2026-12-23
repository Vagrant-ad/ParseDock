package org.parsedock.governance.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import org.parsedock.common.error.ApiException;
import org.parsedock.config.ParseDockProperties;
import org.parsedock.governance.dto.PolicyCreatedResponse;
import org.parsedock.governance.dto.PolicyRequest;
import org.parsedock.security.AppUserPrincipal;
import org.parsedock.task.entity.RunPolicyEntity;
import org.parsedock.task.mapper.RunPolicyMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.StringUtils;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Locale;

@Service
@Profile("!mock")
public class PolicyService {

    private static final long ONE_MILLIS_NANOS = 1_000_000L;

    private final RunPolicyMapper runPolicyMapper;
    private final ParseDockProperties properties;
    private final TransactionTemplate transactionTemplate;

    public PolicyService(
        RunPolicyMapper runPolicyMapper,
        ParseDockProperties properties,
        PlatformTransactionManager transactionManager
    ) {
        this.runPolicyMapper = runPolicyMapper;
        this.properties = properties;
        this.transactionTemplate =
            new TransactionTemplate(transactionManager);
    }

    public PolicyCreatedResponse create(
        AppUserPrincipal principal,
        PolicyRequest request
    ) {
        String mode = normalizeMode(request.getModelMode());
        String modelVer = trimToNull(request.getModelVer());
        validateCapability(mode, modelVer);
        if ("OFF".equals(mode)) {
            modelVer = null;
        }

        String finalMode = mode;
        String finalModelVer = modelVer;
        PolicyCreatedResponse response =
            transactionTemplate.execute(status -> {
                RunPolicyEntity latest = runPolicyMapper.selectOne(
                    Wrappers.<RunPolicyEntity>lambdaQuery()
                        .orderByDesc(RunPolicyEntity::getEffectiveAt)
                        .orderByDesc(RunPolicyEntity::getPolicyId)
                        .last("LIMIT 1 FOR UPDATE")
                );
                LocalDateTime effectiveAt = nextEffectiveAt(
                    latest == null ? null : latest.getEffectiveAt()
                );

                RunPolicyEntity policy = new RunPolicyEntity();
                policy.setModelMode(finalMode);
                policy.setModelVer(finalModelVer);
                policy.setOperatorId(principal.userId());
                policy.setEffectiveAt(effectiveAt);
                if (runPolicyMapper.insert(policy) != 1
                    || policy.getPolicyId() == null) {
                    throw new ApiException(
                        HttpStatus.SERVICE_UNAVAILABLE,
                        "POLICY_PERSIST_FAILED",
                        "运行策略保存失败",
                        true
                    );
                }
                return new PolicyCreatedResponse(
                    String.valueOf(policy.getPolicyId()),
                    effectiveAt.toInstant(ZoneOffset.UTC)
                );
            });
        if (response == null) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "POLICY_PERSIST_FAILED",
                "运行策略保存失败",
                true
            );
        }
        return response;
    }

    private void validateCapability(
        String mode,
        String modelVer
    ) {
        if ("OFF".equals(mode)) {
            if (modelVer != null) {
                throw new ApiException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "INVALID_POLICY",
                    "OFF 策略不能设置模型版本",
                    false
                );
            }
            return;
        }
        if (modelVer == null) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "MODEL_UNAVAILABLE",
                "启用模型策略时必须提供 model_ver",
                false
            );
        }

        ParseDockProperties.Policy deployment = properties.policy();
        String deploymentMode = normalizeMode(deployment.modelMode());
        String deploymentVer = trimToNull(deployment.modelVer());
        if ("EXTERNAL".equals(mode)
            && !deployment.allowExternal()) {
            throw new ApiException(
                HttpStatus.FORBIDDEN,
                "EXTERNAL_NOT_ALLOWED",
                "当前部署未授权外部模型调用",
                false
            );
        }
        if (!mode.equals(deploymentMode)
            || deploymentVer == null
            || !modelVer.equals(deploymentVer)
            || ("EXTERNAL".equals(mode)
                && !deployment.allowExternal())) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "MODEL_UNAVAILABLE",
                "策略模式或模型版本与部署配置不一致",
                false
            );
        }
    }

    private LocalDateTime nextEffectiveAt(LocalDateTime previous) {
        LocalDateTime now = LocalDateTime.now(
                Clock.systemUTC()
            )
            .truncatedTo(ChronoUnit.MILLIS);
        if (previous != null && !now.isAfter(previous)) {
            return previous.plusNanos(ONE_MILLIS_NANOS);
        }
        return now;
    }

    private String normalizeMode(String raw) {
        String mode = raw == null
            ? ""
            : raw.trim().toUpperCase(Locale.ROOT);
        if (!"OFF".equals(mode)
            && !"LOCAL".equals(mode)
            && !"EXTERNAL".equals(mode)) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_POLICY",
                "model_mode 必须是 OFF、LOCAL 或 EXTERNAL",
                false
            );
        }
        return mode;
    }

    private String trimToNull(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        return value.trim();
    }
}
