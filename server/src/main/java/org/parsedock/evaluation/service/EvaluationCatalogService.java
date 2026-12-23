package org.parsedock.evaluation.service;

import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.evaluation.EvaluationProperties;
import org.parsedock.evaluation.dto.EvaluationOptionsResponse;
import org.parsedock.evaluation.dto.PlanInputRequest;
import org.parsedock.evaluation.entity.EvalPlanEntity;
import org.parsedock.evaluation.model.EvaluationManifest;
import org.parsedock.file.storage.ObjectStorage;
import org.parsedock.task.entity.RunPolicyEntity;
import org.parsedock.task.mapper.RunPolicyMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
@Profile("!mock")
public class EvaluationCatalogService {

    private static final String MANIFEST_FILE = "cases/cases.json";
    private static final String SCRIPT_FILE = "scripts/evaluate.py";
    private static final String METRICS_FILE = "metrics.md";
    private static final String ANNOTATIONS_DIR = "annotations";
    private static final int MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
    private static final Set<String> ROUTES =
        Set.of("AUTO", "TEXT", "OCR", "MIXED", "NATIVE");

    private final EvaluationProperties properties;
    private final ObjectMapper objectMapper;
    private final ObjectStorage objectStorage;
    private final RunPolicyMapper runPolicyMapper;

    public EvaluationCatalogService(
        EvaluationProperties properties,
        ObjectMapper objectMapper,
        ObjectStorage objectStorage,
        RunPolicyMapper runPolicyMapper
    ) {
        this.properties = properties;
        this.objectMapper = objectMapper;
        this.objectStorage = objectStorage;
        this.runPolicyMapper = runPolicyMapper;
    }

    public EvaluationOptionsResponse options() {
        List<String> datasets = discoverDatasetVersions();
        List<String> policies;
        try {
            policies = runPolicyMapper.selectList(
                    Wrappers.<RunPolicyEntity>lambdaQuery()
                        .orderByDesc(RunPolicyEntity::getPolicyId)
                )
                .stream()
                .map(policy -> String.valueOf(policy.getPolicyId()))
                .toList();
        } catch (DataAccessException ex) {
            throw evaluationError(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "评测策略目录暂不可用"
            );
        }
        return new EvaluationOptionsResponse(
            datasets,
            distinct(properties.metricVersions()),
            distinct(properties.scriptVersions()),
            policies,
            distinct(properties.parserVersions())
        );
    }

    public LockedEvaluation lock(
        PlanInputRequest request,
        RunPolicyEntity policy
    ) {
        String datasetVer = request.getDatasetVer().trim();
        String metricVer = request.getMetricVer().trim();
        String scriptVer = request.getScriptVer().trim();
        requireConfiguredVersion(
            metricVer,
            properties.metricVersions(),
            "metric_ver"
        );
        requireConfiguredVersion(
            scriptVer,
            properties.scriptVersions(),
            "script_ver"
        );

        Path root = evaluationRoot();
        requireDirectory(root);
        Path manifestPath = root.resolve(MANIFEST_FILE).normalize();
        byte[] manifestBytes = readFile(
            manifestPath,
            MAX_MANIFEST_BYTES,
            "评测样本清单不存在或不可读取"
        );
        EvaluationManifest manifest = parseManifest(manifestBytes);
        validateManifest(manifest);
        if (!datasetVer.equals(manifest.datasetVer())) {
            throw evaluationError(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "DATASET_NOT_AVAILABLE",
                "所选样本集版本不可用"
            );
        }

        VerifiedArtifacts artifacts = verifyArtifacts(root, manifest);
        String manifestSha = sha256(manifestBytes);
        String manifestKey = "evaluation/manifests/" + manifestSha + ".json";
        try {
            objectStorage.store(
                manifestKey,
                new ByteArrayInputStream(manifestBytes)
            );
        } catch (IOException | RuntimeException ex) {
            throw evaluationError(
                HttpStatus.SERVICE_UNAVAILABLE,
                "STORAGE_UNAVAILABLE",
                "评测清单快照保存失败"
            );
        }

        Map<String, Object> environment = new LinkedHashMap<>();
        environment.put("dataset_version", datasetVer);
        environment.put("metric_version", metricVer);
        environment.put("script_version", scriptVer);
        environment.put("policy_id", String.valueOf(policy.getPolicyId()));
        environment.put("model_mode", policy.getModelMode());
        environment.put("model_ver", policy.getModelVer());
        environment.put("parser_versions", distinct(properties.parserVersions()));
        environment.put("manifest_sha256", manifestSha);
        environment.put("annotations_sha256", artifacts.annotationsSha());
        environment.put("metrics_sha256", artifacts.metricsSha());
        environment.put("script_sha256", artifacts.scriptSha());
        environment.put("java_version", System.getProperty("java.version"));

        return new LockedEvaluation(
            manifest,
            manifestBytes,
            manifestKey,
            environment,
            root,
            artifacts.scriptPath(),
            artifacts.annotationsDir(),
            artifacts.metricsPath()
        );
    }

