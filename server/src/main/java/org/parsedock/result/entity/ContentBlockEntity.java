package org.parsedock.result.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

import java.math.BigDecimal;

@TableName("content_block")
public class ContentBlockEntity {

    @TableId(value = "job_id", type = IdType.INPUT)
    private Long jobId;

    @TableField("rev_no")
    private Integer revNo;

    @TableField("block_no")
    private Integer blockNo;

    @TableField("read_order")
    private Integer readOrder;

    @TableField("block_type")
    private String blockType;

    @TableField("parent_no")
    private Integer parentNo;

    @TableField("heading_level")
    private Integer headingLevel;

    @TableField("body_text")
    private String bodyText;

    @TableField("confidence")
    private BigDecimal confidence;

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

    public Integer getBlockNo() {
        return blockNo;
    }

    public void setBlockNo(Integer blockNo) {
        this.blockNo = blockNo;
    }

    public Integer getReadOrder() {
        return readOrder;
    }

    public void setReadOrder(Integer readOrder) {
        this.readOrder = readOrder;
    }

    public String getBlockType() {
        return blockType;
    }

    public void setBlockType(String blockType) {
        this.blockType = blockType;
    }

    public Integer getParentNo() {
        return parentNo;
    }

    public void setParentNo(Integer parentNo) {
        this.parentNo = parentNo;
    }

    public Integer getHeadingLevel() {
        return headingLevel;
    }

    public void setHeadingLevel(Integer headingLevel) {
        this.headingLevel = headingLevel;
    }

    public String getBodyText() {
        return bodyText;
    }

    public void setBodyText(String bodyText) {
        this.bodyText = bodyText;
    }

    public BigDecimal getConfidence() {
        return confidence;
    }

    public void setConfidence(BigDecimal confidence) {
        this.confidence = confidence;
    }
}
