package org.parsedock.trace.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.integration.AgentStep;
import org.parsedock.publish.StepSnapshot;
import org.parsedock.task.entity.ParseJobEntity;
import org.parsedock.task.entity.ProcessStepEntity;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Objects;

@Component
@Profile("!mock")
public class StepSnapshotService {

    public static final long REPLAY_SINGLE_SNAPSHOT_LIMIT =
        16L * 1024 * 1024;
    private static final long MAX_STEP_SNAPSHOT_BYTES =
        32L * 1024 * 1024;
    private static final long MAX_CANDIDATE_BUNDLE_BYTES =
        512L * 1024 * 1024;

    private final ObjectStorage objectStorage;
    private final ObjectMapper objectMapper;

    public StepSnapshotService(
        ObjectStorage objectStorage,
        ObjectMapper objectMapper
    ) {
        this.objectStorage = objectStorage;
        this.objectMapper = objectMapper;
    }

    public SnapshotData readStepSnapshot(
        ParseJobEntity job,
        ProcessStepEntity step
    ) {
        if (step.getSnapshotKey() == null) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "NOT_REPLAYABLE",
                "当前步骤没有可用快照",
                false
            );
        }
        requirePrefix(
            step.getSnapshotKey(),
            "published/" + job.getRequestNo() + "/"
        );

        byte[] bytes = readBytes(
            step.getSnapshotKey(),
            MAX_STEP_SNAPSHOT_BYTES
        );
        StepSnapshot snapshot;
        try {
            snapshot = objectMapper.readValue(bytes, StepSnapshot.class);
        } catch (IOException ex) {
            throw invalidSnapshot();
        }
        validateSnapshot(job, step, snapshot);
        return new SnapshotData(bytes, snapshot);
    }

    public Path copyCandidateBundle(ParseJobEntity job) {
        String key = job.getCandidateBundleKey();
        byte[] expectedSha = job.getCandidateBundleSha256();
        if (!StringUtils.hasText(key)
            || expectedSha == null
            || expectedSha.length != 32) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "BUNDLE_MISSING",
                "完整候选包不可用",
                false
            );
        }
        requirePrefix(
            key,
            "candidates/" + job.getRequestNo() + "/"
        );
        if (!objectStorage.exists(key)) {
            throw storageUnavailable();
        }

        Path target = null;
        try {
            target = Files.createTempFile(
                "parsedock-replay-bundle-",
                ".zip"
            );
            MessageDigest digest = sha256();
            long total = 0;
            try (
                InputStream input = objectStorage.open(key);
                OutputStream output = Files.newOutputStream(
                    target,
                    StandardOpenOption.TRUNCATE_EXISTING
                )
            ) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = input.read(buffer)) != -1) {
                    total = Math.addExact(total, read);
                    if (total > MAX_CANDIDATE_BUNDLE_BYTES) {
                        throw new ApiException(
                            HttpStatus.UNPROCESSABLE_ENTITY,
                            "SNAPSHOT_TOO_LARGE",
                            "候选包超过回放大小限制",
                            false
                        );
                    }
                    digest.update(buffer, 0, read);
                    output.write(buffer, 0, read);
                }
            }
            if (!MessageDigest.isEqual(expectedSha, digest.digest())) {
                deleteQuietly(target);
                throw invalidSnapshot();
            }
            return target;
        } catch (ApiException ex) {
            deleteQuietly(target);
            throw ex;
        } catch (ArithmeticException ex) {
            deleteQuietly(target);
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "SNAPSHOT_TOO_LARGE",
                "候选包超过回放大小限制",
                false
            );
        } catch (IOException ex) {
            deleteQuietly(target);
            throw storageUnavailable();
        }
    }

    private byte[] readBytes(String key, long maxBytes) {
        if (!objectStorage.exists(key)) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "SNAPSHOT_NOT_FOUND",
                "步骤快照不存在",
                false
            );
        }
        try (InputStream input = objectStorage.open(key)) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total = Math.addExact(total, read);
                if (total > maxBytes) {
                    throw new ApiException(
                        HttpStatus.UNPROCESSABLE_ENTITY,
                        "SNAPSHOT_TOO_LARGE",
                        "步骤快照超过大小限制",
                        false
                    );
                }
                output.write(buffer, 0, read);
            }
            return output.toByteArray();
        } catch (ApiException ex) {
            throw ex;
        } catch (ArithmeticException ex) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "SNAPSHOT_TOO_LARGE",
                "步骤快照超过大小限制",
                false
            );
        } catch (IOException ex) {
            throw storageUnavailable();
        }
    }

    private void validateSnapshot(
        ParseJobEntity job,
        ProcessStepEntity persisted,
        StepSnapshot snapshot
    ) {
        if (snapshot == null
            || !"1".equals(snapshot.snapshotVer())
            || !job.getRequestNo().equals(snapshot.requestNo())
            || !job.getApiVer().equals(snapshot.schemaVer())
            || !job.getParserVer().equals(snapshot.parserVer())
            || !StringUtils.hasText(snapshot.templateVer())
            || !StringUtils.hasText(snapshot.ruleVer())
            || snapshot.step() == null
            || snapshot.step().stepNo() != persisted.getStepNo()
            || !samePersistedStep(snapshot.step(), persisted)
            || !validDocumentRef(snapshot.documentBefore())
            || !validDocumentRef(snapshot.documentAfter())) {
            throw invalidSnapshot();
        }
    }

    private boolean validDocumentRef(Integer attempt) {
        return attempt == null || attempt == 1 || attempt == 2;
    }

    private boolean samePersistedStep(
        AgentStep step,
        ProcessStepEntity persisted
    ) {
        return Objects.equals(persisted.getStepNo(), step.stepNo())
            && Objects.equals(persisted.getAttempt(), step.attempt())
            && Objects.equals(persisted.getStepCode(), step.stepCode())
            && Objects.equals(persisted.getOutcome(), step.outcome())
            && Objects.equals(persisted.getCallKind(), step.callKind())
            && Objects.equals(
                Boolean.TRUE.equals(persisted.getCanRestore()),
                step.canRestore()
            )
            && Objects.equals(persisted.getReason(), step.reason())
            && sameJson(persisted.getBeforeValue(), step.beforeValue())
            && sameJson(persisted.getAfterValue(), step.afterValue())
            && sameTime(persisted.getStartedAt(), step.startedAt())
            && sameTime(persisted.getEndedAt(), step.endedAt());
    }

    private boolean sameJson(String persisted, JsonNode bundled) {
        JsonNode expected = bundled == null || bundled.isNull()
            ? null
            : bundled;
        JsonNode actual;
        try {
            JsonNode parsed = persisted == null
                ? null
                : objectMapper.readTree(persisted);
            actual = parsed == null || parsed.isNull() ? null : parsed;
        } catch (JsonProcessingException ex) {
            throw invalidSnapshot();
        }
        return jsonEquals(expected, actual);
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

    private boolean sameTime(
        LocalDateTime persisted,
        java.time.Instant bundled
    ) {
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

    private void requirePrefix(String key, String prefix) {
        if (!StringUtils.hasText(key) || !key.startsWith(prefix)) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "RESULT_DATA_INVALID",
                "内部快照引用无效",
                false
            );
        }
    }

    private MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private ApiException invalidSnapshot() {
        return new ApiException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            "INVALID_SNAPSHOT",
            "快照损坏或与历史记录不符",
            false
        );
    }

    private ApiException storageUnavailable() {
        return new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "SNAPSHOT_UNAVAILABLE",
            "历史快照存储暂不可用",
            true
        );
    }

    private void deleteQuietly(Path path) {
        if (path == null) {
            return;
        }
        try {
            Files.deleteIfExists(path);
        } catch (IOException ignored) {
            // 临时回放文件清理失败不影响主流程
        }
    }

    public record SnapshotData(
        byte[] bytes,
        StepSnapshot snapshot
    ) {
    }
}
