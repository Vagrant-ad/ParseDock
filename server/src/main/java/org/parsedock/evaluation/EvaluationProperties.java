package org.parsedock.evaluation;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

import java.util.List;

@Validated
@ConfigurationProperties(prefix = "parsedock.evaluation")
public record EvaluationProperties(
    boolean enabled,
    @NotBlank String root,
    @NotBlank String python,
    @NotEmpty List<@NotBlank String> metricVersions,
    @NotEmpty List<@NotBlank String> scriptVersions,
    @NotEmpty List<@NotBlank String> parserVersions,
    @Min(100) long fixedDelayMs,
    @Min(100) long pollDelayMs,
    @Min(1000) long leaseDurationMs,
    @Min(1) long jobTimeoutMs,
    @Min(1000) long scriptTimeoutMs,
    @Min(1) @Max(8) int maxRunsPerTick
) {
}
