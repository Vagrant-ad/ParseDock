package org.parsedock.evaluation.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public class PlanInputRequest {

    private String datasetVer;
    private String metricVer;
    private String scriptVer;
    private String policyId;
    private boolean unknownField;

    public PlanInputRequest() {
    }

    @JsonProperty("dataset_ver")
    @NotBlank
    @Size(max = 96)
    public String getDatasetVer() {
        return datasetVer;
    }

    @JsonProperty("dataset_ver")
    public void setDatasetVer(String datasetVer) {
        this.datasetVer = datasetVer;
    }

    @JsonProperty("metric_ver")
    @NotBlank
    @Size(max = 64)
    public String getMetricVer() {
        return metricVer;
    }

    @JsonProperty("metric_ver")
    public void setMetricVer(String metricVer) {
        this.metricVer = metricVer;
    }

    @JsonProperty("script_ver")
    @NotBlank
    @Size(max = 64)
    public String getScriptVer() {
        return scriptVer;
    }

    @JsonProperty("script_ver")
    public void setScriptVer(String scriptVer) {
        this.scriptVer = scriptVer;
    }

    @JsonProperty("policy_id")
    @NotBlank
    @Pattern(regexp = "^[1-9][0-9]*$")
    public String getPolicyId() {
        return policyId;
    }

    @JsonProperty("policy_id")
    public void setPolicyId(String policyId) {
        this.policyId = policyId;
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
