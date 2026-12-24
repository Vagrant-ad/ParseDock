package org.parsedock.auth.mapper;

import com.baomidou.mybatisplus.core.mapper.BaseMapper;
import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;
import org.parsedock.auth.entity.AppUserEntity;

import java.util.List;

@Mapper
public interface AppUserMapper extends BaseMapper<AppUserEntity> {

    @Select("SELECT CAST(UUID_SHORT() AS CHAR)")
    String nextUserId();

    @Select("""
            SELECT user_id, username, password_hash, role, enabled, created_at
            FROM app_user
            WHERE username = #{username}
            LIMIT 1
            """)
    AppUserEntity findByUsername(@Param("username") String username);

    @Select("""
            SELECT user_id, username, role, enabled, created_at
            FROM app_user
            WHERE user_id = #{userId}
            LIMIT 1
            """)
    AppUserEntity findAccountById(@Param("userId") String userId);

    @Select("""
            SELECT user_id, username, password_hash, role, enabled, created_at
            FROM app_user
            WHERE user_id = #{userId}
            LIMIT 1
            """)
    AppUserEntity findByIdWithPassword(@Param("userId") String userId);

    @Update("""
            UPDATE app_user
            SET password_hash = #{passwordHash}
            WHERE user_id = #{userId}
            """)
    int updatePasswordHash(
        @Param("userId") String userId,
        @Param("passwordHash") String passwordHash
    );

    @Select("""
            SELECT COUNT(*)
            FROM app_user
            WHERE role = 'ADMIN' AND enabled = 1
            """)
    long countEnabledAdmins();

    @Select("""
            SELECT user_id
            FROM app_user
            WHERE role = 'ADMIN' AND enabled = 1
            ORDER BY user_id
            FOR UPDATE
            """)
    List<String> lockEnabledAdminIds();

    @Select("""
            SELECT user_id, username, role, enabled, created_at
            FROM app_user
            ORDER BY created_at DESC, user_id DESC
            LIMIT #{limit} OFFSET #{offset}
            """)
    List<AppUserEntity> findPage(
        @Param("offset") long offset,
        @Param("limit") int limit
    );

    @Select("SELECT COUNT(*) FROM app_user")
    long countAll();

    @Update("""
            UPDATE app_user
            SET enabled = #{enabled}
            WHERE user_id = #{userId}
            """)
    int updateEnabled(
        @Param("userId") String userId,
        @Param("enabled") boolean enabled
    );
}
