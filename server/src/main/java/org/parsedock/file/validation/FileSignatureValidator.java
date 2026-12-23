package org.parsedock.file.validation;

import org.parsedock.common.error.ApiException;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

@Component
@Profile("!mock")
public class FileSignatureValidator {

    private static final Set<String> SUPPORTED = Set.of(
        "PDF", "DOCX", "DOC", "PPTX", "PPT", "XLSX", "XLS",
        "CSV", "HTML", "TXT", "MD",
        "PNG", "JPEG", "TIFF", "BMP", "WEBP"
    );
    private static final Set<String> TEXT_FORMATS =
        Set.of("CSV", "HTML", "TXT", "MD");
    private static final Set<String> OOXML_FORMATS =
        Set.of("DOCX", "XLSX", "PPTX");
    private static final Set<String> OLE_FORMATS =
        Set.of("DOC", "XLS", "PPT");

    private static final long MAX_ZIP_TOTAL_BYTES = 200L * 1024 * 1024;
    private static final int MAX_RELS_BYTES = 1024 * 1024;
    private static final Pattern EXTERNAL_RELATIONSHIP = Pattern.compile(
        "TargetMode\\s*=\\s*[\"']External[\"']",
        Pattern.CASE_INSENSITIVE
    );

    public String validate(Path file, String rawFormatCode) {
        String formatCode = normalizeFormat(rawFormatCode);
        if (!SUPPORTED.contains(formatCode)) {
            throw invalidFormat();
        }

        byte[] prefix = readPrefix(file, 1024);

        boolean valid = switch (formatCode) {
            case "PDF" -> contains(prefix, "%PDF-".getBytes(StandardCharsets.US_ASCII));
            case "DOCX", "XLSX", "PPTX" -> isZip(prefix);
            case "DOC", "XLS", "PPT" -> isOle(prefix);
            case "PNG" -> startsWith(prefix, new byte[]{
                (byte) 0x89, 0x50, 0x4E, 0x47,
                0x0D, 0x0A, 0x1A, 0x0A
            });
            case "JPEG" -> startsWith(prefix, new byte[]{
                (byte) 0xFF, (byte) 0xD8, (byte) 0xFF
            });
            case "TIFF" -> startsWith(prefix, new byte[]{0x49, 0x49, 0x2A, 0x00})
                || startsWith(prefix, new byte[]{0x4D, 0x4D, 0x00, 0x2A});
            case "BMP" -> startsWith(prefix, new byte[]{0x42, 0x4D});
            case "WEBP" -> prefix.length >= 12
                && startsWith(prefix, "RIFF".getBytes(StandardCharsets.US_ASCII))
                && prefix[8] == 'W' && prefix[9] == 'E'
                && prefix[10] == 'B' && prefix[11] == 'P';
            case "CSV", "HTML", "TXT", "MD" -> true;
            default -> false;
        };

        if (!valid) {
            throw invalidFormat();
        }

        if (TEXT_FORMATS.contains(formatCode)) {
            validateText(file);
        } else if (OOXML_FORMATS.contains(formatCode)) {
            validateOoxml(file, formatCode);
        }

        return formatCode;
    }

    private void validateText(Path file) {
        byte[] prefix = readPrefix(file, 64 * 1024);
        for (byte value : prefix) {
            if (value == 0) {
                throw new ApiException(
                    HttpStatus.UNPROCESSABLE_ENTITY,
                    "FILE_UNREADABLE",
                    "文本文件包含不可读内容",
                    false
                );
            }
        }
    }

