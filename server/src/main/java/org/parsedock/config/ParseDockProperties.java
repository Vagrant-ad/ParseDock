package org.parsedock.config;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

import java.time.Duration;

@Validated
@ConfigurationProperties(prefix = "parsedock")
public record ParseDockProperties(
    @Valid @NotNull Storage storage,
    @Valid @NotNull Agent agent,
    @Valid @NotNull Policy policy
) {

    public record Storage(
        @NotBlank String root
    ) {
    }

    public record Agent(
        @NotBlank String baseUrl,
        String token,
        @NotNull Duration connectTimeout,
        @NotNull Duration responseTimeout,
        @NotNull Duration replayTimeout
    ) {
    }

    public record Policy(
        @Pattern(regexp = "OFF|LOCAL|EXTERNAL") String modelMode,
        String modelVer,
        boolean allowExternal
    ) {
    }
}
