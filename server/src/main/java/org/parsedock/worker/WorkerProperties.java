package org.parsedock.worker;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "parsedock.worker")
public record WorkerProperties(
    boolean enabled,
    @Min(100) long fixedDelayMs,
    @Min(1000) long leaseDurationMs,
    @Min(100) long pollDelayMs,
    @Min(1) @Max(100) int maxJobsPerTick,
    @Min(1) long maxBundleBytes,
    @NotBlank String templateVer
) {
}
