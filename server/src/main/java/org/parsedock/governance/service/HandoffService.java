package org.parsedock.governance.service;

import org.parsedock.common.error.ApiException;
import org.parsedock.governance.dto.HandoffRequest;
import org.parsedock.governance.dto.HandoffResponse;
import org.parsedock.result.dto.ResultDocumentResponse;
import org.parsedock.result.entity.AssetEntity;
import org.parsedock.result.service.ResultQueryService;
import org.parsedock.result.service.StoredObjectException;
import org.parsedock.result.service.StoredObjectReader;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
@Profile("!mock")
public class HandoffService {

    private final ResultQueryService queryService;
    private final StoredObjectReader storedObjectReader;

    public HandoffService(
        ResultQueryService queryService,
        StoredObjectReader storedObjectReader
    ) {
        this.queryService = queryService;
        this.storedObjectReader = storedObjectReader;
    }

    public HandoffResponse table(
        String userId,
        HandoffRequest request
    ) {
        return handoff(userId, request, "TABLE");
    }

    public HandoffResponse chart(
        String userId,
        HandoffRequest request
    ) {
        return handoff(userId, request, "IMAGE");
    }

    private HandoffResponse handoff(
        String userId,
        HandoffRequest request,
        String expectedType
    ) {
        ResultQueryService.RevisionContext context =
            queryService.loadContext(
                userId,
                request.getRequestNo(),
                request.getRevNo()
            );
        AssetEntity asset = context.assets().stream()
            .filter(item ->
                request.getBlockNo().equals(item.getBlockNo())
            )
            .findFirst()
            .orElseThrow(() -> new ApiException(
                HttpStatus.NOT_FOUND,
                "ASSET_NOT_FOUND",
                "指定版本的资产不存在",
                false
            ));
        if (!expectedType.equals(asset.getAssetType())) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "HANDOFF_TYPE_MISMATCH",
                expectedType.equals("TABLE")
                    ? "表格交接仅允许 TABLE 资产"
                    : "图表交接仅允许 IMAGE 资产",
                false
            );
        }

        ResultDocumentResponse.Block block =
            context.document().blocks().stream()
                .filter(item ->
                    request.getBlockNo().equals(item.blockNo())
                )
                .findFirst()
                .orElse(null);
        if (block == null
            || block.anchors() == null
            || block.anchors().isEmpty()) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "HANDOFF_ANCHOR_MISSING",
                "交接资产缺少来源锚点",
                false
            );
        }

        verifyAssetObject(request.getRequestNo(), asset);
        return new HandoffResponse(
            request.getRequestNo(),
            request.getRevNo(),
            request.getBlockNo(),
            asset.getAssetType(),
            "assets/" + asset.getFileName(),
            asset.getMimeType(),
            asset.getCaption(),
            asset.getConfidence(),
            context.revision().getSchemaVer(),
            List.copyOf(block.anchors()),
            "/v1/runs/"
                + request.getRequestNo()
                + "/revisions/"
                + request.getRevNo()
                + "/assets/"
                + request.getBlockNo()
        );
    }

    private void verifyAssetObject(
        String requestNo,
        AssetEntity asset
    ) {
        try {
            storedObjectReader.verifyPublished(
                asset.getObjectKey(),
                requestNo,
                asset.getSha256(),
                -1
            );
        } catch (StoredObjectException ex) {
            if (ex.getReason()
                == StoredObjectException.Reason.UNAVAILABLE) {
                throw new ApiException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "STORAGE_UNAVAILABLE",
                    "交接资产存储暂不可用",
                    true
                );
            }
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                ex.getReason() == StoredObjectException.Reason.INTEGRITY
                    ? "HANDOFF_ASSET_INTEGRITY_ERROR"
                    : "HANDOFF_ASSET_UNAVAILABLE",
                "交接资产文件不可用",
                false
            );
        }
    }
}
