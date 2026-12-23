package org.parsedock.evaluation.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.LocalDateTime;

@TableName("eval_plan")
public class EvalPlanEntity {

    @TableId(value = "plan_id", type = IdType.AUTO)
    private Long planId;

    @TableField("dataset_ver")
    private String datasetVer;

    @TableField("manifest_key")
    private String manifestKey;

    @TableField("metric_ver")
    private String metricVer;

    @TableField("script_ver")
    private String scriptVer;

    @TableField("policy_id")
    private Long policyId;

    private String environment;

    @TableField("created_at")
    private LocalDateTime createdAt;

    public Long getPlanId() {
        return planId;
    }

    public void setPlanId(Long planId) {
        this.planId = planId;
    }

    public String getDatasetVer() {
        return datasetVer;
    }

    public void setDatasetVer(String datasetVer) {
        this.datasetVer = datasetVer;
    }

    public String getManifestKey() {
        return manifestKey;
    }

    public void setManifestKey(String manifestKey) {
        this.manifestKey = manifestKey;
    }

    public String getMetricVer() {
        return metricVer;
    }

    public void setMetricVer(String metricVer) {
        this.metricVer = metricVer;
    }

    public String getScriptVer() {
        return scriptVer;
    }

    public void setScriptVer(String scriptVer) {
        this.scriptVer = scriptVer;
    }

    public Long getPolicyId() {
        return policyId;
    }

    public void setPolicyId(Long policyId) {
        this.policyId = policyId;
    }

    public String getEnvironment() {
        return environment;
    }

    public void setEnvironment(String environment) {
        this.environment = environment;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(LocalDateTime createdAt) {
        this.createdAt = createdAt;
    }
}
