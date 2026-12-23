package org.parsedock.governance.controller;

import jakarta.validation.Valid;
import org.parsedock.governance.dto.HandoffRequest;
import org.parsedock.governance.dto.HandoffResponse;
import org.parsedock.governance.dto.ManifestResponse;
import org.parsedock.governance.dto.PolicyCreatedResponse;
import org.parsedock.governance.dto.PolicyRequest;
import org.parsedock.governance.dto.RuntimeResponse;
import org.parsedock.governance.service.HandoffService;
import org.parsedock.governance.service.ManifestService;
import org.parsedock.governance.service.PolicyService;
import org.parsedock.governance.service.RuntimeService;
import org.parsedock.security.AppUserPrincipal;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequestMapping("/v1")
@Profile("!mock")
public class GovernanceController {

    private final ManifestService manifestService;
    private final HandoffService handoffService;
    private final RuntimeService runtimeService;
    private final PolicyService policyService;

    public GovernanceController(
        ManifestService manifestService,
        HandoffService handoffService,
        RuntimeService runtimeService,
        PolicyService policyService
    ) {
        this.manifestService = manifestService;
        this.handoffService = handoffService;
        this.runtimeService = runtimeService;
        this.policyService = policyService;
    }

    @GetMapping("/manifest")
    public ManifestResponse manifest() {
        return manifestService.manifest();
    }

    @PostMapping("/handoff/table")
    public HandoffResponse table(
        @Valid @RequestBody HandoffRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return handoffService.table(principal.userId(), request);
    }

    @PostMapping("/handoff/chart")
    public HandoffResponse chart(
        @Valid @RequestBody HandoffRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return handoffService.chart(principal.userId(), request);
    }

    @GetMapping("/runtime")
    public RuntimeResponse runtime() {
        return runtimeService.runtime();
    }

    @PostMapping("/policies")
    @ResponseStatus(HttpStatus.CREATED)
    public PolicyCreatedResponse policy(
        @Valid @RequestBody PolicyRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return policyService.create(principal, request);
    }
}
