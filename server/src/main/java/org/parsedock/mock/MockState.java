package org.parsedock.mock;

import org.parsedock.common.error.ApiException;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.atomic.AtomicLong;

@Component
@Profile("mock")
public class MockState {

    private final ConcurrentMap<String, Account> accounts =
        new ConcurrentHashMap<>();
    private final AtomicLong userIdSequence = new AtomicLong(1000);

    public UserResponse register(String username, String password) {
        String displayName = username.trim();
        String key = normalize(displayName);

        Account candidate = new Account(
            String.valueOf(userIdSequence.incrementAndGet()),
            displayName,
            password,
            "USER"
        );

        Account existing = accounts.putIfAbsent(key, candidate);
        if (existing != null) {
            throw new ApiException(
                HttpStatus.CONFLICT,
                "USERNAME_EXISTS",
                "用户名已存在",
                false
            );
        }

        return candidate.toResponse();
    }

    public UserResponse login(String username, String password) {
        Account account = accounts.get(normalize(username.trim()));
        if (account == null || !account.password().equals(password)) {
            throw new ApiException(
                HttpStatus.UNAUTHORIZED,
                "INVALID_CREDENTIALS",
                "用户名或密码错误",
                false
            );
        }
        return account.toResponse();
    }

    private String normalize(String username) {
        return username.toLowerCase(Locale.ROOT);
    }

    private record Account(
        String userId,
        String username,
        String password,
        String role
    ) {
        private UserResponse toResponse() {
            return new UserResponse(userId, username, role);
        }
    }
}
