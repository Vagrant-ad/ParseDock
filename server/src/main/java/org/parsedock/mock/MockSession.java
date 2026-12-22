package org.parsedock.mock;

import jakarta.servlet.http.HttpSession;
import org.parsedock.common.error.ApiException;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

@Component
@Profile("mock")
public class MockSession {

    private static final String SESSION_USER =
        MockSession.class.getName() + ".USER";

    public void setUser(HttpSession session, UserResponse user) {
        session.setAttribute(SESSION_USER, user);
    }

    public UserResponse requireUser(HttpSession session) {
        Object value = session.getAttribute(SESSION_USER);
        if (value instanceof UserResponse user) {
            return user;
        }

        throw new ApiException(
            HttpStatus.UNAUTHORIZED,
            "UNAUTHORIZED",
            "请先登录",
            false
        );
    }
}
