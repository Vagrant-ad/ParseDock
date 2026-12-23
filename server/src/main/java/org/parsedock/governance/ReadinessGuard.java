package org.parsedock.governance;

import org.parsedock.common.error.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

@Component
public class ReadinessGuard {

    private final HealthService healthService;

    public ReadinessGuard(HealthService healthService) {
        this.healthService = healthService;
    }

    public void requireReady() {
        if (!healthService.isReady()) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "服务尚未就绪，请稍后重试",
                true
            );
        }
    }
}
