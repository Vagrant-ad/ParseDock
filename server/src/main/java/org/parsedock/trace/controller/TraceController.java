package org.parsedock.trace.controller;

import jakarta.validation.Valid;
import org.parsedock.common.api.PageResponse;
import org.parsedock.integration.ReplayDiff;
import org.parsedock.result.dto.StepResponse;
import org.parsedock.result.service.ResultQueryService;
import org.parsedock.security.AppUserPrincipal;
import org.parsedock.task.dto.RunResponse;
import org.parsedock.trace.dto.ReplayRequest;
import org.parsedock.trace.dto.RestoreRequest;
import org.parsedock.trace.service.ReplayService;
import org.parsedock.trace.service.RestoreService;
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
@RequestMapping("/v1/runs")
@Profile("!mock")
public class TraceController {

    private final ResultQueryService queryService;
    private final ReplayService replayService;
    private final RestoreService restoreService;

    public TraceController(
        ResultQueryService queryService,
        ReplayService replayService,
        RestoreService restoreService
    ) {
        this.queryService = queryService;
        this.replayService = replayService;
        this.restoreService = restoreService;
    }

    @GetMapping("/{r}/steps")
    public PageResponse<StepResponse> steps(
        @PathVariable("r") String requestNo,
        @RequestParam(name = "page", defaultValue = "1") int page,
        @RequestParam(name = "size", defaultValue = "20") int size,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return queryService.steps(
            principal.userId(),
            requestNo,
            page,
            size
        );
    }

    @PostMapping("/{r}/replay")
    public ReplayDiff replay(
        @PathVariable("r") String requestNo,
        @Valid @RequestBody ReplayRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return replayService.replay(
            principal.userId(),
            requestNo,
            request.getStepNo()
        );
    }

    @PostMapping("/{r}/restore")
    @ResponseStatus(HttpStatus.CREATED)
    public RunResponse restore(
        @PathVariable("r") String requestNo,
        @Valid @RequestBody RestoreRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return restoreService.restore(
            principal.userId(),
            requestNo,
            request
        );
    }
}
