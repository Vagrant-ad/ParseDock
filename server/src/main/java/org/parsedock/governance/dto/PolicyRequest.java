package org.parsedock.governance.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public class PolicyRequest {

    private String modelMode;
    private String modelVer;
    private boolean modelVerPresent;
    private boolean unknownField;

    public PolicyRequest() {
    }

    @JsonProperty("model_mode")
    @NotBlank
    @Pattern(regexp = "OFF|LOCAL|EXTERNAL")
    public String getModelMode() {
        return modelMode;
    }

    @JsonProperty("model_mode")
    public void setModelMode(String modelMode) {
        this.modelMode = modelMode;
    }

    @JsonProperty("model_ver")
    @Size(max = 96)
    public String getModelVer() {
        return modelVer;
    }

    @JsonProperty("model_ver")
    public void setModelVer(String modelVer) {
        this.modelVerPresent = true;
        this.modelVer = modelVer;
    }

    @JsonAnySetter
    public void captureUnknownField(String name, Object value) {
        this.unknownField = true;
    }

    @JsonIgnore
    @AssertTrue(message = "model_ver 字段必须提供")
    public boolean isModelVerPresent() {
        return modelVerPresent;
    }

    @JsonIgnore
    @AssertTrue(message = "请求包含不支持的字段")
    public boolean isNoUnknownFields() {
        return !unknownField;
    }
}