    public LockedEvaluation verifyPlan(EvalPlanEntity plan) {
        JsonNode environment = parseEnvironment(plan.getEnvironment());
        if (!plan.getDatasetVer().equals(
                requiredText(environment, "dataset_version"))
            || !plan.getMetricVer().equals(
                requiredText(environment, "metric_version"))
            || !plan.getScriptVer().equals(
                requiredText(environment, "script_version"))
            || !String.valueOf(plan.getPolicyId()).equals(
                requiredText(environment, "policy_id"))) {
            throw artifactError("评测方案与锁定环境不一致");
        }
        RunPolicyEntity policy =
            runPolicyMapper.selectById(plan.getPolicyId());
        JsonNode modelVerNode = environment.get("model_ver");
        String lockedModelVer;
        if (modelVerNode == null || modelVerNode.isNull()) {
            lockedModelVer = null;
        } else if (modelVerNode.isTextual()) {
            lockedModelVer = modelVerNode.asText();
        } else {
            throw artifactError("评测环境模型版本无效");
        }
        if (policy == null
            || !requiredText(environment, "model_mode").equals(
                policy.getModelMode())
            || !java.util.Objects.equals(
                lockedModelVer,
                policy.getModelVer())) {
            throw artifactError("评测方案锁定的策略环境不一致");
        }
        String expectedManifestSha = requiredText(
            environment,
            "manifest_sha256"
        );
        String expectedAnnotationsSha = requiredText(
            environment,
            "annotations_sha256"
        );
        String expectedMetricsSha = requiredText(
            environment,
            "metrics_sha256"
        );
        String expectedScriptSha = requiredText(
            environment,
            "script_sha256"
        );

        byte[] manifestBytes = readStoredManifest(plan.getManifestKey());
        if (!expectedManifestSha.equals(sha256(manifestBytes))) {
            throw artifactError("评测清单快照摘要不一致");
        }
        EvaluationManifest manifest = parseManifest(manifestBytes);
        validateManifest(manifest);
        if (!plan.getDatasetVer().equals(manifest.datasetVer())) {
            throw artifactError("评测方案与样本清单版本不一致");
        }

        Path root = evaluationRoot();
        requireDirectory(root);
        VerifiedArtifacts artifacts = verifyArtifacts(root, manifest);
        if (!expectedAnnotationsSha.equals(artifacts.annotationsSha())
            || !expectedMetricsSha.equals(artifacts.metricsSha())
            || !expectedScriptSha.equals(artifacts.scriptSha())) {
            throw artifactError("评测资料在方案创建后发生变化");
        }

        Map<String, Object> environmentMap = objectMapper.convertValue(
            environment,
            objectMapper.getTypeFactory().constructMapType(
                LinkedHashMap.class,
                String.class,
                Object.class
            )
        );
        return new LockedEvaluation(
            manifest,
            manifestBytes,
            plan.getManifestKey(),
            environmentMap,
            root,
            artifacts.scriptPath(),
            artifacts.annotationsDir(),
            artifacts.metricsPath()
        );
    }

    public JsonNode parseEnvironment(String raw) {
        if (!StringUtils.hasText(raw)) {
            throw artifactError("评测环境记录为空");
        }
        try {
            JsonNode node = objectMapper.readTree(raw);
            if (node == null || !node.isObject()) {
                throw artifactError("评测环境记录格式无效");
            }
            return node;
        } catch (JsonProcessingException ex) {
            throw artifactError("评测环境记录格式无效");
        }
    }

