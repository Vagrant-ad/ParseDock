package org.parsedock.mock;

import jakarta.servlet.http.HttpSession;
import org.parsedock.common.api.PageResponse;
import org.parsedock.common.error.ApiException;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/v1")
@Profile("mock")
public class MockFileController {

    private final MockFileStore mockFileStore;
    private final MockSession mockSession;

    public MockFileController(
        MockFileStore mockFileStore,
        MockSession mockSession
    ) {
        this.mockFileStore = mockFileStore;
        this.mockSession = mockSession;
    }

    @PostMapping(
        value = "/files",
        consumes = MediaType.MULTIPART_FORM_DATA_VALUE
    )
    @ResponseStatus(HttpStatus.CREATED)
    public FileInfoResponse upload(
        @RequestPart("file") MultipartFile file,
        HttpSession session
    ) {
        UserResponse user = mockSession.requireUser(session);

        if (file.isEmpty()) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "EMPTY_FILE",
                "上传文件内容为空",
                false
            );
        }

        return mockFileStore.storeFile(
            user.userId(),
            file.getOriginalFilename(),
            file.getSize()
        );
    }

    @GetMapping("/files")
    public PageResponse<FileInfoResponse> files(
        @RequestParam(name = "archived", required = false)
        Boolean archived,
        @RequestParam(name = "page", defaultValue = "1")
        int page,
        @RequestParam(name = "size", defaultValue = "20")
        int size,
        HttpSession session
    ) {
        UserResponse user = mockSession.requireUser(session);
        return mockFileStore.listFiles(
            user.userId(),
            archived,
            page,
            size
        );
    }
}
