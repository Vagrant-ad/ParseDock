package org.parsedock.trace.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import org.parsedock.common.error.ApiException;
import org.parsedock.integration.AgentCallException;
import org.parsedock.integration.AgentClient;
import org.parsedock.integration.ReplayDiff;
import org.parsedock.result.service.ResultAccessService;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ProcessStepEntity;
import org.parsedock.task.mapper.ProcessStepMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;

@Service
@Profile("!mock")
public class ReplayService {

    private final ResultAccessService accessService;
    private final ProcessStepMapper processStepMapper;
    private final StepSnapshotService snapshotService;
    private final AgentClient agentClient;

    public ReplayService(
        ResultAccessService accessService,
        ProcessStepMapper processStepMapper,
        StepSnapshotService snapshotService,
        AgentClient agentClient
    ) {
        this.accessService = accessService;
        this.processStepMapper = processStepMapper;
        this.snapshotService = snapshotService;
        this.agentClient = agentClient;
    }

    public ReplayDiff replay(
        String userId,
        String requestNo,
        int stepNo
    ) {
        ResultAccessService.AccessibleRun run =
            accessService.requireOwner(userId, requestNo);
        ProcessStepEntity step = processStepMapper.selectOne(
            Wrappers.<ProcessStepEntity>lambdaQuery()
                .eq(
                    ProcessStepEntity::getJobId,
                    run.job().getJobId()
                )
                .eq(ProcessStepEntity::getStepNo, stepNo)
                .last("LIMIT 1")
        );
        if (step == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "STEP_NOT_FOUND",
                "步骤不存在",
                false
            );
        }
        if ("RESTORE".equals(step.getStepCode())
            || !StringUtils.hasText(step.getSnapshotKey())) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "NOT_REPLAYABLE",
                "当前步骤不支持只读复算",
                false
            );
        }

        StepSnapshotService.SnapshotData snapshot =
            snapshotService.readStepSnapshot(run.job(), step);
        Path snapshotFile = null;
        Path bundleFile = null;
        try {
            Path input;
            if (snapshot.bytes().length
                <= StepSnapshotService.REPLAY_SINGLE_SNAPSHOT_LIMIT) {
                snapshotFile = writeTemp(snapshot.bytes());
                input = snapshotFile;
            } else {
                bundleFile = snapshotService.copyCandidateBundle(
                    run.job()
                );
                input = bundleFile;
            }

            ReplayDiff diff = agentClient.replay(
                input,
                stepNo,
                snapshot.snapshot().ruleVer()
            );
            if (diff == null || diff.stepNo() != stepNo) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "SERVICE_UNAVAILABLE",
                    "解析回放服务返回无效结果",
                    true
                );
            }
            return diff;
        } catch (AgentCallException ex) {
            throw mapAgentError(ex);
        } finally {
            deleteQuietly(snapshotFile);
            deleteQuietly(bundleFile);
        }
    }

    private Path writeTemp(byte[] bytes) {
        Path file = null;
        try {
            file = Files.createTempFile(
                "parsedock-replay-step-",
                ".json"
            );
            Files.write(
                file,
                bytes,
                StandardOpenOption.TRUNCATE_EXISTING
            );
            return file;
        } catch (IOException ex) {
            deleteQuietly(file);
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "无法准备回放快照",
                true
            );
        }
    }

    private ApiException mapAgentError(AgentCallException ex) {
        int status = ex.getStatus();
        String code = StringUtils.hasText(ex.getCode())
            ? ex.getCode()
            : "SERVICE_UNAVAILABLE";
        return switch (status) {
            case 404 -> new ApiException(
                HttpStatus.NOT_FOUND,
                code,
                replaySourceMessage(code),
                false
            );
            case 409 -> new ApiException(
                HttpStatus.CONFLICT,
                code,
                "快照版本或原规则版本不可用",
                false
            );
            case 422 -> new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                code,
                replaySourceMessage(code),
                false
            );
            case 413 -> new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                code,
                "回放快照超过大小限制",
                false
            );
            case 400 -> new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_REQUEST",
                "回放参数无效",
                false
            );
            case 401, 403 -> new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "AGENT_AUTH_FAILED",
                "解析回放服务凭据不可用",
                false
            );
            case 502 -> new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "AGENT_PROTOCOL_ERROR",
                "解析回放服务返回无效结果",
                false
            );
            default -> new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "解析回放服务暂不可用",
                true
            );
        };
    }

    private String replaySourceMessage(String code) {
        return switch (code) {
            case "NOT_REPLAYABLE" -> "当前步骤不支持只读复算";
            case "STEP_NOT_FOUND" -> "回放步骤不存在";
            case "RUN_NOT_FOUND" -> "历史运行记录不可用";
            case "SOURCE_MISSING" -> "历史原件不可用";
            default -> "回放快照损坏或与历史记录不符";
        };
    }

    private void deleteQuietly(Path path) {
        if (path == null) {
            return;
        }
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // 临时回放文件清理失败不影响响应
        }
    }
}