    private List<String> discoverDatasetVersions() {
        Path root = evaluationRoot();
        Path manifestPath = root.resolve(MANIFEST_FILE).normalize();
        if (!Files.isRegularFile(manifestPath)) {
            return List.of();
        }
        try {
            EvaluationManifest manifest = parseManifest(
                readFile(
                    manifestPath,
                    MAX_MANIFEST_BYTES,
                    "评测样本清单不可读取"
                )
            );
            if (!"ready".equals(manifest.status())
                || manifest.datasetVer() == null
                || manifest.datasetVer().isBlank()) {
                return List.of();
            }
            validateManifest(manifest);
            verifyArtifacts(root, manifest);
            return List.of(manifest.datasetVer());
        } catch (ApiException ex) {
            throw evaluationError(
                HttpStatus.SERVICE_UNAVAILABLE,
                "EVALUATION_CATALOG_INVALID",
                ex.getMessage()
            );
        }
    }

    private EvaluationManifest parseManifest(byte[] bytes) {
        try {
            EvaluationManifest manifest = objectMapper.readValue(
                bytes,
                EvaluationManifest.class
            );
            if (manifest == null) {
                throw artifactError("评测样本清单为空");
            }
            return manifest;
        } catch (IOException | RuntimeException ex) {
            if (ex instanceof ApiException apiException) {
                throw apiException;
            }
            throw artifactError("评测样本清单格式无效");
        }
    }

    private void validateManifest(EvaluationManifest manifest) {
        if (!StringUtils.hasText(manifest.datasetVer())
            || manifest.datasetVer().length() > 96
            || !"ready".equals(manifest.status())
            || manifest.cases() == null
            || manifest.cases().isEmpty()
            || manifest.cases().size() > 1000) {
            throw artifactError("评测样本清单缺少有效版本、状态或样例");
        }

        Set<String> seen = new HashSet<>();
        for (EvaluationManifest.Case item : manifest.cases()) {
            if (item == null
                || item.caseCode() == null
                || !item.caseCode().matches("[A-Za-z0-9_-]{1,96}")
                || !seen.add(item.caseCode())
                || !"ready".equals(item.status())
                || !StringUtils.hasText(item.format())
                || !ROUTES.contains(item.route())
                || item.sha256() == null
                || !item.sha256().matches("[0-9a-f]{64}")
                || !isSafeRelative(item.source())) {
                throw artifactError("评测样本清单包含非法或重复样例");
            }
            if (item.pages() != null && item.pages() <= 0) {
                throw artifactError("评测样例页数无效");
            }
        }
    }

    private VerifiedArtifacts verifyArtifacts(
        Path root,
        EvaluationManifest manifest
    ) {
        Path realRoot;
        try {
            realRoot = root.toRealPath();
        } catch (IOException ex) {
            throw artifactError("评测根目录不可访问");
        }

        Path scriptPath = requireInside(
            realRoot,
            realRoot.resolve(SCRIPT_FILE),
            "评测脚本不存在"
        );
        Path metricsPath = requireInside(
            realRoot,
            realRoot.resolve(METRICS_FILE),
            "指标规范不存在"
        );
        Path annotationsDir = requireDirectoryInside(
            realRoot,
            realRoot.resolve(ANNOTATIONS_DIR),
            "评测标注目录不存在"
        );

        MessageDigest annotationsDigest = newSha256();
        for (EvaluationManifest.Case item : manifest.cases()) {
            Path sourcePath = requireInside(
                realRoot,
                resolveManifestSource(realRoot, item.source()),
                "评测样例外置文件不存在"
            );
            if (!matchesDeclaredSha(sourcePath, item.sha256())) {
                throw artifactError("评测样例摘要与清单不一致");
            }

            Path annotation = requireInside(
                annotationsDir,
                annotationsDir.resolve(item.caseCode() + ".json"),
                "评测样例缺少标注文件"
            );
            annotationsDigest.update(
                item.caseCode().getBytes(StandardCharsets.UTF_8)
            );
            annotationsDigest.update((byte) 0);
            annotationsDigest.update(sha256Bytes(annotation));
        }

        return new VerifiedArtifacts(
            scriptPath,
            annotationsDir,
            metricsPath,
            HexFormat.of().formatHex(annotationsDigest.digest()),
            sha256(metricsPath),
            sha256(scriptPath)
        );
    }

