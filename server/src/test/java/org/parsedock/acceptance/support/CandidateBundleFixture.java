package org.parsedock.acceptance.support;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.integration.AgentStep;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * E 验收 JUnit 用的最小合法候选包构造器。
 *
 * 不依赖 A/D 的 Python Agent，直接在测试里构造符合 B 的 CandidateBundleReader /
 * CandidateBundleValidator 规则的 TXT 候选包（可选带一张图片资产），用于验证
 * M6 发布、M7 结果查询、M8 恢复等真实后端链路。
 */
public final class CandidateBundleFixture {

    private static final Instant STEP_STARTED_AT = Instant.parse("2026-12-23T10:00:00Z");
    private static final Instant STEP_ENDED_AT = Instant.parse("2026-12-23T10:00:00.100Z");
    private static final byte[] PNG_BYTES = new byte[] {
        (byte) 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52
    };

    private CandidateBundleFixture() {
    }

    public record Bundle(
        byte[] zipBytes,
        List<AgentStep> steps,
        byte[] assetBytes
    ) {
    }

    public static Bundle simpleTxt(
        ObjectMapper objectMapper,
        String requestNo,
        String parserVer,
        String apiVer,
        String paragraphText
    ) {
        return build(objectMapper, requestNo, parserVer, apiVer, paragraphText, false, false);
    }

    public static Bundle txtWithImage(
        ObjectMapper objectMapper,
        String requestNo,
        String parserVer,
        String apiVer,
        String paragraphText
    ) {
        return build(objectMapper, requestNo, parserVer, apiVer, paragraphText, true, false);
    }

    public static Bundle txtWithImageAndWarning(
        ObjectMapper objectMapper,
        String requestNo,
        String parserVer,
        String apiVer,
        String paragraphText
    ) {
        return build(objectMapper, requestNo, parserVer, apiVer, paragraphText, true, true);
    }

