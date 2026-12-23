package org.parsedock.publish;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Profile;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@Profile("!mock")
@ConditionalOnProperty(
    prefix = "parsedock.publish",
    name = "enabled",
    havingValue = "true",
    matchIfMissing = true
)
public class PublishScheduler {

    private static final Logger logger =
        LoggerFactory.getLogger(PublishScheduler.class);

    private final CandidatePublishService publishService;

    public PublishScheduler(
        CandidatePublishService publishService
    ) {
        this.publishService = publishService;
    }

    @Scheduled(
        fixedDelayString = "${parsedock.publish.fixed-delay-ms:2000}"
    )
    public void tick() {
        try {
            publishService.tick();
        } catch (RuntimeException ex) {
            logger.error(
                "Publish scheduler tick failed type={}",
                ex.getClass().getSimpleName()
            );
        }
    }
}
