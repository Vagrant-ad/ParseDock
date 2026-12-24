package org.parsedock.auth.service;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import org.parsedock.auth.dto.ChangePasswordRequest;
import org.parsedock.auth.dto.CredentialsRequest;
import org.parsedock.auth.dto.UserResponse;
import org.parsedock.auth.entity.AppUserEntity;
import org.parsedock.auth.mapper.AppUserMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.security.AppUserPrincipal;
import org.parsedock.security.UserSessionRegistry;
import org.springframework.context.annotation.Profile;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CsrfTokenRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Profile("!mock")
public class AccountService {

    private final AppUserMapper appUserMapper;
    private final PasswordEncoder passwordEncoder;
    private final AuthenticationManager authenticationManager;
    private final SecurityContextRepository securityContextRepository;
    private final CsrfTokenRepository csrfTokenRepository;
    private final UserSessionRegistry userSessionRegistry;

    public AccountService(
        AppUserMapper appUserMapper,
        PasswordEncoder passwordEncoder,
        AuthenticationManager authenticationManager,
        SecurityContextRepository securityContextRepository,
        CsrfTokenRepository csrfTokenRepository,
        UserSessionRegistry userSessionRegistry
    ) {
        this.appUserMapper = appUserMapper;
        this.passwordEncoder = passwordEncoder;
        this.authenticationManager = authenticationManager;
        this.securityContextRepository = securityContextRepository;
        this.csrfTokenRepository = csrfTokenRepository;
        this.userSessionRegistry = userSessionRegistry;
    }

    @Transactional
    public UserResponse register(CredentialsRequest request) {
        String username = request.username().trim();

        if (appUserMapper.findByUsername(username) != null) {
            throw new ApiException(
                HttpStatus.CONFLICT,
                "USERNAME_EXISTS",
                "用户名已存在",
                false
            );
        }

        AppUserEntity entity = new AppUserEntity();
        entity.setUserId(appUserMapper.nextUserId());
        entity.setUsername(username);
        entity.setPasswordHash(
            passwordEncoder.encode(request.password())
        );
        entity.setRole("USER");
        entity.setEnabled(true);

        try {
            appUserMapper.insert(entity);
        } catch (DuplicateKeyException ex) {
            throw new ApiException(
                HttpStatus.CONFLICT,
                "USERNAME_EXISTS",
                "用户名已存在",
                false
            );
        }

        return new UserResponse(
            entity.getUserId(),
            entity.getUsername(),
            entity.getRole()
        );
    }

    public UserResponse login(
        CredentialsRequest request,
        HttpServletRequest httpRequest,
        HttpServletResponse httpResponse
    ) {
        String username = request.username().trim();

        Authentication authentication;
        try {
            authentication = authenticationManager.authenticate(
                new UsernamePasswordAuthenticationToken(
                    username,
                    request.password()
                )
            );
        } catch (AuthenticationException ex) {
            throw new ApiException(
                HttpStatus.UNAUTHORIZED,
                "INVALID_CREDENTIALS",
                "用户名或密码错误",
                false
            );
        }

        AppUserPrincipal principal =
            (AppUserPrincipal) authentication.getPrincipal();

        HttpSession existingSession = httpRequest.getSession(false);
        if (existingSession != null) {
            userSessionRegistry.unregister(existingSession);
            httpRequest.changeSessionId();
        }

        HttpSession session = httpRequest.getSession(true);

        SecurityContext context =
            SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);

        securityContextRepository.saveContext(
            context,
            httpRequest,
            httpResponse
        );

        // 登录成功后旧 CSRF Token 失效，客户端需要重新 GET /v1/csrf。
        csrfTokenRepository.saveToken(null, httpRequest, httpResponse);
        userSessionRegistry.register(principal.userId(), session);

        return new UserResponse(
            principal.userId(),
            principal.username(),
            principal.role()
        );
    }

    public void logout(
        HttpServletRequest request,
        HttpServletResponse response
    ) {
        HttpSession session = request.getSession(false);
        if (session != null) {
            userSessionRegistry.unregister(session);
            try {
                session.invalidate();
            } catch (IllegalStateException ignored) {
                // 会话已失效。
            }
        }

        SecurityContextHolder.clearContext();

        Cookie cookie = new Cookie("JSESSIONID", "");
        cookie.setHttpOnly(true);
        cookie.setMaxAge(0);
        String contextPath = request.getContextPath();
        cookie.setPath(contextPath.isBlank() ? "/" : contextPath);
        response.addCookie(cookie);
    }

    @Transactional
    public void changePassword(
        AppUserPrincipal principal,
        ChangePasswordRequest request,
        HttpServletRequest httpRequest,
        HttpServletResponse httpResponse
    ) {
        AppUserEntity entity = appUserMapper.findByIdWithPassword(principal.userId());
        if (entity == null || !Boolean.TRUE.equals(entity.getEnabled())) {
            throw new ApiException(
                HttpStatus.UNAUTHORIZED,
                "UNAUTHORIZED",
                "当前会话已失效，请重新登录",
                false
            );
        }

        if (!passwordEncoder.matches(request.currentPassword(), entity.getPasswordHash())) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_PASSWORD",
                "当前密码不正确",
                false
            );
        }

        if (passwordEncoder.matches(request.newPassword(), entity.getPasswordHash())) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "PASSWORD_UNCHANGED",
                "新密码不能与当前密码相同",
                false
            );
        }

        appUserMapper.updatePasswordHash(
            principal.userId(),
            passwordEncoder.encode(request.newPassword())
        );

        // 密码变更后刷新 CSRF 令牌，客户端需重新获取
        csrfTokenRepository.saveToken(null, httpRequest, httpResponse);
    }
}
