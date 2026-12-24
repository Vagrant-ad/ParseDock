package org.parsedock.result.service;

import org.parsedock.common.error.ApiException;
import org.parsedock.common.preview.PreviewPolicy;
import org.parsedock.result.dto.ResultDownload;
import org.parsedock.result.dto.ResultDocumentResponse;
import org.parsedock.result.entity.AssetEntity;
import org.parsedock.result.entity.ContentBlockEntity;
import org.parsedock.result.entity.SourceAnchorEntity;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

@Service
@Profile("!mock")
public class ResultPreviewService {

    private static final Pattern CELL_RANGE =
        Pattern.compile("^[A-Z]+[1-9][0-9]*(?::[A-Z]+[1-9][0-9]*)?$");
    private static final Set<String> SAFE_IMAGE_MIME = Set.of(
        "image/png"
    );
    private static final Set<String> SAFE_TEXT_MIME = Set.of(
        "text/plain",
        "text/csv",
        "text/tab-separated-values",
        "text/markdown",
        "text/latex",
        "application/json",
        "application/x-latex"
    );

    private final ResultQueryService queryService;
    private final StoredObjectReader storedObjectReader;

    public ResultPreviewService(
        ResultQueryService queryService,
        StoredObjectReader storedObjectReader
    ) {
        this.queryService = queryService;
        this.storedObjectReader = storedObjectReader;
    }

    public ResultDownload preview(
        String userId,
        String requestNo,
        int revNo,
        Integer pageNo,
        String nodePath,
        String sheetName,
        String cellRange
    ) {
        PreviewTarget target = target(
            pageNo,
            nodePath,
            sheetName,
            cellRange
        );
        ResultQueryService.RevisionContext context =
            queryService.loadContext(userId, requestNo, revNo);

        return switch (target.mode()) {
            case PAGE -> pagePreview(context, target.pageNo());
            case NODE -> nodePreview(context, target.nodePath());
            case GRID -> gridPreview(
                context,
                target.sheetName(),
                target.cellRange()
            );
        };
    }

    private ResultDownload pagePreview(
        ResultQueryService.RevisionContext context,
        int pageNo
    ) {
        PublishedReportReader.PreviewFile preview =
            context.report().previews().stream()
                .filter(item -> PreviewPolicy.describe(item.path())
                    .map(descriptor ->
                        descriptor.pageNo() == pageNo
                    )
                    .orElse(false)
                )
                .findFirst()
                .orElse(null);
        boolean pageExists = preview != null || context.anchors().stream().anyMatch(
            anchor -> "PAGE".equals(anchor.getKind())
                && Integer.valueOf(pageNo).equals(anchor.getPageNo())
        );
        if (!pageExists) {
            throw previewNotFound();
        }
        if (preview != null) {
            PreviewPolicy.Descriptor descriptor =
                PreviewPolicy.describe(preview.path())
                    .orElseThrow(this::previewNotFound);
            StoredObjectReader.VerifiedObject verified =
                verifyPreviewObject(
                    preview,
                    context.job().getRequestNo()
                );
            return objectDownload(
                descriptor.fileName(),
                descriptor.mediaType(),
                verified.sizeBytes(),
                preview.objectKey(),
                context.job().getRequestNo()
            );
        }

        Set<Integer> blocks = new LinkedHashSet<>();
        for (SourceAnchorEntity anchor : context.anchors()) {
            if ("PAGE".equals(anchor.getKind())
                && Integer.valueOf(pageNo).equals(anchor.getPageNo())) {
                blocks.add(anchor.getBlockNo());
            }
        }
        return textDownload(
            "page-" + pageNo + ".txt",
            blockText(context, blocks)
        );
    }

    private ResultDownload nodePreview(
        ResultQueryService.RevisionContext context,
        String nodePath
    ) {
        Set<Integer> blocks = blockNumbers(
            context.anchors(),
            anchor -> "NODE".equals(anchor.getKind())
                && nodePath.equals(anchor.getNodePath())
        );
        if (blocks.isEmpty()) {
            throw previewNotFound();
        }
        if (blocks.size() == 1) {
            ResultDownload assetDownload = assetPreview(context, blocks);
            if (assetDownload != null) {
                return assetDownload;
            }
        }
        return textDownload(
            "node-preview.txt",
            blockText(context, blocks)
        );
    }

