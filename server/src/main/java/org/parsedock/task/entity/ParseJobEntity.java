package org.parsedock.task.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.LocalDateTime;

@TableName("parse_job")
public class ParseJobEntity {

    @TableId(value = "job_id", type = IdType.AUTO)
    private Long jobId;

    private Long taskId;
    private Long fileId;
    private String requestNo;
    private Long policyId;
    private String parserVer;
    private String apiVer;
    private String routeCode;
    private String status;

    @TableField("worker_state")
    private String workerState;

    private Integer progress;
    private String errorCode;
    private String config;

    @TableField("input_hash")
    private byte[] inputHash;

    @TableField("lease_until")
    private LocalDateTime leaseUntil;

    @TableField("claim_token")
    private String claimToken;

    @TableField("candidate_bundle_key")
    private String candidateBundleKey;

    @TableField("candidate_bundle_sha256")
    private byte[] candidateBundleSha256;

    @TableField("created_at")
    private LocalDateTime createdAt;

    @TableField("finished_at")
    private LocalDateTime finishedAt;

    public Long getJobId() {
        return jobId;
    }

    public void setJobId(Long jobId) {
        this.jobId = jobId;
    }

    public Long getTaskId() {
        return taskId;
    }

    public void setTaskId(Long taskId) {
        this.taskId = taskId;
    }

    public Long getFileId() {
        return fileId;
    }

    public void setFileId(Long fileId) {
        this.fileId = fileId;
    }

    public String getRequestNo() {
        return requestNo;
    }

    public void setRequestNo(String requestNo) {
        this.requestNo = requestNo;
    }

    public Long getPolicyId() {
        return policyId;
    }

    public void setPolicyId(Long policyId) {
        this.policyId = policyId;
    }

    public String getParserVer() {
        return parserVer;
    }

    public void setParserVer(String parserVer) {
        this.parserVer = parserVer;
    }

    public String getApiVer() {
        return apiVer;
    }

    public void setApiVer(String apiVer) {
        this.apiVer = apiVer;
    }

    public String getRouteCode() {
        return routeCode;
    }

    public void setRouteCode(String routeCode) {
        this.routeCode = routeCode;
    }

    public String getStatus() {
        return status;
    }

    public void setStatus(String status) {
        this.status = status;
    }

    public String getWorkerState() {
        return workerState;
    }

    public void setWorkerState(String workerState) {
        this.workerState = workerState;
    }

    public Integer getProgress() {
        return progress;
    }

    public void setProgress(Integer progress) {
        this.progress = progress;
    }

    public String getErrorCode() {
        return errorCode;
    }

    public void setErrorCode(String errorCode) {
        this.errorCode = errorCode;
    }

    public String getConfig() {
        return config;
    }

    public void setConfig(String config) {
        this.config = config;
    }

    public byte[] getInputHash() {
        return inputHash;
    }

    public void setInputHash(byte[] inputHash) {
        this.inputHash = inputHash;
    }

    public LocalDateTime getLeaseUntil() {
        return leaseUntil;
    }

    public void setLeaseUntil(LocalDateTime leaseUntil) {
        this.leaseUntil = leaseUntil;
    }

    public String getClaimToken() {
        return claimToken;
    }

    public void setClaimToken(String claimToken) {
        this.claimToken = claimToken;
    }

    public String getCandidateBundleKey() {
        return candidateBundleKey;
    }

    public void setCandidateBundleKey(String candidateBundleKey) {
        this.candidateBundleKey = candidateBundleKey;
    }

    public byte[] getCandidateBundleSha256() {
        return candidateBundleSha256;
    }

    public void setCandidateBundleSha256(byte[] candidateBundleSha256) {
        this.candidateBundleSha256 = candidateBundleSha256;
    }

    public LocalDateTime getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(LocalDateTime createdAt) {
        this.createdAt = createdAt;
    }

    public LocalDateTime getFinishedAt() {
        return finishedAt;
    }

    public void setFinishedAt(LocalDateTime finishedAt) {
        this.finishedAt = finishedAt;
    }
}