    public Path verifyCaseSource(
        LockedEvaluation locked,
        EvaluationManifest.Case item
    ) {
        try {
            Path realRoot = locked.root().toRealPath();
            Path source = requireInside(
                realRoot,
                resolveManifestSource(realRoot, item.source()),
                "评测样例外置文件不存在"
            );
            if (!matchesDeclaredSha(source, item.sha256())) {
                throw artifactError("评测样例摘要与清单不一致");
            }
            return source;
        } catch (IOException ex) {
            throw artifactError("评测样例外置文件不存在");
        }
    }

    private Path requireInside(
        Path realRoot,
        Path candidate,
        String message
    ) {
        try {
            Path real = candidate.normalize().toRealPath();
            if (!real.startsWith(realRoot)
                || !Files.isRegularFile(real)
                || !Files.isReadable(real)) {
                throw artifactError(message);
            }
            return real;
        } catch (IOException ex) {
            throw artifactError(message);
        }
    }

    private Path requireDirectoryInside(
        Path realRoot,
        Path candidate,
        String message
    ) {
        try {
            Path real = candidate.normalize().toRealPath();
            if (!real.startsWith(realRoot)
                || !Files.isDirectory(real)
                || !Files.isReadable(real)) {
                throw artifactError(message);
            }
            return real;
        } catch (IOException ex) {
            throw artifactError(message);
        }
    }

    private void requireDirectory(Path root) {
        if (!Files.isDirectory(root) || !Files.isReadable(root)) {
            throw evaluationError(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "EVALUATION_ARTIFACTS_UNAVAILABLE",
                "评测资料目录不可用"
            );
        }
    }

    private boolean isSafeRelative(String raw) {
        if (!StringUtils.hasText(raw)
            || raw.contains("\\")
            || raw.startsWith("/")) {
            return false;
        }
        Path path;
        try {
            path = Path.of(raw);
        } catch (RuntimeException ex) {
            return false;
        }
        if (path.isAbsolute()) {
            return false;
        }
        for (Path part : path) {
            if ("..".equals(part.toString())) {
                return false;
            }
        }
        return true;
    }

    private Path resolveManifestSource(Path realRoot, String raw) {
        Path relative = Path.of(raw).normalize();
        String rootName = realRoot.getFileName() == null
            ? ""
            : realRoot.getFileName().toString();
        if (relative.getNameCount() > 1) {
            String first = relative.getName(0).toString();
            if (first.equals(rootName) || "evaluation".equals(first)) {
                relative = relative.subpath(
                    1,
                    relative.getNameCount()
                );
            }
        }
        return realRoot.resolve(relative).normalize();
    }

    private Path evaluationRoot() {
        Path configuredValue = Path.of(properties.root());
        Path configured = configuredValue
            .toAbsolutePath()
            .normalize();
        if (Files.isDirectory(configured)
            || configuredValue.isAbsolute()) {
            return configured;
        }
        String normalizedRaw = configuredValue
            .normalize()
            .toString()
            .replace('\\', '/');
        if (!"evaluation".equals(normalizedRaw)
            && !"./evaluation".equals(normalizedRaw)) {
            return configured;
        }
        Path workingDirectory = Path.of("")
            .toAbsolutePath()
            .normalize();
        Path parent = workingDirectory.getParent();
        if (parent != null) {
            Path parentEvaluation = parent.resolve("evaluation").normalize();
            if (Files.isDirectory(parentEvaluation)) {
                return parentEvaluation;
            }
        }
        return configured;
    }

    private byte[] readStoredManifest(String objectKey) {
        if (!StringUtils.hasText(objectKey)) {
            throw artifactError("评测清单快照不存在");
        }
        try (InputStream input = objectStorage.open(objectKey)) {
            byte[] bytes = input.readNBytes(MAX_MANIFEST_BYTES + 1);
            if (bytes.length == 0 || bytes.length > MAX_MANIFEST_BYTES) {
                throw artifactError("评测清单快照大小无效");
            }
            return bytes;
        } catch (IOException ex) {
            throw artifactError("评测清单快照不可读取");
        }
    }

