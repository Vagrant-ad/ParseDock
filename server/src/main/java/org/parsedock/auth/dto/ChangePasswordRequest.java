package org.parsedock.auth.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ChangePasswordRequest(
    @JsonProperty(value = "current_password", access = JsonProperty.Access.WRITE_ONLY)
    @NotBlank(message = "请输入当前密码")
    String currentPassword,

    @JsonProperty(value = "new_password", access = JsonProperty.Access.WRITE_ONLY)
    @NotBlank(message = "请输入新密码")
    @Size(min = 6, max = 128, message = "新密码长度需在 6 到 128 个字符之间")
    String newPassword
) {
}
