package org.parsedock.evaluation.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import org.parsedock.common.error.ApiException;
import org.parsedock.evaluation.EvaluationProperties;
import org.parsedock.evaluation.model.EvaluationScriptOutput;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.TimeUnit;

@Service
@Profile("!mock")
public class EvaluationScriptRunner {

    private static final int MAX_OUTPUT_FILE_BYTES = 16 * 1024 * 1024;
    private static final int MAX_PROCESS_OUTPUT_BYTES = 64 * 1024;
    private static final Set<String> ROOT_FIELDS = Set.of(
        "run_id",
        "plan_id",
        "parser_ver",
        "baseline_id",
        "status",
        "failure_reason",
        "metrics",
        "cases"
    );
    private static final Set<String> METRIC_FIELDS = Set.of(
        "metric_code",
        "metric_value",
        "unit_code",
        "sample_count",
        "evidence",
        "delta"
    );
    private static final Set<String> CASE_FIELDS = Set.of(
        "case_code",
        "request_no",
        "rev_no",
        "verdict",
        "detail"
    );
    private static final Set<String> UNITS =
        Set.of("RATIO", "SECOND");
    private static final Set<String> VERDICTS =
        Set.of("PENDING", "PASS", "FAIL", "ERROR");
    private static final Set<String> SAFE_ENVIRONMENT_KEYS = Set.of(
        "PATH",
        "PATHEXT",
        "SYSTEMROOT",
        "WINDIR",
        "SYSTEMDRIVE",
        "COMSPEC",
        "TEMP",
        "TMP",
        "HOME",
        "USERPROFILE",
        "APPDATA",
        "LOCALAPPDATA",
        "LANG",
        "LC_ALL",
        "PYTHONIOENCODING"
    );

    private final EvaluationProperties properties;
    private final ObjectMapper objectMapper;

    public EvaluationScriptRunner(
        EvaluationProperties properties,
        ObjectMapper objectMapper
    ) {
        this.properties = properties;
        this.objectMapper = objectMapper;
    }

    public EvaluationScriptOutput run(
        Path scriptPath,
        Path manifestPath,
        Path annotationsDir,
        Path resultsDir,
        Path baselineFile,
        Path outputFile,
        Path workingDirectory,
        String parserVer,
        long runId,
        long planId,
        String baselineId
    ) {
        List<String> command = new ArrayList<>();
        command.add(properties.python());
        command.add(scriptPath.toString());
        command.add("--cases");
        command.add(manifestPath.toString());
        command.add("--annotations");
        command.add(annotationsDir.toString());
        command.add("--results");
        command.add(resultsDir.toString());
        command.add("--out");
        command.add(outputFile.toString());
        command.add("--parser-ver");
        command.add(parserVer);
        command.add("--run-id");
        command.add(String.valueOf(runId));
        command.add("--plan-id");
        command.add(String.valueOf(planId));
        if (baselineFile != null) {
            command.add("--baseline");
            command.add(baselineFile.toString());
        }

        Process process;
        try {
            ProcessBuilder builder = new ProcessBuilder(command)
                .directory(workingDirectory.toFile())
                .redirectErrorStream(true);
            builder.environment().keySet().removeIf(
                key -> !SAFE_ENVIRONMENT_KEYS.contains(
                    key.toUpperCase(Locale.ROOT)
                )
            );
            builder.environment().put(
                "PYTHONIOENCODING",
                "utf-8"
            );
            process = builder.start();
        } catch (IOException ex) {
            throw scriptError("无法启动评测脚本");
        }

        LimitedOutput captured = new LimitedOutput();
        Thread reader = new Thread(
            () -> drain(process.getInputStream(), captured),
            "parsedock-eval-output"
        );
        reader.setDaemon(true);
        reader.start();

        boolean finished;
        try {
            finished = process.waitFor(
                properties.scriptTimeoutMs(),
                TimeUnit.MILLISECONDS
            );
            if (!finished) {
                process.destroyForcibly();
                process.waitFor(5, TimeUnit.SECONDS);
            }
            reader.join(1000);
        } catch (InterruptedException ex) {
            process.destroyForcibly();
            Thread.currentThread().interrupt();
            throw scriptError("评测脚本执行被中断");
        }

        String processOutput = captured.text();
        if (!finished) {
            throw scriptError("评测脚本执行超时");
        }
        if (process.exitValue() != 0) {
            String suffix = processOutput.isBlank()
                ? ""
                : "：" + abbreviate(processOutput);
            throw scriptError("评测脚本执行失败" + suffix);
        }
        if (!Files.isRegularFile(outputFile)
            || !Files.isReadable(outputFile)) {
            throw scriptError("评测脚本未生成结果文件");
        }

        byte[] bytes;
        try {
            if (Files.size(outputFile) <= 0
                || Files.size(outputFile) > MAX_OUTPUT_FILE_BYTES) {
                throw scriptError("评测脚本结果文件大小无效");
            }
            bytes = Files.readAllBytes(outputFile);
        } catch (IOException ex) {
            throw scriptError("评测脚本结果文件不可读取");
        }

        JsonNode tree;
        try {
            tree = objectMapper.readTree(bytes);
            validateShape(tree);
        } catch (IOException | RuntimeException ex) {
            if (ex instanceof ApiException apiException) {
                throw apiException;
            }
            throw scriptError("评测脚本输出不是合法 JSON");
        }

        EvaluationScriptOutput output;
        try {
            ObjectReader strictReader = objectMapper
                .readerFor(EvaluationScriptOutput.class)
                .with(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES);
            output = strictReader.readValue(bytes);
        } catch (IOException ex) {
            throw scriptError("评测脚本输出不符合 Evaluation 契约");
        }

        validateValues(
            output,
            runId,
            planId,
            parserVer,
            baselineId
        );
        return output;
    }