    private static Bundle build(
        ObjectMapper objectMapper,
        String requestNo,
        String parserVer,
        String apiVer,
        String paragraphText,
        boolean withImage,
        boolean withWarning
    ) {
        AgentStep step = new AgentStep(
            1,
            1,
            "txt_parse",
            "OK",
            null,
            null,
            "ok",
            false,
            "LLM_LOCAL",
            STEP_STARTED_AT,
            STEP_ENDED_AT
        );
        List<AgentStep> steps = List.of(step);

        List<Map<String, Object>> blocks = new ArrayList<>();
        blocks.add(block(
            1,
            1,
            "heading",
            null,
            1,
            "测试标题",
            new BigDecimal("0.99"),
            List.of(nodeAnchor(1, "/document/h1[1]"))
        ));
        blocks.add(block(
            2,
            2,
            "paragraph",
            null,
            null,
            paragraphText,
            new BigDecimal("0.98"),
            List.of(nodeAnchor(1, "/document/p[1]"))
        ));

        List<Map<String, Object>> assets = new ArrayList<>();
        if (withImage) {
            blocks.add(block(
                3,
                3,
                "image",
                null,
                null,
                "[[asset:3]]",
                new BigDecimal("0.97"),
                List.of(nodeAnchor(1, "/document/figure[1]"))
            ));
            Map<String, Object> asset = new LinkedHashMap<>();
            asset.put("block_no", 3);
            asset.put("asset_type", "IMAGE");
            asset.put("path", "assets/img1.png");
            asset.put("mime_type", "image/png");
            asset.put("caption", "测试图片");
            asset.put("confidence", new BigDecimal("0.97"));
            assets.add(asset);
        }

        int checked = blocks.size();
        int warned = withWarning ? 1 : 0;
        BigDecimal score = withWarning
            ? BigDecimal.valueOf(checked - warned)
                .divide(BigDecimal.valueOf(checked), 4, RoundingMode.HALF_UP)
            : new BigDecimal("1.0000");
        List<Map<String, Object>> issues = new ArrayList<>();
        if (withWarning) {
            Map<String, Object> issue = new LinkedHashMap<>();
            issue.put("issue_no", 1);
            issue.put("block_no", 2);
            issue.put("part_no", 1);
            issue.put("rule_code", "TXT_ANCHOR_LOW_CONF");
            issue.put("severity", "WARN");
            issue.put("reason", "块置信度偏低");
            issues.add(issue);
        }

        Map<String, Object> quality = new LinkedHashMap<>();
        quality.put("quality_score", score);
        quality.put("unit", "block");
        quality.put("checked", checked);
        quality.put("warned", warned);
        quality.put("rule_ver", "1");
        quality.put("checks", Map.of(
            "schema", true,
            "anchors", true,
            "links", true
        ));
        quality.put("issues", issues);

        Map<String, Object> candidate = new LinkedHashMap<>();
        candidate.put("request_no", requestNo);
        candidate.put("schema_ver", apiVer);
        candidate.put("blocks", blocks);
        candidate.put("assets", assets);
        candidate.put("quality", quality);

        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("snapshot_ver", "1");
        snapshot.put("request_no", requestNo);
        snapshot.put("schema_ver", apiVer);
        snapshot.put("parser_ver", parserVer);
        snapshot.put("template_ver", "1");
        snapshot.put("rule_ver", "1");
        snapshot.put("step", step);
        snapshot.put("document_before", 1);
        snapshot.put("document_after", 1);
        snapshot.put("input", null);

        Map<String, byte[]> entries = new LinkedHashMap<>();
        putJson(entries, "candidate.json", candidate, objectMapper);
        putJson(entries, "steps.json", steps, objectMapper);
        putJson(entries, "snapshots/000001.json", snapshot, objectMapper);
        putJson(entries, "snapshots/documents/1/candidate.json", candidate, objectMapper);
        if (withImage) {
            entries.put("assets/img1.png", PNG_BYTES);
            entries.put("snapshots/documents/1/assets/img1.png", PNG_BYTES);
        }

        Map<String, String> manifestFiles = new LinkedHashMap<>();
        for (Map.Entry<String, byte[]> entry : entries.entrySet()) {
            manifestFiles.put(entry.getKey(), sha256(entry.getValue()));
        }
        Map<String, Object> manifest = new LinkedHashMap<>();
        manifest.put("request_no", requestNo);
        manifest.put("schema_ver", apiVer);
        manifest.put("files", manifestFiles);

        try {
            Map<String, byte[]> allEntries = new LinkedHashMap<>();
            allEntries.putAll(entries);
            allEntries.put("manifest.json", objectMapper.writeValueAsBytes(manifest));
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            try (ZipOutputStream zip = new ZipOutputStream(output, StandardCharsets.UTF_8)) {
                for (Map.Entry<String, byte[]> entry : allEntries.entrySet()) {
                    ZipEntry zipEntry = new ZipEntry(entry.getKey());
                    zip.putNextEntry(zipEntry);
                    zip.write(entry.getValue());
                    zip.closeEntry();
                }
            }
            return new Bundle(output.toByteArray(), steps, withImage ? PNG_BYTES : new byte[0]);
        } catch (IOException ex) {
            throw new IllegalStateException("无法构造测试候选包", ex);
        }
    }

    private static Map<String, Object> block(
        int blockNo,
        int readOrder,
        String type,
        Integer parentNo,
        Integer headingLevel,
        String text,
        BigDecimal confidence,
        List<Map<String, Object>> anchors
    ) {
        Map<String, Object> block = new LinkedHashMap<>();
        block.put("block_no", blockNo);
        block.put("read_order", readOrder);
        block.put("type", type);
        block.put("parent_no", parentNo);
        block.put("heading_level", headingLevel);
        block.put("text", text);
        block.put("confidence", confidence);
        block.put("anchors", anchors);
        return block;
    }

    private static Map<String, Object> nodeAnchor(int partNo, String nodePath) {
        Map<String, Object> anchor = new LinkedHashMap<>();
        anchor.put("part_no", partNo);
        anchor.put("kind", "NODE");
        anchor.put("node_path", nodePath);
        return anchor;
    }

    private static void putJson(
        Map<String, byte[]> entries,
        String path,
        Object value,
        ObjectMapper objectMapper
    ) {
        try {
            entries.put(path, objectMapper.writeValueAsBytes(value));
        } catch (IOException ex) {
            throw new IllegalStateException("无法序列化候选包条目 " + path, ex);
        }
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(bytes)
            );
        } catch (Exception ex) {
            throw new IllegalStateException(ex);
        }
    }
}