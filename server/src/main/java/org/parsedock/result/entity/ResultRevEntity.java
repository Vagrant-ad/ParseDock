package org.parsedock.result.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("result_rev")
public class ResultRevEntity {

    @TableId(value = "job_id", type = IdType.INPUT)
    private Long jobId;

    @TableField("rev_no")
    private Integer revNo;

    @TableField("restored_from")
    private Integer restoredFrom;

    @TableField("schema_ver")
    private String schemaVer;

    @TableField("page_count")
    private Integer pageCount;

    @TableField("check_report")
    private String checkReport;

    @TableField("quality_score")
    private BigDecimal qualityScore;

    @TableField("published_at")
    private LocalDateTime publishedAt;

    public Long getJobId() {
        return jobId;
    }

    public void setJobId(Long jobId) {
        this.jobId = jobId;
    }

    public Integer getRevNo() {
        return revNo;
    }

    public void setRevNo(Integer revNo) {
        this.revNo = revNo;
    }

    public Integer getRestoredFrom() {
        return restoredFrom;
    }

    public void setRestoredFrom(Integer restoredFrom) {
        this.restoredFrom = restoredFrom;
    }

    public String getSchemaVer() {
        return schemaVer;
    }

    public void setSchemaVer(String schemaVer) {
        this.schemaVer = schemaVer;
    }

    public Integer getPageCount() {
        return pageCount;
    }

    public void setPageCount(Integer pageCount) {
        this.pageCount = pageCount;
    }

    public String getCheckReport() {
        return checkReport;
    }

    public void setCheckReport(String checkReport) {
        this.checkReport = checkReport;
    }

    public BigDecimal getQualityScore() {
        return qualityScore;
    }

    public void setQualityScore(BigDecimal qualityScore) {
        this.qualityScore = qualityScore;
    }

    public LocalDateTime getPublishedAt() {
        return publishedAt;
    }

    public void setPublishedAt(LocalDateTime publishedAt) {
        this.publishedAt = publishedAt;
    }
}
