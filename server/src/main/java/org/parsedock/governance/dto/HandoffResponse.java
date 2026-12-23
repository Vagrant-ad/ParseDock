package org.parsedock.governance.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import org.parsedock.result.dto.ResultDocumentResponse;

import java.math.BigDecimal;
import java.util.List;

public record HandoffResponse(
    @JsonProperty("request_no") String requestNo,
    @JsonProperty("rev_no") int revNo,
    @JsonProperty("block_no") int blockNo,
    @JsonProperty("asset_type") String assetType,
    String path,
    @JsonProperty("mime_type") String mimeType,
    String caption,
    BigDecimal confidence,
    @JsonProperty("schema_ver") String schemaVer,
    List<ResultDocumentResponse.Anchor> anchors,
    String download
) {
}
