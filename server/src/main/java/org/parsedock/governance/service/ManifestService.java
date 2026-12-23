package org.parsedock.governance.service;

import org.parsedock.governance.dto.ManifestResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
@Profile("!mock")
public class ManifestService {

    private static final ManifestResponse MANIFEST =
        new ManifestResponse(
            "parser.document",
            "/v1/parse",
            "1.0",
            "/v1/health",
            List.of(
                "/v1/handoff/table",
                "/v1/handoff/chart"
            )
        );

    public ManifestResponse manifest() {
        return MANIFEST;
    }

    public boolean registered() {
        return true;
    }
}
