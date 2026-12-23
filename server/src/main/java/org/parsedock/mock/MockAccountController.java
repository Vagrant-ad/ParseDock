package org.parsedock.mock;

import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1")
@Profile("mock")
public class MockAccountController {

    private final MockState mockState;
    private final MockSession mockSession;

    public MockAccountController(
        MockState mockState,
        MockSession mockSession
    ) {
        this.mockState = mockState;
        this.mockSession = mockSession;
    }

    @PostMapping("/register")
    @ResponseStatus(HttpStatus.CREATED)
    public UserResponse register(
        @Valid @RequestBody CredentialsRequest request
    ) {
        return mockState.register(
            request.username(),
            request.password()
        );
    }

    @PostMapping("/login")
    public UserResponse login(
        @Valid @RequestBody CredentialsRequest request,
        HttpSession session
    ) {
        UserResponse user = mockState.login(
            request.username(),
            request.password()
        );
        mockSession.setUser(session, user);
        return user;
    }

    @GetMapping("/me")
    public UserResponse me(HttpSession session) {
        return mockSession.requireUser(session);
    }
}
