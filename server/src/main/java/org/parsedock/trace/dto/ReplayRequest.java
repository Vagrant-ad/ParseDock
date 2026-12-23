package org.parsedock.trace.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

public class ReplayRequest {

    private Integer stepNo;
    private boolean unknownField;

    public ReplayRequest() {
    }

    @JsonProperty("step_no")
    @NotNull
    @Min(1)
    public Integer getStepNo() {
        return stepNo;
    }

    @JsonProperty("step_no")
    public void setStepNo(Integer stepNo) {
        this.stepNo = stepNo;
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
