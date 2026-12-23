package org.parsedock.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

@ConfigurationProperties(prefix = "parsedock.bootstrap")
public record AdminBootstrapProperties(
    boolean enabled,
    String username,
    String password
) {
}
