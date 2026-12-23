package org.parsedock.acceptance;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.parsedock.acceptance.support.ApiTestSupport;
import org.parsedock.acceptance.support.CandidateBundleFixture;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.TimeUnit;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.fail;

/**
 * J-08 版本隔离与旧版本可定位。
 *
 * 当前后端通过恢复生成 rev 2；验证 result_rev / content_block / source_anchor /
 * asset / quality_issue 均按 (job_id, rev_no) 隔离，旧版本仍可按版本号读取、
 * 定位和下载资产，不存在版本返回标准 404，跨账户不泄露。
 */
class CrossVersionReferenceTest extends ApiTestSupport {

    @Test
    void oldVersionBlockAndAnchorRemainAddressable() {
        TestUser owner = registerAndLogin("j08_owner");
        String originalText = "v1原文-" + unique("j08_text");
        StagedJob job = publishWarnedImageRun(owner, "j08", originalText);
        String base = "/v1/runs/" + job.requestNo();

        HttpResponse<String> restore = owner.client().postJson(
            base + "/restore",
            Map.of("expected_rev", 1, "source_rev", 1)
        );
        assertEquals(201, restore.statusCode(), restore.body());

        assertEquals(2L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM result_rev WHERE job_id = ?",
            Long.class,
            job.jobId()
        ));
        assertEquals(1, jdbcTemplate.queryForObject(
            """
            SELECT restored_from FROM result_rev
            WHERE job_id = ? AND rev_no = 2
            """,
            Integer.class,
            job.jobId()
        ));
        for (String table : new String[] {
            "content_block", "source_anchor", "asset", "quality_issue"
        }) {
            Long rev1Count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM " + table + " WHERE job_id = ? AND rev_no = 1",
                Long.class,
                job.jobId()
            );
            Long rev2Count = jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM " + table + " WHERE job_id = ? AND rev_no = 2",
                Long.class,
                job.jobId()
            );
            assertEquals(rev1Count, rev2Count,
                table + " 在 rev 1 / rev 2 应各自独立成行");
        }
        assertEquals(3L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM content_block WHERE job_id = ? AND rev_no = 1",
            Long.class,
            job.jobId()
        ));
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM quality_issue WHERE job_id = ? AND rev_no = 1",
            Long.class,
            job.jobId()
        ));
        assertEquals(1L, jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM quality_issue WHERE job_id = ? AND rev_no = 2",
            Long.class,
            job.jobId()
        ));

        // 人为改 rev 2 的正文，验证读取 rev 1 不会串到 rev 2（反向也成立）
        String rev2Text = "v2独立副本-" + unique("j08_rev2");
        jdbcTemplate.update(
            """
            UPDATE content_block SET body_text = ?
            WHERE job_id = ? AND rev_no = 2 AND block_no = 2
            """,
            rev2Text,
            job.jobId()
        );

        HttpResponse<String> revisions = owner.client().get(base + "/revisions");
        assertEquals(200, revisions.statusCode(), revisions.body());
        JsonNode page = json(revisions);
        assertEquals(2, page.path("total").asInt(), revisions.body());
        assertEquals(2, page.path("items").get(0).path("rev_no").asInt());
        assertEquals(1, page.path("items").get(1).path("rev_no").asInt());

        HttpResponse<String> rev1 = owner.client().get(base + "/revisions/1");
        assertEquals(200, rev1.statusCode(), rev1.body());
        JsonNode rev1Doc = json(rev1);
        assertEquals(originalText, rev1Doc.path("blocks").get(1).path("text").asText());
        assertEquals("assets/img1.png", rev1Doc.path("assets").get(0).path("path").asText());
        assertEquals("/document/p[1]",
            rev1Doc.path("blocks").get(1).path("anchors").get(0).path("node_path").asText());
        assertEquals(1, rev1Doc.path("quality").path("issues").get(0).path("issue_no").asInt());

        HttpResponse<String> rev2 = owner.client().get(base + "/revisions/2");
        assertEquals(200, rev2.statusCode(), rev2.body());
        JsonNode rev2Doc = json(rev2);
        assertEquals(rev2Text, rev2Doc.path("blocks").get(1).path("text").asText());
        assertEquals("assets/img1.png", rev2Doc.path("assets").get(0).path("path").asText());
        assertEquals("/document/p[1]",
            rev2Doc.path("blocks").get(1).path("anchors").get(0).path("node_path").asText());
        assertEquals(1, rev2Doc.path("quality").path("issues").get(0).path("issue_no").asInt());

        // 同一任务的两个版本都能按版本号读取资产与位置
        assertEquals(200, owner.client().get(base + "/revisions/1/assets/3").statusCode());
        assertEquals(200, owner.client().get(base + "/revisions/2/assets/3").statusCode());
        HttpResponse<String> loc1 = owner.client().get(base + "/location?rev_no=1");
        assertEquals(200, loc1.statusCode(), loc1.body());
        assertEquals(1, json(loc1).path("rev_no").asInt());
        HttpResponse<String> loc2 = owner.client().get(base + "/location?rev_no=2");
        assertEquals(200, loc2.statusCode(), loc2.body());
        assertEquals(2, json(loc2).path("rev_no").asInt());

        HttpResponse<String> missing = owner.client().get(base + "/revisions/99");
        assertEquals(404, missing.statusCode(), missing.body());
        assertEquals("REVISION_NOT_FOUND", json(missing).path("code").asText());

        TestUser other = registerAndLogin("j08_other");
        HttpResponse<String> otherRev2 = other.client().get(base + "/revisions/2");
        assertEquals(404, otherRev2.statusCode(), otherRev2.body());
        assertFalse(otherRev2.body().contains(originalText));
        assertTrue(rev1Doc.path("rev_no").asInt() == 1);
    }

    @Test
    void candidateReferencingAssetFromAnotherRevisionIsRejected() {
        TestUser owner = registerAndLogin("j08_cross");
        String text = "cross-version-asset-" + unique("j08");
        StagedJob rev1 = publishTxtRun(owner, "j08_cross", text, true);
        String base = "/v1/runs/" + rev1.requestNo();

        // 场景 1：占位 [[asset:3]] 存在，但候选内没有该资产（沿用 rev1 才有的 asset）
        StagedJob staleReference = stageReadyReparseJob(
            owner,
            rev1,
            "j08_stale",
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.missingAssetForImageBlock(
                    objectMapper, requestNo, parserVer, apiVer, text
                )
        );
        candidatePublishService.tick();
        assertPublishRejected(staleReference, "CANDIDATE_INVALID");

        // 场景 2：资产对象夹带 rev_no=1 字段，被严格的候选结构校验拒绝
        StagedJob explicitRevision = stageReadyReparseJob(
            owner,
            rev1,
            "j08_asset_rev",
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.assetWithRevisionField(
                    objectMapper, requestNo, parserVer, apiVer, text
                )
        );
        candidatePublishService.tick();
        assertPublishRejected(explicitRevision, "CANDIDATE_INVALID");

        // 原 rev1 不受影响，也没有生成任何 rev2
        assertEquals(1L, resultRevisionCount(rev1.jobId()));
        assertEquals(0L, resultRevisionCount(staleReference.jobId()));
        assertEquals(0L, resultRevisionCount(explicitRevision.jobId()));
        HttpResponse<String> rev1Response = owner.client().get(base + "/revisions/1");
        assertEquals(200, rev1Response.statusCode(), rev1Response.body());
        assertEquals(text, json(rev1Response).path("blocks").get(1).path("text").asText());
    }

    @Test
    void qualityIssuePointingOutsideRevisionIsRejected() {
        TestUser owner = registerAndLogin("j08_quality");
        String text = "quality-cross-version-" + unique("j08");

        StagedJob missingBlock = stageReadyCustomBundle(
            owner,
            "j08_qblock",
            text,
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.qualityIssueMissingBlock(
                    objectMapper, requestNo, parserVer, apiVer, text
                )
        );
        candidatePublishService.tick();
        assertPublishRejected(missingBlock, "CANDIDATE_INVALID");

        StagedJob partOutOfRange = stageReadyCustomBundle(
            owner,
            "j08_qpart",
            text,
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.qualityIssuePartOutOfRange(
                    objectMapper, requestNo, parserVer, apiVer, text
                )
        );
        candidatePublishService.tick();
        assertPublishRejected(partOutOfRange, "CANDIDATE_INVALID");
    }

    @Test
    void validateIrScriptRejectsTamperedIrLikePublishValidation() throws Exception {
        TestUser owner = registerAndLogin("j08_script");
        String text = "validate-ir-body-" + unique("j08");
        StagedJob job = publishTxtRun(owner, "j08_script", text, true);
        String base = "/v1/runs/" + job.requestNo();

        HttpResponse<byte[]> export = owner.client().getBytes(
            base + "/revisions/1/export?part=ir"
        );
        assertEquals(200, export.statusCode());

        ObjectNode ir = (ObjectNode) objectMapper.readTree(export.body());
        assertEquals(1, ir.path("rev_no").asInt());
        // 现状提示：B 的 V6 给结果响应加了 page_count，但 contracts/ir.schema.json
        // 的 IR 定义还不允许该字段；这里先移除它，才能按契约验证篡改前后的脚本行为。
        // 该字段/契约不一致作为发现项记录在 JUnit 执行记录中，不写成“通过”断言。
        ir.remove("page_count");

        Path validFile = Files.createTempFile("parsedock-ir-valid-", ".json");
        Path tamperedFile = Files.createTempFile("parsedock-ir-tampered-", ".json");
        try {
            Files.write(validFile, objectMapper.writeValueAsBytes(ir));
            ProcessResult validResult = runValidateIr(validFile);
            assertEquals(0, validResult.exitCode(), validResult.output());
            assertTrue(validResult.output().contains("OK"));

            // 删除资产列表中的资产，保留 [[asset:3]] 占位（与跨版/断链同类的非法引用）
            JsonNode assetsNode = ir.get("assets");
            assertTrue(assetsNode instanceof ArrayNode);
            ((ArrayNode) assetsNode).removeAll();
            Files.write(tamperedFile, objectMapper.writeValueAsBytes(ir));
            ProcessResult tamperedResult = runValidateIr(tamperedFile);
            assertEquals(1, tamperedResult.exitCode(), tamperedResult.output());
            assertTrue(tamperedResult.output().contains("FAIL"), tamperedResult.output());
            assertTrue(tamperedResult.output().contains("缺少对应资产"), tamperedResult.output());
        } finally {
            Files.deleteIfExists(validFile);
            Files.deleteIfExists(tamperedFile);
        }

        // 后端发布校验对同一缺陷同样拒绝
        StagedJob badJob = stageReadyCustomBundle(
            owner,
            "j08_script_bad",
            text,
            (requestNo, parserVer, apiVer) ->
                CandidateBundleFixture.missingAssetForImageBlock(
                    objectMapper, requestNo, parserVer, apiVer, text
                )
        );
        candidatePublishService.tick();
        assertPublishRejected(badJob, "CANDIDATE_INVALID");
    }

    @Test
    void assetOfOldRevisionIsNotServedFromNewRevision() {
        TestUser owner = registerAndLogin("j08_asset");
        StagedJob job = publishTxtRun(
            owner,
            "j08_asset",
            "asset-isolation-" + unique("j08"),
            true
        );
        String base = "/v1/runs/" + job.requestNo();

        HttpResponse<String> restore = owner.client().postJson(
            base + "/restore",
            Map.of("expected_rev", 1, "source_rev", 1)
        );
        assertEquals(201, restore.statusCode(), restore.body());

        // 模拟 rev2 不包含 rev1 才有的资产块 3
        jdbcTemplate.update(
            "DELETE FROM asset WHERE job_id = ? AND rev_no = 2 AND block_no = 3",
            job.jobId()
        );

        HttpResponse<String> rev2Asset = owner.client().get(base + "/revisions/2/assets/3");
        assertEquals(404, rev2Asset.statusCode(), rev2Asset.body());
        assertEquals("ASSET_NOT_FOUND", json(rev2Asset).path("code").asText());

        HttpResponse<String> rev1Asset = owner.client().get(base + "/revisions/1/assets/3");
        assertEquals(200, rev1Asset.statusCode(), rev1Asset.body());
        assertTrue(rev1Asset.headers().firstValue("Content-Type").orElse("")
            .startsWith("image/png"));

        HttpResponse<String> rev2 = owner.client().get(base + "/revisions/2");
        assertEquals(200, rev2.statusCode(), rev2.body());
        assertEquals(0, json(rev2).path("assets").size(),
            "rev2 的资产列表不应回退读取 rev1 的资产");
        HttpResponse<String> rev1 = owner.client().get(base + "/revisions/1");
        assertEquals(200, rev1.statusCode(), rev1.body());
        assertEquals(1, json(rev1).path("assets").size());
    }

    @Test
    void exportsAreScopedToRequestedRevisionAndManifestIsConsistent() throws Exception {
        TestUser owner = registerAndLogin("j08_export");
        String originalText = "export-v1-" + unique("j08");
        StagedJob job = publishTxtRun(owner, "j08_export", originalText, true);
        String base = "/v1/runs/" + job.requestNo();

        HttpResponse<String> restore = owner.client().postJson(
            base + "/restore",
            Map.of("expected_rev", 1, "source_rev", 1)
        );
        assertEquals(201, restore.statusCode(), restore.body());

        String rev2Text = "export-v2-" + unique("j08");
        jdbcTemplate.update(
            "UPDATE content_block SET body_text = ? WHERE job_id = ? AND rev_no = 2 AND block_no = 2",
            rev2Text,
            job.jobId()
        );
        jdbcTemplate.update(
            "UPDATE asset SET file_name = 'rev2_only.png' WHERE job_id = ? AND rev_no = 2 AND block_no = 3",
            job.jobId()
        );

        HttpResponse<byte[]> rev1AssetBytes = owner.client().getBytes(
            base + "/revisions/1/assets/3"
        );
        assertEquals(200, rev1AssetBytes.statusCode());

        // part=ir：只含 rev1，不含 rev2 修改后的正文
        HttpResponse<byte[]> irExport = owner.client().getBytes(
            base + "/revisions/1/export?part=ir"
        );
        assertEquals(200, irExport.statusCode());
        JsonNode exportedIr = objectMapper.readTree(irExport.body());
        assertEquals(1, exportedIr.path("rev_no").asInt());
        assertEquals(originalText, exportedIr.path("blocks").get(1).path("text").asText());
        assertEquals("assets/img1.png", exportedIr.path("assets").get(0).path("path").asText());
        assertFalse(new String(irExport.body(), StandardCharsets.UTF_8).contains(rev2Text));

        // part=assets：ZIP 只含 rev1 资产，不含 rev2 的 rev2_only.png
        HttpResponse<byte[]> assetsExport = owner.client().getBytes(
            base + "/revisions/1/export?part=assets"
        );
        assertEquals(200, assetsExport.statusCode());
        Map<String, byte[]> assetEntries = readZip(assetsExport.body());
        assertEquals(Set.of("assets/img1.png"), assetEntries.keySet());
        assertArrayEquals(rev1AssetBytes.body(), assetEntries.get("assets/img1.png"));

        // part=zip：完整 ZIP 的 manifest.json 摘要自洽，且内容只来自 rev1
        HttpResponse<byte[]> zipExport = owner.client().getBytes(
            base + "/revisions/1/export?part=zip"
        );
        assertEquals(200, zipExport.statusCode());
        Map<String, byte[]> zipEntries = readZip(zipExport.body());
        Set<String> expectedListed = Set.of(
            "ir.json",
            "body.md",
            "assets/img1.png",
            "quality.json",
            "steps.json"
        );
        assertTrue(zipEntries.keySet().containsAll(expectedListed));
        assertTrue(zipEntries.keySet().contains("manifest.json"));
        assertFalse(zipEntries.keySet().contains("assets/rev2_only.png"));

        JsonNode manifest = objectMapper.readTree(zipEntries.get("manifest.json"));
        assertEquals(job.requestNo(), manifest.path("request_no").asText());
        assertEquals(1, manifest.path("rev_no").asInt());
        JsonNode manifestFiles = manifest.path("files");
        Set<String> listedNames = new java.util.HashSet<>();
        manifestFiles.fieldNames().forEachRemaining(listedNames::add);
        assertEquals(expectedListed, listedNames);
        for (String name : expectedListed) {
            assertTrue(zipEntries.containsKey(name), "ZIP 缺少清单文件：" + name);
            assertEquals(
                manifestFiles.get(name).asText(),
                sha256Hex(zipEntries.get(name)),
                "manifest 摘要不一致：" + name
            );
        }

        JsonNode zippedIr = objectMapper.readTree(zipEntries.get("ir.json"));
        assertEquals(1, zippedIr.path("rev_no").asInt());
        assertEquals(originalText, zippedIr.path("blocks").get(1).path("text").asText());
        assertFalse(new String(zipEntries.get("body.md"), StandardCharsets.UTF_8)
            .contains(rev2Text));
        assertArrayEquals(rev1AssetBytes.body(), zipEntries.get("assets/img1.png"));

        // 对照：rev2 导出确实使用 rev2 的资产文件名，说明上面的隔离不是假象
        HttpResponse<byte[]> rev2Assets = owner.client().getBytes(
            base + "/revisions/2/export?part=assets"
        );
        assertEquals(200, rev2Assets.statusCode());
        assertTrue(readZip(rev2Assets.body()).containsKey("assets/rev2_only.png"));
    }

    private void assertPublishRejected(StagedJob job, String expectedErrorCode) {
        Map<String, Object> row = jdbcTemplate.queryForMap(
            """
            SELECT status, worker_state, error_code
            FROM parse_job WHERE job_id = ?
            """,
            job.jobId()
        );
        assertEquals("FAILED", row.get("status"));
        assertEquals("FAILED", row.get("worker_state"));
        assertEquals(expectedErrorCode, row.get("error_code"));
        assertEquals(0L, resultRevisionCount(job.jobId()),
            "非法候选不得发布任何版本");
    }

    private long resultRevisionCount(long jobId) {
        return jdbcTemplate.queryForObject(
            "SELECT COUNT(*) FROM result_rev WHERE job_id = ?",
            Long.class,
            jobId
        );
    }

    private Map<String, byte[]> readZip(byte[] bytes) throws IOException {
        Map<String, byte[]> entries = new LinkedHashMap<>();
        try (ZipInputStream zip = new ZipInputStream(
            new ByteArrayInputStream(bytes),
            StandardCharsets.UTF_8
        )) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                if (!entry.isDirectory()) {
                    entries.put(entry.getName(), zip.readAllBytes());
                }
            }
        }
        return entries;
    }

    private String sha256Hex(byte[] bytes) throws Exception {
        return HexFormat.of().formatHex(
            MessageDigest.getInstance("SHA-256").digest(bytes)
        );
    }

    private Path validateScriptPath() {
        Path direct = Path.of("evaluation", "scripts", "validate_ir.py");
        if (Files.exists(direct)) {
            return direct.toAbsolutePath().normalize();
        }
        Path parent = Path.of("..", "evaluation", "scripts", "validate_ir.py");
        if (Files.exists(parent)) {
            return parent.toAbsolutePath().normalize();
        }
        throw new IllegalStateException(
            "找不到 evaluation/scripts/validate_ir.py，当前目录="
                + Path.of("").toAbsolutePath()
        );
    }

    private ProcessResult runValidateIr(Path irFile) throws Exception {
        Path script = validateScriptPath();
        List<String> command = new ArrayList<>();
        String configuredPython = System.getenv("PARSEDOCK_PYTHON");
        if (configuredPython != null && !configuredPython.isBlank()) {
            command.add(configuredPython);
        } else if (Files.isExecutable(Path.of("D:\\Python\\python.exe"))) {
            command.add("D:\\Python\\python.exe");
        } else {
            command.add("py");
            command.add("-3.14");
        }
        command.add(script.toString());
        command.add(irFile.toString());

        ProcessBuilder builder = new ProcessBuilder(command);
        builder.directory(script.getParent().getParent().getParent().toFile());
        builder.redirectErrorStream(true);
        Process process = builder.start();
        byte[] outputBytes = process.getInputStream().readAllBytes();
        if (!process.waitFor(30, TimeUnit.SECONDS)) {
            process.destroyForcibly();
            fail("validate_ir.py 执行超时");
        }
        String output = new String(outputBytes, StandardCharsets.UTF_8);
        return new ProcessResult(process.exitValue(), output);
    }

    private record ProcessResult(int exitCode, String output) {
    }
}