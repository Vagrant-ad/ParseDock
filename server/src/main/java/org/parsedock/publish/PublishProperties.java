package org.parsedock.publish;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "parsedock.publish")
public record PublishProperties(
    boolean enabled,
    @Min(100) long fixedDelayMs,
    @Min(1000) long leaseDurationMs,
    @Min(1) @Max(100) int maxJobsPerTick,
    @Min(6) int maxZipEntries,
    @Min(1) long maxEntryBytes,
    @Min(1) long maxExpandedBytes,
    @Min(1) long maxJsonBytes,
    @Min(1) long maxTotalJsonBytes,
    @Min(1) int maxCompressionRatio
) {
}