    private void validateShape(JsonNode root) {
        if (root == null || !root.isObject()) {
            throw scriptError("评测脚本输出必须是 JSON 对象");
        }
        exactFields(root, ROOT_FIELDS, "Evaluation");
        requireText(root, "run_id");
        requireText(root, "plan_id");
        requireText(root, "parser_ver");
        requireText(root, "status");
        JsonNode baseline = root.get("baseline_id");
        if (!(baseline == null || baseline.isNull() || baseline.isTextual())) {
            throw scriptError("Evaluation.baseline_id 类型无效");
        }
        JsonNode failure = root.get("failure_reason");
        if (!(failure == null || failure.isNull() || failure.isTextual())) {
            throw scriptError("Evaluation.failure_reason 类型无效");
        }
        JsonNode metrics = root.get("metrics");
        if (metrics == null || !metrics.isArray()) {
            throw scriptError("Evaluation.metrics 必须是数组");
        }
        for (JsonNode metric : metrics) {
            validateMetricShape(metric);
        }
        JsonNode cases = root.get("cases");
        if (cases == null || !cases.isArray()) {
            throw scriptError("Evaluation.cases 必须是数组");
        }
        for (JsonNode item : cases) {
            validateCaseShape(item);
        }
    }

    private void validateMetricShape(JsonNode metric) {
        if (metric == null || !metric.isObject()) {
            throw scriptError("Evaluation.metrics 项必须是对象");
        }
        exactFields(metric, METRIC_FIELDS, "Metric");
        requireText(metric, "metric_code");
        requireText(metric, "unit_code");
        JsonNode value = metric.get("metric_value");
        JsonNode delta = metric.get("delta");
        if (!(value == null || value.isNull() || value.isNumber())
            || !(delta == null || delta.isNull() || delta.isNumber())) {
            throw scriptError("指标值和差值必须是数字或 null");
        }
        JsonNode sampleCount = metric.get("sample_count");
        if (sampleCount == null
            || !sampleCount.isIntegralNumber()
            || sampleCount.asInt() < 0) {
            throw scriptError("sample_count 必须是非负整数");
        }
        JsonNode evidence = metric.get("evidence");
        if (evidence == null || !evidence.isObject()) {
            throw scriptError("指标 evidence 必须是对象");
        }
    }

    private void validateCaseShape(JsonNode item) {
        if (item == null || !item.isObject()) {
            throw scriptError("Evaluation.cases 项必须是对象");
        }
        exactFields(item, CASE_FIELDS, "Case");
        requireText(item, "case_code");
        JsonNode requestNo = item.get("request_no");
        if (requestNo == null || !requestNo.isTextual()) {
            throw scriptError("Case.request_no 必须是字符串");
        }
        JsonNode revNo = item.get("rev_no");
        if (!(revNo == null
            || revNo.isNull()
            || (revNo.isIntegralNumber()
                && revNo.asInt() >= 1))) {
            throw scriptError("Case.rev_no 必须是正整数或 null");
        }
        requireText(item, "verdict");
        JsonNode detail = item.get("detail");
        if (!(detail == null || detail.isNull() || detail.isObject())) {
            throw scriptError("Case.detail 必须是对象或 null");
        }
    }

