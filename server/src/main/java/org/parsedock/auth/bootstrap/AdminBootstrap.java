package org.parsedock.auth.bootstrap;

import org.parsedock.auth.service.AdminUserService;
import org.parsedock.config.AdminBootstrapProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

@Component
@Profile("!mock")
public class AdminBootstrap implements ApplicationRunner {

    private static final Logger log =
        LoggerFactory.getLogger(AdminBootstrap.class);

    private final AdminBootstrapProperties properties;
    private final AdminUserService adminUserService;

    public AdminBootstrap(
        AdminBootstrapProperties properties,
        AdminUserService adminUserService
    ) {
        this.properties = properties;
        this.adminUserService = adminUserService;
    }

    @Override
    public void run(ApplicationArguments args) {
        if (!properties.enabled()) {
            return;
        }

        if (!StringUtils.hasText(properties.username())
            || !StringUtils.hasText(properties.password())) {
            throw new IllegalStateException(
                "BOOTSTRAP_ADMIN_USERNAME and BOOTSTRAP_ADMIN_PASSWORD are required"
            );
        }

        boolean created =
            adminUserService.bootstrapAdminIfNeeded(
                properties.username(),
                properties.password()
            );

        if (created) {
            log.info(
                "Bootstrap administrator '{}' created",
                properties.username().trim()
            );
        } else {
            log.info("Bootstrap administrator already exists; skipped");
        }
    }
}
