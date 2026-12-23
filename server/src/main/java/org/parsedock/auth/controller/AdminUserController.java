package org.parsedock.auth.controller;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import org.parsedock.auth.dto.AccountResponse;
import org.parsedock.auth.dto.SetEnabledRequest;
import org.parsedock.auth.service.AdminUserService;
import org.parsedock.common.api.PageResponse;
import org.parsedock.security.UserSessionRegistry;
import org.springframework.context.annotation.Profile;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@Validated
@RestController
@RequestMapping("/v1/users")
@Profile("!mock")
public class AdminUserController {

    private final AdminUserService adminUserService;
    private final UserSessionRegistry userSessionRegistry;

    public AdminUserController(
        AdminUserService adminUserService,
        UserSessionRegistry userSessionRegistry
    ) {
        this.adminUserService = adminUserService;
        this.userSessionRegistry = userSessionRegistry;
    }

    @GetMapping
    public PageResponse<AccountResponse> users(
        @RequestParam(name = "page", defaultValue = "1")
        int page,
        @RequestParam(name = "size", defaultValue = "20")
        int size
    ) {
        return adminUserService.listUsers(page, size);
    }

    @PatchMapping("/{id}")
    public AccountResponse setEnabled(
        @PathVariable("id")
        @Pattern(regexp = "^[1-9][0-9]*$")
        String userId,
        @Valid @RequestBody SetEnabledRequest request
    ) {
        boolean enabled = Boolean.TRUE.equals(request.enabled());
        AccountResponse account =
            adminUserService.setEnabled(userId, enabled);

        // setEnabled 事务已经提交后再撤销会话。
        if (!enabled) {
            userSessionRegistry.invalidateAll(userId);
        }

        return account;
    }
}
