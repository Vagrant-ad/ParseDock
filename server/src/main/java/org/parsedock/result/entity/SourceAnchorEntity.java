package org.parsedock.result.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;

@TableName("source_anchor")
public class SourceAnchorEntity {

    @TableId(value = "job_id", type = IdType.INPUT)
    private Long jobId;

    @TableField("rev_no")
    private Integer revNo;

    @TableField("block_no")
    private Integer blockNo;

    @TableField("part_no")
    private Integer partNo;

    @TableField("kind")
    private String kind;

    @TableField("page_no")
    private Integer pageNo;

    @TableField("bbox")
    private String bbox;

    @TableField("sheet_name")
    private String sheetName;

    @TableField("cell_range")
    private String cellRange;

    @TableField("node_path")
    private String nodePath;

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

    public Integer getPartNo() {
        return partNo;
    }

    public void setPartNo(Integer partNo) {
        this.partNo = partNo;
    }

    public String getKind() {
        return kind;
    }

    public void setKind(String kind) {
        this.kind = kind;
    }

    public Integer getPageNo() {
        return pageNo;
    }

    public void setPageNo(Integer pageNo) {
        this.pageNo = pageNo;
    }

    public String getBbox() {
        return bbox;
    }

    public void setBbox(String bbox) {
        this.bbox = bbox;
    }

    public String getSheetName() {
        return sheetName;
    }

    public void setSheetName(String sheetName) {
        this.sheetName = sheetName;
    }

    public String getCellRange() {
        return cellRange;
    }

    public void setCellRange(String cellRange) {
        this.cellRange = cellRange;
    }

    public String getNodePath() {
        return nodePath;
    }

    public void setNodePath(String nodePath) {
        this.nodePath = nodePath;
    }
}
