package org.parsedock.auth.service;

import org.parsedock.auth.dto.AccountResponse;
import org.parsedock.auth.entity.AppUserEntity;
import org.parsedock.auth.mapper.AppUserMapper;
import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
@Profile("!mock")
public class AdminUserService {

    private final AppUserMapper appUserMapper;
    private final PasswordEncoder passwordEncoder;

    public AdminUserService(
        AppUserMapper appUserMapper,
        PasswordEncoder passwordEncoder
    ) {
        this.appUserMapper = appUserMapper;
        this.passwordEncoder = passwordEncoder;
    }

    @Transactional(readOnly = true)
    public PageResponse<AccountResponse> listUsers(int page, int size) {
        validatePagination(page, size);

        long offset = (long) (page - 1) * size;
        List<AccountResponse> items = appUserMapper
            .findPage(offset, size)
            .stream()
            .map(this::toAccountResponse)
            .toList();

        return new PageResponse<>(
            items,
            appUserMapper.countAll()
        );
    }

    @Transactional
    public AccountResponse setEnabled(
        String userId,
        boolean enabled
    ) {
        List<String> activeAdminIds =
            appUserMapper.lockEnabledAdminIds();

        AppUserEntity target = appUserMapper.findAccountById(userId);
        if (target == null) {
            throw new ApiException(
                HttpStatus.NOT_FOUND,
                "USER_NOT_FOUND",
                "用户不存在",
                false
            );
        }

        boolean isActiveAdmin =
            "ADMIN".equals(target.getRole())
                && Boolean.TRUE.equals(target.getEnabled());

        if (isActiveAdmin
            && !enabled
            && activeAdminIds.size() <= 1) {
            throw new ApiException(
                HttpStatus.CONFLICT,
                "LAST_ADMIN",
                "不能停用最后一个有效管理员",
                false
            );
        }

        appUserMapper.updateEnabled(userId, enabled);
        target.setEnabled(enabled);
        return toAccountResponse(target);
    }

    @Transactional
    public boolean bootstrapAdminIfNeeded(
        String username,
        String password
    ) {
        if (appUserMapper.countEnabledAdmins() > 0) {
            return false;
        }

        String normalizedUsername = username.trim();
        if (appUserMapper.findByUsername(normalizedUsername) != null) {
            throw new IllegalStateException(
                "Cannot bootstrap administrator: username already exists"
            );
        }

        AppUserEntity admin = new AppUserEntity();
        admin.setUserId(appUserMapper.nextUserId());
        admin.setUsername(normalizedUsername);
        admin.setPasswordHash(passwordEncoder.encode(password));
        admin.setRole("ADMIN");
        admin.setEnabled(true);
        appUserMapper.insert(admin);
        return true;
    }

    private AccountResponse toAccountResponse(AppUserEntity entity) {
        return new AccountResponse(
            entity.getUserId(),
            entity.getUsername(),
            entity.getRole(),
            Boolean.TRUE.equals(entity.getEnabled())
        );
    }

    private void validatePagination(int page, int size) {
        if (page < 1 || size < 1 || size > 100) {
            throw new ApiException(
                HttpStatus.BAD_REQUEST,
                "INVALID_PAGINATION",
                "分页参数 page 必须大于等于 1，size 必须在 1 到 100 之间",
                false
            );
        }
    }
}
