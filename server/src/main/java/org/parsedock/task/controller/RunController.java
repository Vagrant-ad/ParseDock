package org.parsedock.task.controller;

import org.parsedock.security.AppUserPrincipal;
import org.parsedock.task.dto.RunResponse;
import org.parsedock.task.service.TaskService;
import org.springframework.context.annotation.Profile;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1/runs")
@Profile("!mock")
public class RunController {

    private final TaskService taskService;

    public RunController(TaskService taskService) {
        this.taskService = taskService;
    }

    @GetMapping("/{r}")
    public RunResponse run(
        @PathVariable("r") String requestNo,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return taskService.getRun(principal, requestNo);
    }

    @PostMapping("/{r}/cancel")
    public RunResponse cancel(
        @PathVariable("r") String requestNo,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return taskService.cancelRun(principal, requestNo);
    }
}