    private ResultDownload gridPreview(
        ResultQueryService.RevisionContext context,
        String sheetName,
        String cellRange
    ) {
        Set<Integer> blocks = blockNumbers(
            context.anchors(),
            anchor -> "GRID".equals(anchor.getKind())
                && sheetMatches(sheetName, anchor.getSheetName())
                && cellRange.equals(anchor.getCellRange())
        );
        if (blocks.isEmpty()) {
            throw previewNotFound();
        }

        ResultDownload assetDownload = assetPreview(context, blocks);
        if (assetDownload != null) {
            return assetDownload;
        }

        AssetEntity asset = context.assets().stream()
            .filter(item -> blocks.contains(item.getBlockNo()))
            .findFirst()
            .orElse(null);
        String text = blockText(context, blocks);
        if (asset != null
            && StringUtils.hasText(asset.getCaption())
            && !text.contains(asset.getCaption())) {
            text = asset.getCaption() + "\n\n" + text;
        }
        return textDownload("grid-preview.txt", text);
    }

    private ResultDownload assetPreview(
        ResultQueryService.RevisionContext context,
        Set<Integer> blocks
    ) {
        AssetEntity asset = context.assets().stream()
            .filter(item -> blocks.contains(item.getBlockNo()))
            .findFirst()
            .orElse(null);
        if (asset == null) {
            return null;
        }
        MediaType mediaType = previewAssetMediaType(asset.getMimeType());
        if (mediaType == null) {
            return null;
        }
        StoredObjectReader.VerifiedObject verified;
        try {
            verified = storedObjectReader.verifyPublished(
                asset.getObjectKey(),
                context.job().getRequestNo(),
                asset.getSha256(),
                -1
            );
        } catch (StoredObjectException ex) {
            throw mapStorageError(ex);
        }
        return objectDownload(
            asset.getFileName(),
            mediaType,
            verified.sizeBytes(),
            asset.getObjectKey(),
            context.job().getRequestNo()
        );
    }

    private StoredObjectReader.VerifiedObject verifyPreviewObject(
        PublishedReportReader.PreviewFile preview,
        String requestNo
    ) {
        try {
            return storedObjectReader.verifyPublished(
                preview.objectKey(),
                requestNo,
                preview.sha256(),
                preview.sizeBytes()
            );
        } catch (StoredObjectException ex) {
            throw mapStorageError(ex);
        }
    }

    private ResultDownload objectDownload(
        String fileName,
        MediaType mediaType,
        long sizeBytes,
        String objectKey,
        String requestNo
    ) {
        ResultDownload.BodyWriter writer = output ->
            storedObjectReader.writePublishedTo(
                objectKey,
                requestNo,
                output
            );
        return new ResultDownload(
            fileName,
            mediaType,
            sizeBytes,
            true,
            writer,
            null
        );
    }

