package org.parsedock.common.preview;

import org.springframework.http.MediaType;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class PreviewPolicy {

    private static final Pattern PREVIEW_PATH = Pattern.compile(
        "^previews/"
            + "((?i:[1-9][0-9]*|page-[1-9][0-9]*|"
            + "page_[1-9][0-9]*|p[1-9][0-9]*))\\."
            + "(?i:(png|txt))$"
    );

    private PreviewPolicy() {
    }

    public static boolean allowsPath(String path) {
        return path != null && PREVIEW_PATH.matcher(path).matches();
    }

    public static Optional<Descriptor> describe(String path) {
        if (path == null) {
            return Optional.empty();
        }
        Matcher matcher = PREVIEW_PATH.matcher(path);
        if (!matcher.matches()) {
            return Optional.empty();
        }
        try {
            int pageNo = pageNumber(matcher.group(1));
            String extension = matcher.group(2).toLowerCase(Locale.ROOT);
            MediaType mediaType = "png".equals(extension)
                ? MediaType.IMAGE_PNG
                : new MediaType(
                    "text",
                    "plain",
                    StandardCharsets.UTF_8
                );
            String fileName = path.substring(
                path.lastIndexOf('/') + 1
            );
            return Optional.of(
                new Descriptor(path, pageNo, fileName, mediaType)
            );
        } catch (NumberFormatException ex) {
            return Optional.empty();
        }
    }

    private static int pageNumber(String rawStem) {
        String stem = rawStem.toLowerCase(Locale.ROOT);
        String number;
        if (stem.startsWith("page-") || stem.startsWith("page_")) {
            number = stem.substring(5);
        } else if (stem.startsWith("p")) {
            number = stem.substring(1);
        } else {
            number = stem;
        }
        int value = Integer.parseInt(number);
        if (value <= 0) {
            throw new NumberFormatException();
        }
        return value;
    }

    public record Descriptor(
        String path,
        int pageNo,
        String fileName,
        MediaType mediaType
    ) {
    }
}
