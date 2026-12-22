package org.parsedock.mock;

import jakarta.servlet.http.HttpSession;
import org.springframework.context.annotation.Profile;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/v1")
@Profile("mock")
public class MockRunController {

    private final MockTaskStore mockTaskStore;
    private final MockSession mockSession;

    public MockRunController(
        MockTaskStore mockTaskStore,
        MockSession mockSession
    ) {
        this.mockTaskStore = mockTaskStore;
        this.mockSession = mockSession;
    }

    @GetMapping("/runs/{r}")
    public RunResponse run(
        @PathVariable("r") String requestNo,
        HttpSession session
    ) {
        UserResponse user = mockSession.requireUser(session);
        return mockTaskStore.getRun(user.userId(), requestNo);
    }
}