    private void validateOoxml(Path file, String formatCode) {
        try (ZipFile zip = new ZipFile(file.toFile())) {
            List<String> names = new ArrayList<>();
            long totalDeclaredSize = 0;

            Enumeration<? extends ZipEntry> entries = zip.entries();
            while (entries.hasMoreElements()) {
                ZipEntry entry = entries.nextElement();
                String name = entry.getName();
                String lower = name.toLowerCase(Locale.ROOT);

                if (unsafeEntry(name)) {
                    throw unsafe("文档包含非法内部路径");
                }
                if (lower.contains("vbaproject.bin") || lower.endsWith("vbadata.xml")) {
                    throw unsafe("不允许上传宏文档");
                }

                long size = Math.max(0, entry.getSize());
                totalDeclaredSize += size;
                if (totalDeclaredSize > MAX_ZIP_TOTAL_BYTES) {
                    throw new ApiException(
                        HttpStatus.PAYLOAD_TOO_LARGE,
                        "PAYLOAD_TOO_LARGE",
                        "文档解压后体积过大",
                        false
                    );
                }

                if (lower.endsWith(".rels")) {
                    validateRelationships(zip, entry);
                }
                names.add(lower);
            }

            String required = switch (formatCode) {
                case "DOCX" -> "word/document.xml";
                case "XLSX" -> "xl/workbook.xml";
                case "PPTX" -> "ppt/presentation.xml";
                default -> "";
            };

            if (!names.contains(required)) {
                throw invalidFormat();
            }
        } catch (IOException ex) {
            throw invalidFormat();
        }
    }

    private void validateRelationships(ZipFile zip, ZipEntry entry)
        throws IOException {
        try (InputStream input = zip.getInputStream(entry)) {
            byte[] bytes = input.readNBytes(MAX_RELS_BYTES + 1);
            if (bytes.length > MAX_RELS_BYTES) {
                throw unsafe("文档关系文件过大");
            }

            String content = new String(bytes, StandardCharsets.UTF_8);
            if (EXTERNAL_RELATIONSHIP.matcher(content).find()) {
                throw unsafe("文档包含外部资源引用");
            }
        }
    }

    private boolean unsafeEntry(String name) {
        if (name.startsWith("/") || name.startsWith("\\")) {
            return true;
        }
        for (String part : name.replace('\\', '/').split("/")) {
            if ("..".equals(part)) {
                return true;
            }
        }
        return false;
    }

    private String normalizeFormat(String rawFormatCode) {
        if (rawFormatCode == null) {
            return "";
        }
        String value = rawFormatCode.trim().toUpperCase(Locale.ROOT);
        return switch (value) {
            case "JPG" -> "JPEG";
            case "MARKDOWN" -> "MD";
            case "HTM" -> "HTML";
            default -> value;
        };
    }

    private byte[] readPrefix(Path file, int maxBytes) {
        try (InputStream input = Files.newInputStream(file)) {
            return input.readNBytes(maxBytes);
        } catch (IOException ex) {
            throw new ApiException(
                HttpStatus.UNPROCESSABLE_ENTITY,
                "FILE_UNREADABLE",
                "文件内容不可读取",
                false
            );
        }
    }

    private boolean isZip(byte[] bytes) {
        return startsWith(bytes, new byte[]{0x50, 0x4B, 0x03, 0x04})
            || startsWith(bytes, new byte[]{0x50, 0x4B, 0x05, 0x06})
            || startsWith(bytes, new byte[]{0x50, 0x4B, 0x07, 0x08});
    }

    private boolean isOle(byte[] bytes) {
        return startsWith(bytes, new byte[]{
            (byte) 0xD0, (byte) 0xCF, 0x11, (byte) 0xE0,
            (byte) 0xA1, (byte) 0xB1, 0x1A, (byte) 0xE1
        });
    }

    private boolean startsWith(byte[] source, byte[] prefix) {
        if (source.length < prefix.length) {
            return false;
        }
        for (int i = 0; i < prefix.length; i++) {
            if (source[i] != prefix[i]) {
                return false;
            }
        }
        return true;
    }

    private boolean contains(byte[] source, byte[] target) {
        outer:
        for (int i = 0; i <= source.length - target.length; i++) {
            for (int j = 0; j < target.length; j++) {
                if (source[i + j] != target[j]) {
                    continue outer;
                }
            }
            return true;
        }
        return false;
    }

    private ApiException invalidFormat() {
        return new ApiException(
            HttpStatus.UNSUPPORTED_MEDIA_TYPE,
            "UNSUPPORTED_FORMAT",
            "文件签名与探测格式不一致或格式不受支持",
            false
        );
    }

    private ApiException unsafe(String message) {
        return new ApiException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            "UNSAFE_DOCUMENT",
            message,
            false
        );
    }
}