    private byte[] readFile(
        Path path,
        int maxBytes,
        String message
    ) {
        try {
            if (!Files.isRegularFile(path)
                || !Files.isReadable(path)
                || Files.size(path) > maxBytes) {
                throw evaluationError(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "EVALUATION_ARTIFACTS_UNAVAILABLE",
                    message
                );
            }
            return Files.readAllBytes(path);
        } catch (IOException ex) {
            throw evaluationError(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "EVALUATION_ARTIFACTS_UNAVAILABLE",
                message
            );
        }
    }

    private void requireConfiguredVersion(
        String value,
        List<String> allowed,
        String field
    ) {
        if (!distinct(allowed).contains(value)) {
            throw evaluationError(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "EVALUATION_VERSION_UNAVAILABLE",
                field + " 不在允许列表中"
            );
        }
    }

    private String requiredText(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null
            || !value.isTextual()
            || !StringUtils.hasText(value.asText())) {
            throw artifactError("评测环境缺少 " + field);
        }
        return value.asText();
    }

    private List<String> distinct(List<String> values) {
        if (values == null) {
            return List.of();
        }
        LinkedHashSet<String> result = new LinkedHashSet<>();
        for (String value : values) {
            if (StringUtils.hasText(value)) {
                result.add(value.trim());
            }
        }
        return List.copyOf(new ArrayList<>(result));
    }

    private String sha256(byte[] bytes) {
        MessageDigest digest = newSha256();
        digest.update(bytes);
        return HexFormat.of().formatHex(digest.digest());
    }

    private String sha256(Path path) {
        return HexFormat.of().formatHex(sha256Bytes(path));
    }

    private boolean matchesDeclaredSha(
        Path path,
        String declared
    ) {
        if (declared.equals(sha256(path))) {
            return true;
        }
        if (!isProbablyText(path)) {
            return false;
        }
        MessageDigest digest = newSha256();
        boolean pendingCr = false;
        try (InputStream input = Files.newInputStream(path)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                for (int index = 0; index < read; index++) {
                    byte value = buffer[index];
                    if (pendingCr) {
                        pendingCr = false;
                        if (value == '\n') {
                            digest.update((byte) '\n');
                            continue;
                        }
                        digest.update((byte) '\r');
                    }
                    if (value == '\r') {
                        pendingCr = true;
                    } else {
                        digest.update(value);
                    }
                }
            }
            if (pendingCr) {
                digest.update((byte) '\r');
            }
        } catch (IOException ex) {
            throw artifactError("评测资料不可读取");
        }
        return declared.equals(
            HexFormat.of().formatHex(digest.digest())
        );
    }

    private boolean isProbablyText(Path path) {
        try (InputStream input = Files.newInputStream(path)) {
            byte[] sample = input.readNBytes(64 * 1024);
            for (byte value : sample) {
                if (value == 0) {
                    return false;
                }
            }
            return true;
        } catch (IOException ex) {
            throw artifactError("评测资料不可读取");
        }
    }

    private byte[] sha256Bytes(Path path) {
        MessageDigest digest = newSha256();
        try (InputStream input = Files.newInputStream(path)) {
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                digest.update(buffer, 0, read);
            }
            return digest.digest();
        } catch (IOException ex) {
            throw artifactError("评测资料不可读取");
        }
    }

    private MessageDigest newSha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private ApiException artifactError(String message) {
        return evaluationError(
            HttpStatus.SERVICE_UNAVAILABLE,
            "EVALUATION_ARTIFACTS_INVALID",
            message
        );
    }

    private ApiException evaluationError(
        HttpStatus status,
        String code,
        String message
    ) {
        return new ApiException(status, code, message, false);
    }

    private record VerifiedArtifacts(
        Path scriptPath,
        Path annotationsDir,
        Path metricsPath,
        String annotationsSha,
        String metricsSha,
        String scriptSha
    ) {
    }

    public record LockedEvaluation(
        EvaluationManifest manifest,
        byte[] manifestBytes,
        String manifestKey,
        Map<String, Object> environment,
        Path root,
        Path scriptPath,
        Path annotationsDir,
        Path metricsPath
    ) {
    }
}
