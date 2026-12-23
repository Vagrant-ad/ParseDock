package org.parsedock.file.controller;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Pattern;
import org.parsedock.common.api.PageResponse;
import org.parsedock.file.dto.ArchiveRequest;
import org.parsedock.file.dto.ArchiveResponse;
import org.parsedock.file.dto.FileDownload;
import org.parsedock.file.dto.FileInfoResponse;
import org.parsedock.file.service.FileService;
import org.parsedock.security.AppUserPrincipal;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;

@Validated
@RestController
@RequestMapping("/v1/files")
@Profile("!mock")
public class FileController {

    private final FileService fileService;

    public FileController(FileService fileService) {
        this.fileService = fileService;
    }

    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @ResponseStatus(HttpStatus.CREATED)
    public FileInfoResponse upload(
        @RequestPart("file") MultipartFile file,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return fileService.upload(principal.userId(), file);
    }

    @GetMapping
    public PageResponse<FileInfoResponse> list(
        @RequestParam(name = "archived", required = false)
        Boolean archived,
        @RequestParam(name = "page", defaultValue = "1")
        int page,
        @RequestParam(name = "size", defaultValue = "20")
        int size,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return fileService.list(
            principal.userId(),
            archived,
            page,
            size
        );
    }

    @GetMapping("/{id}/original")
    public ResponseEntity<StreamingResponseBody> original(
        @PathVariable("id")
        @Pattern(regexp = "^[1-9][0-9]*$")
        String fileId,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        FileDownload download = fileService.openOriginal(
            principal.userId(),
            Long.parseLong(fileId)
        );

        StreamingResponseBody body = output -> {
            try (InputStream input = download.inputStream()) {
                input.transferTo(output);
            }
        };

        ContentDisposition disposition = ContentDisposition.attachment()
            .filename(download.fileName(), StandardCharsets.UTF_8)
            .build();

        return ResponseEntity.ok()
            .contentType(MediaType.APPLICATION_OCTET_STREAM)
            .contentLength(download.sizeBytes())
            .header(
                HttpHeaders.CONTENT_DISPOSITION,
                disposition.toString()
            )
            .body(body);
    }

    @PatchMapping("/{id}")
    public ArchiveResponse setArchived(
        @PathVariable("id")
        @Pattern(regexp = "^[1-9][0-9]*$")
        String fileId,
        @Valid @RequestBody ArchiveRequest request,
        @AuthenticationPrincipal AppUserPrincipal principal
    ) {
        return fileService.setArchived(
            principal.userId(),
            Long.parseLong(fileId),
            Boolean.TRUE.equals(request.archived())
        );
    }
}
