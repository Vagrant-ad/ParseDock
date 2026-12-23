package org.parsedock.security;

import jakarta.servlet.http.HttpSession;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;

@Component
@Profile("!mock")
public class UserSessionRegistry {

    private final ConcurrentMap<String, Set<HttpSession>> sessions =
        new ConcurrentHashMap<>();

    public void register(String userId, HttpSession session) {
        sessions.computeIfAbsent(
            userId,
            ignored -> ConcurrentHashMap.newKeySet()
        ).add(session);
    }

    public void unregister(HttpSession session) {
        sessions.entrySet().removeIf(entry -> {
            entry.getValue().remove(session);
            return entry.getValue().isEmpty();
        });
    }

    public void invalidateAll(String userId) {
        Set<HttpSession> userSessions = sessions.remove(userId);
        if (userSessions == null) {
            return;
        }

        for (HttpSession session : userSessions) {
            try {
                session.invalidate();
            } catch (IllegalStateException ignored) {
                // 会话已自然失效。
            }
        }
    }
}
