package org.parsedock.result.service;

import org.parsedock.common.error.ApiException;
import org.parsedock.result.entity.AssetEntity;
import org.parsedock.result.entity.ContentBlockEntity;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Component
@Profile("!mock")
public class MarkdownBodyRenderer {

    private static final int MAX_INLINE_TABLE_ROWS = 500;

    public String render(
        List<ContentBlockEntity> blocks,
        List<AssetEntity> assets
    ) {
        return render(blocks, assets, Map.of());
    }

    public String render(
        List<ContentBlockEntity> blocks,
        List<AssetEntity> assets,
        Map<Integer, byte[]> assetBytesByBlock
    ) {
        Map<Integer, AssetEntity> assetsByBlock = new HashMap<>();
        for (AssetEntity asset : assets) {
            assetsByBlock.put(asset.getBlockNo(), asset);
        }

        StringBuilder output = new StringBuilder();
        for (ContentBlockEntity block : blocks) {
            String rendered = switch (block.getBlockType()) {
                case "heading" -> heading(block);
                case "list" -> list(block.getBodyText());
                case "code" -> code(block.getBodyText());
                case "image", "table", "formula" -> asset(
                    block,
                    assetsByBlock.get(block.getBlockNo()),
                    assetBytesByBlock.get(block.getBlockNo())
                );
                default -> normalize(block.getBodyText());
            };
            if (!StringUtils.hasText(rendered)) {
                continue;
            }
            if (!output.isEmpty()) {
                output.append("\n\n");
            }
            output.append(rendered);
        }
        if (!output.isEmpty()) {
            output.append('\n');
        }
        return output.toString();
    }

    private String heading(ContentBlockEntity block) {
        int level = block.getHeadingLevel() == null
            ? 1
            : Math.max(1, Math.min(6, block.getHeadingLevel()));
        String text = normalize(block.getBodyText()).replace('\n', ' ');
        return "#".repeat(level) + " " + text;
    }

    private String list(String raw) {
        String text = normalize(raw);
        String[] lines = text.split("\n", -1);
        StringBuilder result = new StringBuilder();
        for (int index = 0; index < lines.length; index++) {
            if (index > 0) {
                result.append('\n');
            }
            result.append(index == 0 ? "- " : "  ")
                .append(lines[index]);
        }
        return result.toString();
    }

    private String code(String raw) {
        String text = normalize(raw);
        int fenceLength = Math.max(3, maxBacktickRun(text) + 1);
        String fence = "`".repeat(fenceLength);
        return fence + "\n" + text + "\n" + fence;
    }

    private String asset(
        ContentBlockEntity block,
        AssetEntity asset,
        byte[] rawBytes
    ) {
        if (asset == null) {
            throw new ApiException(
                HttpStatus.SERVICE_UNAVAILABLE,
                "RESULT_DATA_INVALID",
                "版本内容块缺少对应资产",
                false
            );
        }
        String caption = StringUtils.hasText(asset.getCaption())
            ? asset.getCaption()
            : asset.getFileName();
        String escapedCaption = escapeLabel(caption);
        String target = "assets/" + asset.getFileName();
        String mime = baseMime(asset.getMimeType());

        if ("image".equals(block.getBlockType())) {
            return "![" + escapedCaption + "](" + target + ")";
        }

        if ("table".equals(block.getBlockType()) && rawBytes != null && rawBytes.length > 0) {
            String markdownTable = renderDelimitedTable(rawBytes, mime, asset.getFileName());
            if (StringUtils.hasText(markdownTable)) {
                return markdownTable + "\n\n[" + escapedCaption + "](" + target + ")";
            }
        }

        if ("formula".equals(block.getBlockType())) {
            if (isImageMime(mime)) {
                return "![" + escapedCaption + "](" + target + ")";
            }
            if (isLatexMime(mime, asset.getFileName()) && rawBytes != null && rawBytes.length > 0) {
                String latex = normalize(new String(rawBytes, StandardCharsets.UTF_8)).trim();
                if (!latex.isEmpty()) {
                    return "$$\n" + latex + "\n$$\n\n[" + escapedCaption + "](" + target + ")";
                }
            }
        }

        return "[" + escapedCaption + "](" + target + ")";
    }

