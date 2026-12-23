package org.parsedock.result.controller;

import jakarta.validation.constraints.Min;
import org.parsedock.common.api.PageResponse;
import org.parsedock.result.dto.LocationResponse;
import org.parsedock.result.dto.ResultDocumentResponse;
import org.parsedock.result.dto.ResultDownload;
import org.parsedock.result.dto.RevisionResponse;
import org.parsedock.result.service.ResultAssetService;
import org.parsedock.result.service.ResultExportService;
import org.parsedock.result.service.ResultPreviewService;
import org.parsedock.result.service.ResultQueryService;
import org.parsedock.security.AppUserPrincipal;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.nio.charset.StandardCharsets;

@Validated
@RestController
@RequestMapping("/v1/runs")
@Profile("!mock")
public class ResultController {

    private final ResultQueryService queryService;
    private final ResultAssetService assetService;
    private final ResultPreviewService previewService;
    private final ResultExportService exportService;

    public ResultController(
        ResultQueryService queryService,
        ResultAssetService assetService,
        ResultPreviewService previewService,
        ResultExportService exportService
    ) {
        this.queryService = queryService;
        this.assetService = assetService;
        this.previewService = previewService;
        this.exportService = exportService;
    }

    @GetMapping("/{r}/revisions")
    public PageResponse<RevisionResponse> revisions(
        @PathVariable("r") String requestNo,
        @RequestParam(name = "page", defaultValue = "1") int page,
        @RequestParam(name = "size", defaultValue = "20") int size,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return queryService.revisions(
            principal.userId(),
            requestNo,
            page,
            size
        );
    }

    @GetMapping("/{r}/revisions/{v}")
    public ResultDocumentResponse result(
        @PathVariable("r") String requestNo,
        @PathVariable("v") @Min(1) int revNo,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return queryService.result(
            principal.userId(),
            requestNo,
            revNo
        );
    }

    @GetMapping("/{r}/revisions/{v}/preview")
    public ResponseEntity<StreamingResponseBody> preview(
        @PathVariable("r") String requestNo,
        @PathVariable("v") @Min(1) int revNo,
        @RequestParam(name = "page_no", required = false)
        Integer pageNo,
        @RequestParam(name = "node_path", required = false)
        String nodePath,
        @RequestParam(name = "sheet_name", required = false)
        String sheetName,
        @RequestParam(name = "cell_range", required = false)
        String cellRange,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return binary(previewService.preview(
            principal.userId(),
            requestNo,
            revNo,
            pageNo,
            nodePath,
            sheetName,
            cellRange
        ));
    }

    @GetMapping("/{r}/revisions/{v}/assets/{b}")
    public ResponseEntity<StreamingResponseBody> asset(
        @PathVariable("r") String requestNo,
        @PathVariable("v") @Min(1) int revNo,
        @PathVariable("b") @Min(1) int blockNo,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return binary(assetService.download(
            principal.userId(),
            requestNo,
            revNo,
            blockNo
        ));
    }

    @GetMapping("/{r}/revisions/{v}/quality")
    public ResultDocumentResponse.Quality quality(
        @PathVariable("r") String requestNo,
        @PathVariable("v") @Min(1) int revNo,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return queryService.quality(
            principal.userId(),
            requestNo,
            revNo
        );
    }

    @GetMapping("/{r}/revisions/{v}/export")
    public ResponseEntity<StreamingResponseBody> export(
        @PathVariable("r") String requestNo,
        @PathVariable("v") @Min(1) int revNo,
        @RequestParam("part") String part,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return binary(exportService.export(
            principal.userId(),
            requestNo,
            revNo,
            part
        ));
    }

    @GetMapping("/{r}/location")
    public LocationResponse location(
        @PathVariable("r") String requestNo,
        @RequestParam(name = "rev_no", required = false)
        Integer revNo,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return queryService.location(
            principal,
            requestNo,
            revNo
        );
    }

    private ResponseEntity<StreamingResponseBody> binary(
        ResultDownload download
    ) {
        StreamingResponseBody body = output -> {
            try {
                download.writer().writeTo(output);
            } finally {
                download.cleanup();
            }
        };

        ContentDisposition disposition = (
                download.inline()
                    ? ContentDisposition.inline()
                    : ContentDisposition.attachment()
            )
            .filename(
                download.fileName(),
                StandardCharsets.UTF_8
            )
            .build();

        ResponseEntity.BodyBuilder builder = ResponseEntity.ok()
            .contentType(download.mediaType())
            .header(
                HttpHeaders.CONTENT_DISPOSITION,
                disposition.toString()
            )
            .header("X-Content-Type-Options", "nosniff")
            .header(
                HttpHeaders.CACHE_CONTROL,
                "private, no-store"
            );
        if (download.contentLength() >= 0) {
            builder.contentLength(download.contentLength());
        }
        return builder.body(body);
    }
}