    private ResultDownload textDownload(String fileName, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.UTF_8);
        return ResultDownload.bytes(
            fileName,
            new MediaType(
                "text",
                "plain",
                StandardCharsets.UTF_8
            ),
            true,
            bytes
        );
    }

    private String blockText(
        ResultQueryService.RevisionContext context,
        Set<Integer> blockNumbers
    ) {
        StringBuilder text = new StringBuilder();
        for (ContentBlockEntity block : context.blocks()) {
            if (!blockNumbers.contains(block.getBlockNo())
                || block.getBodyText() == null) {
                continue;
            }
            String body = formatBlockBody(context, block);
            if (body.isBlank()) {
                continue;
            }
            if (!text.isEmpty()) {
                text.append("\n\n");
            }
            text.append(body);
        }
        return text.toString();
    }

    private String formatBlockBody(
        ResultQueryService.RevisionContext context,
        ContentBlockEntity block
    ) {
        String raw = block.getBodyText();
        if (raw == null) {
            return "";
        }
        String trimmed = raw.trim();
        if (!trimmed.startsWith("[[asset:") || !trimmed.endsWith("]]")) {
            return raw;
        }
        AssetEntity asset = context.assets().stream()
            .filter(item -> block.getBlockNo().equals(item.getBlockNo()))
            .findFirst()
            .orElse(null);
        if (asset == null) {
            return raw;
        }
        String kindLabel = switch (asset.getAssetType()) {
            case "IMAGE" -> "图片资产";
            case "TABLE" -> "表格资产";
            case "FORMULA" -> "公式资产";
            default -> "资产";
        };
        if (StringUtils.hasText(asset.getCaption())) {
            return "[" + kindLabel + " #" + block.getBlockNo() + " · "
                + asset.getCaption().trim() + "]";
        }
        return "[" + kindLabel + " #" + block.getBlockNo() + " · "
            + asset.getFileName() + "]";
    }

    private Set<Integer> blockNumbers(
        List<SourceAnchorEntity> anchors,
        java.util.function.Predicate<SourceAnchorEntity> predicate
    ) {
        Set<Integer> blocks = new LinkedHashSet<>();
        for (SourceAnchorEntity anchor : anchors) {
            if (predicate.test(anchor)) {
                blocks.add(anchor.getBlockNo());
            }
        }
        return blocks;
    }

    private PreviewTarget target(
        Integer pageNo,
        String nodePath,
        String sheetName,
        String cellRange
    ) {
        boolean hasPage = pageNo != null;
        boolean hasNode = nodePath != null;
        boolean hasSheet = sheetName != null;
        boolean hasCell = cellRange != null;

        if (hasPage && !hasNode && !hasSheet && !hasCell
            && pageNo >= 1) {
            return new PreviewTarget(
                PreviewMode.PAGE,
                pageNo,
                null,
                null,
                null
            );
        }
        if (!hasPage && hasNode && !hasSheet && !hasCell
            && StringUtils.hasText(nodePath)) {
            return new PreviewTarget(
                PreviewMode.NODE,
                null,
                nodePath,
                null,
                null
            );
        }
        if (!hasPage && !hasNode && hasCell
            && (!hasSheet || StringUtils.hasText(sheetName))
            && StringUtils.hasText(cellRange)
            && CELL_RANGE.matcher(cellRange).matches()) {
            return new PreviewTarget(
                PreviewMode.GRID,
                null,
                null,
                sheetName,
                cellRange
            );
        }
        throw new ApiException(
            HttpStatus.BAD_REQUEST,
            "INVALID_PREVIEW_TARGET",
            "预览必须使用 page_no、node_path 或 cell_range（sheet_name 可选）三选一",
            false
        );
    }

    private boolean sheetMatches(
        String requested,
        String anchored
    ) {
        if (requested == null) {
            return !StringUtils.hasText(anchored);
        }
        return requested.equals(anchored);
    }

    private MediaType previewAssetMediaType(String raw) {
        if (raw == null) {
            return null;
        }
        try {
            MediaType parsed = MediaType.parseMediaType(raw);
            String base = (
                parsed.getType() + "/" + parsed.getSubtype()
            ).toLowerCase(Locale.ROOT);
            if (SAFE_IMAGE_MIME.contains(base)) {
                return parsed;
            }
            if (SAFE_TEXT_MIME.contains(base)) {
                return new MediaType(
                    parsed.getType(),
                    parsed.getSubtype(),
                    StandardCharsets.UTF_8
                );
            }
            return null;
        } catch (IllegalArgumentException ex) {
            return null;
        }
    }

    private ApiException mapStorageError(StoredObjectException ex) {
        return switch (ex.getReason()) {
            case MISSING -> previewNotFound();
            case UNAVAILABLE -> new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "STORAGE_UNAVAILABLE",
                "预览存储暂不可用",
                true
            );
            case INTEGRITY -> new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "PREVIEW_INTEGRITY_ERROR",
                "预览文件完整性校验失败",
                false
            );
        };
    }

    private ApiException previewNotFound() {
        return new ApiException(
            HttpStatus.NOT_FOUND,
            "PREVIEW_NOT_FOUND",
            "指定位置的安全预览不存在",
            false
        );
    }

    private enum PreviewMode {
        PAGE,
        NODE,
        GRID
    }

    private record PreviewTarget(
        PreviewMode mode,
        Integer pageNo,
        String nodePath,
        String sheetName,
        String cellRange
    ) {
    }
}
