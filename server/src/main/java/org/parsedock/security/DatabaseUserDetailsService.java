package org.parsedock.security;

import org.parsedock.auth.entity.AppUserEntity;
import org.parsedock.auth.mapper.AppUserMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;

@Service
@Profile("!mock")
public class DatabaseUserDetailsService implements UserDetailsService {

    private final AppUserMapper appUserMapper;

    public DatabaseUserDetailsService(AppUserMapper appUserMapper) {
        this.appUserMapper = appUserMapper;
    }

    @Override
    public UserDetails loadUserByUsername(String username) {
        AppUserEntity user = appUserMapper.findByUsername(username.trim());
        if (user == null) {
            throw new UsernameNotFoundException("用户不存在");
        }

        return new AppUserPrincipal(
            user.getUserId(),
            user.getUsername(),
            user.getPasswordHash(),
            user.getRole(),
            Boolean.TRUE.equals(user.getEnabled())
        );
    }
}
