package org.parsedock.evaluation.controller;

import jakarta.validation.Valid;
import org.parsedock.common.api.PageResponse;
import org.parsedock.evaluation.dto.EvalRunResponse;
import org.parsedock.evaluation.dto.EvaluationOptionsResponse;
import org.parsedock.evaluation.dto.EvaluationResponse;
import org.parsedock.evaluation.dto.PlanInputRequest;
import org.parsedock.evaluation.dto.PlanResponse;
import org.parsedock.evaluation.dto.StartEvaluationRequest;
import org.parsedock.evaluation.service.EvaluationPlanService;
import org.parsedock.evaluation.service.EvaluationRunService;
import org.parsedock.evaluation.service.EvaluationCatalogService;
import org.parsedock.security.AppUserPrincipal;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequestMapping("/v1/eval")
@Profile("!mock")
public class EvaluationController {

    private final EvaluationCatalogService catalogService;
    private final EvaluationPlanService planService;
    private final EvaluationRunService runService;

    public EvaluationController(
        EvaluationCatalogService catalogService,
        EvaluationPlanService planService,
        EvaluationRunService runService
    ) {
        this.catalogService = catalogService;
        this.planService = planService;
        this.runService = runService;
    }

    @GetMapping("/options")
    public EvaluationOptionsResponse options() {
        return catalogService.options();
    }

    @PostMapping("/plans")
    @ResponseStatus(HttpStatus.CREATED)
    public PlanResponse savePlan(
        @Valid @RequestBody PlanInputRequest request
    ) {
        return planService.create(request);
    }

    @GetMapping("/plans")
    public PageResponse<PlanResponse> plans(
        @RequestParam(defaultValue = "1") int page,
        @RequestParam(defaultValue = "20") int size
    ) {
        return planService.list(page, size);
    }

    @PostMapping("/plans/{id}/runs")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public EvalRunResponse startEvaluation(
        @PathVariable("id") String planId,
        @Valid @RequestBody StartEvaluationRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return runService.start(principal, planId, request);
    }

    @GetMapping("/plans/{id}/runs")
    public PageResponse<EvalRunResponse> planRuns(
        @PathVariable("id") String planId,
        @RequestParam(defaultValue = "1") int page,
        @RequestParam(defaultValue = "20") int size
    ) {
        return runService.listRuns(planId, page, size);
    }

    @GetMapping("/runs/{id}")
    public EvaluationResponse evaluation(
        @PathVariable("id") String runId
    ) {
        return runService.detail(runId);
    }
}
