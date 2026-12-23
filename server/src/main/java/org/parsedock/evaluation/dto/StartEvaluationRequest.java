package org.parsedock.evaluation.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public class StartEvaluationRequest {

    private String parserVer;
    private String baselineId;
    private boolean baselineIdPresent;
    private boolean unknownField;

    public StartEvaluationRequest() {
    }

    @JsonProperty("parser_ver")
    @NotBlank
    @Size(max = 64)
    public String getParserVer() {
        return parserVer;
    }

    @JsonProperty("parser_ver")
    public void setParserVer(String parserVer) {
        this.parserVer = parserVer;
    }

    @JsonProperty("baseline_id")
    @Pattern(regexp = "^[1-9][0-9]*$")
    public String getBaselineId() {
        return baselineId;
    }

    @JsonProperty("baseline_id")
    public void setBaselineId(String baselineId) {
        this.baselineIdPresent = true;
        this.baselineId = baselineId;
    }

    @JsonAnySetter
    public void captureUnknownField(String name, Object value) {
        this.unknownField = true;
    }

    @JsonIgnore
    @AssertTrue(message = "baseline_id 字段必须提供")
    public boolean isBaselineIdPresent() {
        return baselineIdPresent;
    }

    @JsonIgnore
    @AssertTrue(message = "请求包含不支持的字段")
    public boolean isNoUnknownFields() {
        return !unknownField;
    }
}
