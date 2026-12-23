package org.parsedock.task.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.time.LocalDateTime;

@TableName("process_step")
public class ProcessStepEntity {

    @TableId(value = "job_id", type = IdType.INPUT)
    private Long jobId;

    @TableField("step_no")
    private Integer stepNo;

    @TableField("step_code")
    private String stepCode;

    private Integer attempt;

    @TableField("call_kind")
    private String callKind;

    private String outcome;

    @TableField("actor_id")
    private String actorId;

    @TableField("before_value")
    private String beforeValue;

    @TableField("after_value")
    private String afterValue;

    @TableField("can_restore")
    private Boolean canRestore;

    private String reason;

    @TableField("snapshot_key")
    private String snapshotKey;

    @TableField("source_rev")
    private Integer sourceRev;

    @TableField("output_rev")
    private Integer outputRev;

    @TableField("started_at")
    private LocalDateTime startedAt;

    @TableField("ended_at")
    private LocalDateTime endedAt;

    public Long getJobId() {
        return jobId;
    }

    public void setJobId(Long jobId) {
        this.jobId = jobId;
    }

    public Integer getStepNo() {
        return stepNo;
    }

    public void setStepNo(Integer stepNo) {
        this.stepNo = stepNo;
    }

    public String getStepCode() {
        return stepCode;
    }

    public void setStepCode(String stepCode) {
        this.stepCode = stepCode;
    }

    public Integer getAttempt() {
        return attempt;
    }

    public void setAttempt(Integer attempt) {
        this.attempt = attempt;
    }

    public String getCallKind() {
        return callKind;
    }

    public void setCallKind(String callKind) {
        this.callKind = callKind;
    }

    public String getOutcome() {
        return outcome;
    }

    public void setOutcome(String outcome) {
        this.outcome = outcome;
    }

    public String getActorId() {
        return actorId;
    }

    public void setActorId(String actorId) {
        this.actorId = actorId;
    }

    public String getBeforeValue() {
        return beforeValue;
    }

    public void setBeforeValue(String beforeValue) {
        this.beforeValue = beforeValue;
    }

    public String getAfterValue() {
        return afterValue;
    }

    public void setAfterValue(String afterValue) {
        this.afterValue = afterValue;
    }

    public Boolean getCanRestore() {
        return canRestore;
    }

    public void setCanRestore(Boolean canRestore) {
        this.canRestore = canRestore;
    }

    public String getReason() {
        return reason;
    }

    public void setReason(String reason) {
        this.reason = reason;
    }

    public String getSnapshotKey() {
        return snapshotKey;
    }

    public void setSnapshotKey(String snapshotKey) {
        this.snapshotKey = snapshotKey;
    }

    public Integer getSourceRev() {
        return sourceRev;
    }

    public void setSourceRev(Integer sourceRev) {
        this.sourceRev = sourceRev;
    }

    public Integer getOutputRev() {
        return outputRev;
    }

    public void setOutputRev(Integer outputRev) {
        this.outputRev = outputRev;
    }

    public LocalDateTime getStartedAt() {
        return startedAt;
    }

    public void setStartedAt(LocalDateTime startedAt) {
        this.startedAt = startedAt;
    }

    public LocalDateTime getEndedAt() {
        return endedAt;
    }

    public void setEndedAt(LocalDateTime endedAt) {
        this.endedAt = endedAt;
    }
}
