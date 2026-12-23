package org.parsedock.result.service;

import org.parsedock.common.error.ApiException;
import org.parsedock.result.entity.AssetEntity;
import org.parsedock.result.entity.ContentBlockEntity;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Component
@Profile("!mock")
public class MarkdownBodyRenderer {

    public String render(
        List<ContentBlockEntity> blocks,
        List<AssetEntity> assets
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
                    assetsByBlock.get(block.getBlockNo())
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
        AssetEntity asset
    ) {
        String text = normalize(block.getBodyText());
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
        if ("image".equals(block.getBlockType())) {
            return "![" + escapedCaption + "](" + target + ")";
        }
        return "[" + escapedCaption + "](" + target + ")";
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
