package org.parsedock.worker;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@Profile("!mock")
@ConditionalOnProperty(
    prefix = "parsedock.worker",
    name = "enabled",
    havingValue = "true",
    matchIfMissing = true
)
public class WorkerScheduler {

    private static final Logger logger =
        LoggerFactory.getLogger(WorkerScheduler.class);

    private final WorkerService workerService;

    public WorkerScheduler(WorkerService workerService) {
        this.workerService = workerService;
    }

    @Scheduled(
        fixedDelayString = "${parsedock.worker.fixed-delay-ms:2000}"
    )
    public void tick() {
        try {
            workerService.tick();
        } catch (RuntimeException ex) {
            logger.error(
                "Worker scheduler tick failed type={}",
                ex.getClass().getSimpleName()
            );
        }
    }
}
