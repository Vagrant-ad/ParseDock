package org.parsedock.auth.controller;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.parsedock.auth.dto.ChangePasswordRequest;
import org.parsedock.auth.dto.CredentialsRequest;
import org.parsedock.auth.dto.UserResponse;
import org.parsedock.auth.service.AccountService;
import org.parsedock.security.AppUserPrincipal;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1")
@Profile("!mock")
public class AccountController {

    private final AccountService accountService;

    public AccountController(AccountService accountService) {
        this.accountService = accountService;
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public UserResponse register(
        @Valid @RequestBody CredentialsRequest request
    ) {
        return accountService.register(request);
    }

    @PostMapping("/login")
    public UserResponse login(
        @Valid @RequestBody CredentialsRequest request,
        HttpServletRequest httpRequest,
        HttpServletResponse httpResponse
    ) {
        return accountService.login(
            request,
            httpRequest,
            httpResponse
        );
    }

    @PostMapping("/logout")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void logout(
        HttpServletRequest request,
        HttpServletResponse response
    ) {
        accountService.logout(request, response);
    }

    @GetMapping("/me")
    public UserResponse me(
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return new UserResponse(
            principal.userId(),
            principal.username(),
            principal.role()
        );
    }

    @PostMapping("/me/password")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void changePassword(
        @AuthenticationPrincipal AppUserPrincipal principal,
        @Valid @RequestBody ChangePasswordRequest request,
        HttpServletRequest httpRequest,
        HttpServletResponse httpResponse
    ) {
        accountService.changePassword(
            principal,
            request,
            httpRequest,
            httpResponse
        );
    }
}
