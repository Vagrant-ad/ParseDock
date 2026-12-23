package org.parsedock.result.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.math.BigDecimal;
import java.util.List;

public record ResultDocumentResponse(
    @JsonProperty("request_no") String requestNo,
    @JsonProperty("schema_ver") String schemaVer,
    @JsonProperty("page_count") Integer pageCount,
    @JsonProperty("blocks") List<Block> blocks,
    @JsonProperty("assets") List<Asset> assets,
    @JsonProperty("quality") Quality quality,
    @JsonProperty("rev_no") int revNo
) {

    public record Block(
        @JsonProperty("block_no") Integer blockNo,
        @JsonProperty("read_order") Integer readOrder,
        @JsonProperty("type") String type,
        @JsonProperty("parent_no") Integer parentNo,
        @JsonProperty("heading_level") Integer headingLevel,
        @JsonProperty("text") String text,
        @JsonProperty("confidence") BigDecimal confidence,
        @JsonProperty("anchors") List<Anchor> anchors
    ) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Anchor(
        @JsonProperty("part_no") Integer partNo,
        @JsonProperty("kind") String kind,
        @JsonProperty("page_no") Integer pageNo,
        @JsonProperty("bbox") List<BigDecimal> bbox,
        @JsonProperty("sheet_name") String sheetName,
        @JsonProperty("cell_range") String cellRange,
        @JsonProperty("node_path") String nodePath
    ) {
    }

    public record Asset(
        @JsonProperty("block_no") Integer blockNo,
        @JsonProperty("asset_type") String assetType,
        @JsonProperty("path") String path,
        @JsonProperty("mime_type") String mimeType,
        @JsonProperty("caption") String caption,
        @JsonProperty("confidence") BigDecimal confidence
    ) {
    }

    public record Quality(
        @JsonProperty("quality_score") BigDecimal qualityScore,
        @JsonProperty("unit") String unit,
        @JsonProperty("checked") Integer checked,
        @JsonProperty("warned") Integer warned,
        @JsonProperty("rule_ver") String ruleVer,
        @JsonProperty("checks") Checks checks,
        @JsonProperty("issues") List<Issue> issues
    ) {
    }

    public record Checks(
        @JsonProperty("schema") boolean schema,
        @JsonProperty("anchors") boolean anchors,
        @JsonProperty("links") boolean links
    ) {
    }

    public record Issue(
        @JsonProperty("issue_no") Integer issueNo,
        @JsonProperty("block_no") Integer blockNo,
        @JsonProperty("part_no") Integer partNo,
        @JsonProperty("rule_code") String ruleCode,
        @JsonProperty("severity") String severity,
        @JsonProperty("reason") String reason
    ) {
    }
}
