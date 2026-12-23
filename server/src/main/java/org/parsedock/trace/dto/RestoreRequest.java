package org.parsedock.trace.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

public class RestoreRequest {

    private Integer expectedRev;
    private Integer sourceRev;
    private Integer stepNo;
    private boolean unknownField;

    public RestoreRequest() {
    }

    @JsonProperty("expected_rev")
    @NotNull
    @Min(1)
    public Integer getExpectedRev() {
        return expectedRev;
    }

    @JsonProperty("expected_rev")
    public void setExpectedRev(Integer expectedRev) {
        this.expectedRev = expectedRev;
    }

    @JsonProperty("source_rev")
    @Min(1)
    public Integer getSourceRev() {
        return sourceRev;
    }

    @JsonProperty("source_rev")
    public void setSourceRev(Integer sourceRev) {
        this.sourceRev = sourceRev;
    }

    @JsonProperty("step_no")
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
    @AssertTrue(message = "source_rev 和 step_no 必须且只能提供一个")
    public boolean isSourceSelectionValid() {
        return (sourceRev != null) ^ (stepNo != null);
    }

    @JsonIgnore
    @AssertTrue(message = "请求包含不支持的字段")
    public boolean isNoUnknownFields() {
        return !unknownField;
    }
}