    private String renderDelimitedTable(byte[] bytes, String mime, String fileName) {
        char delimiter;
        String lowerName = fileName == null ? "" : fileName.toLowerCase(Locale.ROOT);
        if ("text/tab-separated-values".equals(mime) || lowerName.endsWith(".tsv")) {
            delimiter = '\t';
        } else if ("text/csv".equals(mime) || lowerName.endsWith(".csv")) {
            delimiter = ',';
        } else {
            return null;
        }

        String text = new String(bytes, StandardCharsets.UTF_8);
        if (!text.isEmpty() && text.charAt(0) == '\uFEFF') {
            text = text.substring(1);
        }
        List<List<String>> rows = parseDelimited(text, delimiter, MAX_INLINE_TABLE_ROWS + 1);
        if (rows.isEmpty()) {
            return null;
        }
        int cols = 0;
        for (List<String> row : rows) {
            if (row.size() > cols) {
                cols = row.size();
            }
        }
        if (cols == 0) {
            return null;
        }

        boolean truncated = rows.size() > MAX_INLINE_TABLE_ROWS;
        int limit = Math.min(rows.size(), MAX_INLINE_TABLE_ROWS);
        StringBuilder sb = new StringBuilder();
        appendTableRow(sb, rows.get(0), cols);
        sb.append('\n');
        sb.append('|');
        for (int c = 0; c < cols; c++) {
            sb.append(" --- |");
        }
        for (int r = 1; r < limit; r++) {
            sb.append('\n');
            appendTableRow(sb, rows.get(r), cols);
        }
        if (truncated) {
            sb.append("\n\n> 表格行数较多，此处仅内联展示前 ")
                .append(MAX_INLINE_TABLE_ROWS)
                .append(" 行，完整数据请查看下方 CSV 文件。");
        }
        return sb.toString();
    }

    private void appendTableRow(StringBuilder sb, List<String> row, int cols) {
        sb.append('|');
        for (int c = 0; c < cols; c++) {
            String cell = c < row.size() ? row.get(c) : "";
            String escaped = normalize(cell)
                .trim()
                .replace("|", "\\|")
                .replace("\n", "<br>");
            sb.append(' ').append(escaped).append(" |");
        }
    }

    private List<List<String>> parseDelimited(String source, char delimiter, int maxRows) {
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder field = new StringBuilder();
        boolean inQuotes = false;
        int len = source.length();
        for (int i = 0; i < len; i++) {
            char ch = source.charAt(i);
            if (inQuotes) {
                if (ch == '"') {
                    if (i + 1 < len && source.charAt(i + 1) == '"') {
                        field.append('"');
                        i++;
                    } else {
                        inQuotes = false;
                    }
                } else {
                    field.append(ch);
                }
                continue;
            }
            if (ch == '"' && field.isEmpty()) {
                inQuotes = true;
            } else if (ch == delimiter) {
                row.add(field.toString());
                field.setLength(0);
            } else if (ch == '\r' || ch == '\n') {
                if (ch == '\r' && i + 1 < len && source.charAt(i + 1) == '\n') {
                    i++;
                }
                row.add(field.toString());
                rows.add(row);
                if (rows.size() >= maxRows) {
                    return rows;
                }
                row = new ArrayList<>();
                field.setLength(0);
            } else {
                field.append(ch);
            }
        }
        if (!field.isEmpty() || !row.isEmpty()) {
            row.add(field.toString());
            rows.add(row);
        }
        while (!rows.isEmpty() && rows.get(rows.size() - 1).stream().allMatch(String::isEmpty)) {
            rows.remove(rows.size() - 1);
        }
        return rows;
    }

    private String baseMime(String raw) {
        if (raw == null) {
            return "";
        }
        int semicolon = raw.indexOf(';');
        String base = semicolon >= 0 ? raw.substring(0, semicolon) : raw;
        return base.trim().toLowerCase(Locale.ROOT);
    }

    private boolean isImageMime(String mime) {
        return "image/png".equals(mime)
            || "image/jpeg".equals(mime)
            || "image/webp".equals(mime)
            || "image/gif".equals(mime);
    }

    private boolean isLatexMime(String mime, String fileName) {
        String lowerName = fileName == null ? "" : fileName.toLowerCase(Locale.ROOT);
        return "text/latex".equals(mime)
            || "application/x-latex".equals(mime)
            || lowerName.endsWith(".tex");
    }

    private int maxBacktickRun(String text) {
        int maximum = 0;
        int current = 0;
        for (int index = 0; index < text.length(); index++) {
            if (text.charAt(index) == '`') {
                current++;
                maximum = Math.max(maximum, current);
            } else {
                current = 0;
            }
        }
        return maximum;
    }

    private String escapeLabel(String value) {
        return normalize(value)
            .replace("\\", "\\\\")
            .replace("[", "\\[")
            .replace("]", "\\]")
            .replace("\n", " ");
    }

    private String normalize(String value) {
        if (value == null) {
            return "";
        }
        return value.replace("\r\n", "\n").replace('\r', '\n');
    }
}