    private void validateValues(
        EvaluationScriptOutput output,
        long expectedRunId,
        long expectedPlanId,
        String expectedParserVer,
        String expectedBaselineId
    ) {
        if (output == null
            || !String.valueOf(expectedRunId).equals(output.runId())
            || !String.valueOf(expectedPlanId).equals(output.planId())
            || !expectedParserVer.equals(output.parserVer())
            || !java.util.Objects.equals(
                expectedBaselineId,
                output.baselineId()
            )
            || !"DONE".equals(output.status())
            || output.failureReason() != null
            || output.metrics() == null
            || output.cases() == null) {
            throw scriptError("评测脚本输出与运行条件不一致");
        }

        Set<String> metricCodes = new HashSet<>();
        for (EvaluationScriptOutput.Metric metric : output.metrics()) {
            if (metric == null
                || metric.metricCode() == null
                || metric.metricCode().isBlank()
                || metric.metricCode().length() > 64
                || !metricCodes.add(metric.metricCode())
                || metric.unitCode() == null
                || !UNITS.contains(metric.unitCode())
                || metric.sampleCount() == null
                || metric.sampleCount() < 0
                || (metric.metricValue() != null
                    && metric.metricValue().signum() < 0)
                || metric.evidence() == null
                || !metric.evidence().isObject()) {
                throw scriptError("评测指标字段无效");
            }
        }

        Set<String> caseCodes = new HashSet<>();
        for (EvaluationScriptOutput.Case item : output.cases()) {
            if (item == null
                || item.caseCode() == null
                || item.caseCode().isBlank()
                || item.caseCode().length() > 96
                || !caseCodes.add(item.caseCode())
                || item.requestNo() == null
                || item.requestNo().length() > 64
                || item.verdict() == null
                || !VERDICTS.contains(item.verdict())
                || (item.revNo() != null && item.revNo() < 1)
                || (item.detail() != null && !item.detail().isObject())) {
                throw scriptError("评测样例字段无效");
            }
        }
    }

    private void exactFields(
        JsonNode node,
        Set<String> expected,
        String name
    ) {
        if (!node.isObject()) {
            throw scriptError(name + " 必须是对象");
        }
        Set<String> actual = new HashSet<>();
        node.fieldNames().forEachRemaining(actual::add);
        if (!actual.equals(expected)) {
            throw scriptError(name + " 字段集合不符合契约");
        }
    }

    private void requireText(JsonNode node, String field) {
        JsonNode value = node.get(field);
        if (value == null || !value.isTextual()) {
            throw scriptError(field + " 必须是字符串");
        }
    }

    private void drain(InputStream input, LimitedOutput target) {
        byte[] buffer = new byte[8192];
        try (InputStream source = input) {
            int read;
            while ((read = source.read(buffer)) != -1) {
                target.append(buffer, read);
            }
        } catch (IOException ignored) {
            // 进程退出或超时后关闭管道属于正常情况
        }
    }

    private String abbreviate(String raw) {
        String clean = raw
            .replace('\r', ' ')
            .replace('\n', ' ')
            .replaceAll("\\s+", " ")
            .trim();
        return clean.length() <= 400
            ? clean
            : clean.substring(0, 400) + "…";
    }

    private ApiException scriptError(String message) {
        return new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "EVALUATION_SCRIPT_FAILED",
            message,
            true
        );
    }

    private static final class LimitedOutput {
        private final ByteArrayOutputStream bytes =
            new ByteArrayOutputStream();

        synchronized void append(byte[] buffer, int length) {
            int remaining =
                MAX_PROCESS_OUTPUT_BYTES - bytes.size();
            if (remaining > 0) {
                bytes.write(buffer, 0, Math.min(remaining, length));
            }
        }

        synchronized String text() {
            return bytes.toString(StandardCharsets.UTF_8);
        }
    }
}
