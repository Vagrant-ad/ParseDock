package org.parsedock.governance.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

public class HandoffRequest {

    private String requestNo;
    private Integer revNo;
    private Integer blockNo;
    private boolean unknownField;

    public HandoffRequest() {
    }

    @JsonProperty("request_no")
    @NotBlank
    @Pattern(regexp = "^[A-Za-z0-9_-]{1,64}$")
    public String getRequestNo() {
        return requestNo;
    }

    @JsonProperty("request_no")
    public void setRequestNo(String requestNo) {
        this.requestNo = requestNo;
    }

    @JsonProperty("rev_no")
    @NotNull
    @Min(1)
    public Integer getRevNo() {
        return revNo;
    }

    @JsonProperty("rev_no")
    public void setRevNo(Integer revNo) {
        this.revNo = revNo;
    }

    @JsonProperty("block_no")
    @NotNull
    @Min(1)
    public Integer getBlockNo() {
        return blockNo;
    }

    @JsonProperty("block_no")
    public void setBlockNo(Integer blockNo) {
        this.blockNo = blockNo;
    }

    @JsonAnySetter
    public void captureUnknownField(String name, Object value) {
        this.unknownField = true;
    }

    @JsonIgnore
    @AssertTrue(message = "请求包含不支持的字段")
    public boolean isNoUnknownFields() {
        return !unknownField;
    }
}
