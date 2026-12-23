package org.parsedock.publish;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.integration.AgentStep;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipException;
import java.util.zip.ZipFile;

@Component
@Profile("!mock")
public class CandidateBundleReader {

    private static final Pattern DIGEST_PATTERN =
        Pattern.compile("^[0-9a-f]{64}$");
    private static final Pattern ASSET_PATTERN =
        Pattern.compile("^assets/[A-Za-z0-9_-]+\\.[A-Za-z0-9]+$");
    private static final Pattern PREVIEW_PATTERN =
        Pattern.compile(
            "^previews/[A-Za-z0-9_-]+\\.(?i:png|jpg|jpeg|webp|txt)$"
        );
    private static final Pattern STEP_SNAPSHOT_PATTERN =
        Pattern.compile("^snapshots/([0-9]{6})\\.json$");
    private static final Pattern SNAPSHOT_CANDIDATE_PATTERN = Pattern.compile(
        "^snapshots/documents/[12]/candidate\\.json$"
    );
    private static final Pattern SNAPSHOT_DOCUMENT_PATTERN = Pattern.compile(
        "^snapshots/documents/[12]/(candidate|document)\\.json$"
    );
    private static final Pattern SNAPSHOT_ASSET_PATTERN = Pattern.compile(
        "^snapshots/documents/[12]/assets/"
            + "[A-Za-z0-9_-]+\\.[A-Za-z0-9]+$"
    );
    private static final Set<String> ROOT_FILES = Set.of(
        "candidate.json", "steps.json", "manifest.json"
    );
    private static final Set<String> ALLOWED_DIRECTORIES = Set.of(
        "assets/",
        "previews/",
        "snapshots/",
        "snapshots/documents/",
        "snapshots/documents/1/",
        "snapshots/documents/2/",
        "snapshots/documents/1/assets/",
        "snapshots/documents/2/assets/"
    );

    private final PublishProperties properties;
    private final ObjectMapper strictMapper;

    public CandidateBundleReader(
        ObjectMapper objectMapper,
        PublishProperties properties
    ) {
        this.properties = properties;
        this.strictMapper = objectMapper.copy()
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
    }

    public CandidateBundle read(
        Path zipFile,
        byte[] expectedBundleSha256,
        String expectedRequestNo,
        String expectedSchemaVer
    ) {
        verifyOuterDigest(zipFile, expectedBundleSha256);

        try (ZipFile zip = new ZipFile(zipFile.toFile())) {
            Map<String, ZipEntry> fileEntries = inspectEntries(zip);
            requireFile(fileEntries, "manifest.json");
            requireFile(fileEntries, "candidate.json");
            requireFile(fileEntries, "steps.json");

            RawEntry manifestRaw = readBounded(
                zip,
                fileEntries.get("manifest.json"),
                properties.maxJsonBytes(),
                "MANIFEST_INVALID"
            );
            validateManifestShape(
                parseJsonSyntax(manifestRaw.bytes())
            );
            CandidateManifest manifest = parse(
                manifestRaw.bytes(),
                CandidateManifest.class,
                "MANIFEST_INVALID"
            );
            validateManifest(
                manifest,
                fileEntries.keySet(),
                expectedRequestNo,
                expectedSchemaVer
            );

            Map<String, CandidateBundle.BundleFileInfo> files =
                new LinkedHashMap<>();
            files.put(
                "manifest.json",
                new CandidateBundle.BundleFileInfo(
                    "manifest.json",
                    manifestRaw.sha256(),
                    manifestRaw.size()
                )
            );
            Map<Integer, StepSnapshot> snapshots =
                new LinkedHashMap<>();
            Map<String, CandidateDocument> snapshotCandidates =
                new LinkedHashMap<>();

            CandidateDocument candidate = null;
            List<AgentStep> steps = null;
            long actualTotal = manifestRaw.size();
            long totalJson = 0;

            for (Map.Entry<String, ZipEntry> item : fileEntries.entrySet()) {
                String path = item.getKey();
                if ("manifest.json".equals(path)) {
                    continue;
                }

                RawEntry raw;
                JsonNode tree = null;
                if (structuredJson(path)) {
                    raw = readBounded(
                        zip,
                        item.getValue(),
                        properties.maxJsonBytes(),
                        "BUNDLE_TOO_LARGE"
                    );
                    totalJson = addLimited(
                        totalJson,
                        raw.size(),
                        properties.maxTotalJsonBytes(),
                        "BUNDLE_TOO_LARGE"
                    );
                    tree = parseJsonSyntax(raw.bytes());
                    validateJsonShape(path, tree);
                } else {
                    raw = streamDigest(zip, item.getValue());
                }

                actualTotal = addLimited(
                    actualTotal,
                    raw.size(),
                    properties.maxExpandedBytes(),
                    "BUNDLE_TOO_LARGE"
                );
                String expected = manifest.files().get(path);
                if (!MessageDigest.isEqual(
                    HexFormat.of().parseHex(expected),
                    raw.digest()
                )) {
                    throw invalid("MANIFEST_DIGEST_MISMATCH");
                }
                files.put(
                    path,
                    new CandidateBundle.BundleFileInfo(
                        path,
                        HexFormat.of().formatHex(raw.digest()),
                        raw.size()
                    )
                );
                if (path.startsWith("previews/")) {
                    validatePreview(
                        zip,
                        item.getValue(),
                        path
                    );
                }

                if ("candidate.json".equals(path)) {
                    candidate = parse(
                        raw.bytes(),
                        CandidateDocument.class,
                        "CANDIDATE_INVALID"
                    );
                } else if ("steps.json".equals(path)) {
                    steps = parse(
                        raw.bytes(),
                        new TypeReference<List<AgentStep>>() {
                        },
                        "CANDIDATE_STEPS_INVALID"
                    );
                } else {
                    Matcher stepMatcher =
                        STEP_SNAPSHOT_PATTERN.matcher(path);
                    if (stepMatcher.matches()) {
                        int stepNo = Integer.parseInt(
                            stepMatcher.group(1)
                        );
                        StepSnapshot snapshot = parse(
                            raw.bytes(),
                            StepSnapshot.class,
                            "CANDIDATE_SNAPSHOT_INVALID"
                        );
                        if (snapshots.put(stepNo, snapshot) != null) {
                            throw invalid("BUNDLE_INVALID");
                        }
                    } else if (
                        SNAPSHOT_CANDIDATE_PATTERN.matcher(path).matches()
                    ) {
                        snapshotCandidates.put(
                            path,
                            parse(
                                raw.bytes(),
                                CandidateDocument.class,
                                "CANDIDATE_SNAPSHOT_INVALID"
                            )
                        );
                    }
                }
            }

            if (candidate == null || steps == null) {
                throw invalid("BUNDLE_INVALID");
            }
            return new CandidateBundle(
                zipFile,
                manifest,
                candidate,
                steps,
                snapshots,
                snapshotCandidates,
                files
            );
        } catch (CandidateValidationException ex) {
            throw ex;
        } catch (ZipException ex) {
            throw invalid("BUNDLE_INVALID");
        } catch (IOException ex) {
            throw invalid("BUNDLE_INVALID");
        }
    }

    private Map<String, ZipEntry> inspectEntries(ZipFile zip)
        throws IOException {
        Map<String, ZipEntry> files = new LinkedHashMap<>();
        Set<String> normalizedNames = new HashSet<>();
        long declaredTotal = 0;
        int count = 0;

        Enumeration<? extends ZipEntry> entries = zip.entries();
        while (entries.hasMoreElements()) {
            ZipEntry entry = entries.nextElement();
            if (++count > properties.maxZipEntries()) {
                throw invalid("BUNDLE_TOO_LARGE");
            }

            boolean directory = entry.isDirectory();
            String name = validatePath(entry.getName(), directory);
            String folded = name.toLowerCase(Locale.ROOT);
            if (!normalizedNames.add(folded)) {
                throw invalid("BUNDLE_INVALID");
            }

            if (directory) {
                if (!ALLOWED_DIRECTORIES.contains(name)) {
                    throw invalid("BUNDLE_INVALID");
                }
                ensureEmptyDirectory(zip, entry);
                continue;
            }
            if (!allowedFile(name)) {
                throw invalid("BUNDLE_INVALID");
            }
            if (entry.getMethod() != ZipEntry.STORED
                && entry.getMethod() != ZipEntry.DEFLATED) {
                throw invalid("BUNDLE_INVALID");
            }

            long declaredSize = entry.getSize();
            if (declaredSize > properties.maxEntryBytes()) {
                throw invalid("BUNDLE_TOO_LARGE");
            }
            if (declaredSize > 0) {
                declaredTotal = addLimited(
                    declaredTotal,
                    declaredSize,
                    properties.maxExpandedBytes(),
                    "BUNDLE_TOO_LARGE"
                );
                long compressedSize = entry.getCompressedSize();
                if (declaredSize > 1024 * 1024
                    && compressedSize <= 0) {
                    throw invalid("BUNDLE_TOO_LARGE");
                }
                if (compressedSize > 0
                    && (double) declaredSize / compressedSize
                    > properties.maxCompressionRatio()) {
                    throw invalid("BUNDLE_TOO_LARGE");
                }
            }

            if (files.put(name, entry) != null) {
                throw invalid("BUNDLE_INVALID");
            }
        }
        return files;
    }

    private String validatePath(String raw, boolean directory) {
        if (raw == null || raw.isEmpty() || raw.length() > 512) {
            throw invalid("BUNDLE_INVALID");
        }
        if (raw.startsWith("/")
            || raw.startsWith("\\")
            || raw.indexOf('\\') >= 0
            || raw.indexOf(':') >= 0) {
            throw invalid("BUNDLE_INVALID");
        }
        for (int index = 0; index < raw.length(); index++) {
            char value = raw.charAt(index);
            if (value < 0x20 || value == 0x7f) {
                throw invalid("BUNDLE_INVALID");
            }
        }

        String path = directory && raw.endsWith("/")
            ? raw.substring(0, raw.length() - 1)
            : raw;
        if (path.isEmpty() || path.startsWith("/")) {
            throw invalid("BUNDLE_INVALID");
        }
        String[] parts = path.split("/", -1);
        for (String part : parts) {
            if (part.isEmpty()
                || ".".equals(part)
                || "..".equals(part)) {
                throw invalid("BUNDLE_INVALID");
            }
        }
        return String.join("/", parts) + (directory ? "/" : "");
    }

    private boolean allowedFile(String path) {
        if (ROOT_FILES.contains(path)) {
            return true;
        }
        return ASSET_PATTERN.matcher(path).matches()
            || PREVIEW_PATTERN.matcher(path).matches()
            || STEP_SNAPSHOT_PATTERN.matcher(path).matches()
            || SNAPSHOT_DOCUMENT_PATTERN.matcher(path).matches()
            || SNAPSHOT_ASSET_PATTERN.matcher(path).matches();
    }

    private boolean structuredJson(String path) {
        if (!path.toLowerCase(Locale.ROOT).endsWith(".json")) {
            return false;
        }
        return !path.startsWith("assets/")
            && !path.startsWith("previews/")
            && !SNAPSHOT_ASSET_PATTERN.matcher(path).matches();
    }

    private void ensureEmptyDirectory(ZipFile zip, ZipEntry entry) {
        try (InputStream input = zip.getInputStream(entry)) {
            if (input.read() != -1) {
                throw invalid("BUNDLE_INVALID");
            }
        } catch (CandidateValidationException ex) {
            throw ex;
        } catch (IOException ex) {
            throw invalid("BUNDLE_INVALID");
        }
    }

    private void requireFile(
        Map<String, ZipEntry> entries,
        String path
    ) {
        if (!entries.containsKey(path)) {
            throw invalid("BUNDLE_INVALID");
        }
    }

    private void validateManifest(
        CandidateManifest manifest,
        Set<String> actualFiles,
        String expectedRequestNo,
        String expectedSchemaVer
    ) {
        if (manifest == null
            || manifest.files() == null
            || !expectedRequestNo.equals(manifest.requestNo())
            || !expectedSchemaVer.equals(manifest.schemaVer())) {
            throw invalid("MANIFEST_INVALID");
        }

        Set<String> expectedFiles = new HashSet<>(actualFiles);
        expectedFiles.remove("manifest.json");
        if (!expectedFiles.equals(manifest.files().keySet())) {
            throw invalid("MANIFEST_INVALID");
        }

        for (Map.Entry<String, String> item : manifest.files().entrySet()) {
            if (!allowedFile(item.getKey())
                || "manifest.json".equals(item.getKey())
                || item.getValue() == null
                || !DIGEST_PATTERN.matcher(item.getValue()).matches()) {
                throw invalid("MANIFEST_INVALID");
            }
        }
    }

    private void verifyOuterDigest(
        Path zipFile,
        byte[] expectedBundleSha256
    ) {
        if (expectedBundleSha256 == null
            || expectedBundleSha256.length != 32) {
            throw invalid("BUNDLE_DIGEST_MISMATCH");
        }
        try (InputStream input = Files.newInputStream(zipFile)) {
            MessageDigest digest = sha256();
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = input.read(buffer)) != -1) {
                digest.update(buffer, 0, read);
            }
            if (!MessageDigest.isEqual(
                expectedBundleSha256,
                digest.digest()
            )) {
                throw invalid("BUNDLE_DIGEST_MISMATCH");
            }
        } catch (CandidateValidationException ex) {
            throw ex;
        } catch (IOException ex) {
            throw invalid("BUNDLE_INVALID");
        }
    }

    private RawEntry readBounded(
        ZipFile zip,
        ZipEntry entry,
        long maxBytes,
        String overflowCode
    ) {
        try (InputStream input = zip.getInputStream(entry)) {
            MessageDigest digest = sha256();
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total = addLimited(
                    total,
                    read,
                    maxBytes,
                    overflowCode
                );
                output.write(buffer, 0, read);
                digest.update(buffer, 0, read);
            }
            return new RawEntry(output.toByteArray(), digest.digest());
        } catch (CandidateValidationException ex) {
            throw ex;
        } catch (IOException ex) {
            throw invalid("BUNDLE_INVALID");
        }
    }

    private RawEntry streamDigest(ZipFile zip, ZipEntry entry) {
        try (InputStream input = zip.getInputStream(entry)) {
            MessageDigest digest = sha256();
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total = addLimited(
                    total,
                    read,
                    properties.maxEntryBytes(),
                    "BUNDLE_TOO_LARGE"
                );
                digest.update(buffer, 0, read);
            }
            return new RawEntry(null, total, digest.digest());
        } catch (CandidateValidationException ex) {
            throw ex;
        } catch (IOException ex) {
            throw invalid("BUNDLE_INVALID");
        }
    }

    private <T> T parse(
        byte[] bytes,
        Class<T> type,
        String failureCode
    ) {
        try {
            T value = strictMapper.readValue(bytes, type);
            if (value == null) {
                throw invalid(failureCode);
            }
            return value;
        } catch (CandidateValidationException ex) {
            throw ex;
        } catch (JsonProcessingException ex) {
            throw invalid(failureCode);
        } catch (IOException ex) {
            throw invalid(failureCode);
        }
    }

    private <T> T parse(
        byte[] bytes,
        TypeReference<T> type,
        String failureCode
    ) {
        try {
            T value = strictMapper.readValue(bytes, type);
            if (value == null) {
                throw invalid(failureCode);
            }
            return value;
        } catch (CandidateValidationException ex) {
            throw ex;
        } catch (JsonProcessingException ex) {
            throw invalid(failureCode);
        } catch (IOException ex) {
            throw invalid(failureCode);
        }
    }

    private JsonNode parseJsonSyntax(byte[] bytes) {
        try (JsonParser parser =
                 strictMapper.getFactory().createParser(bytes)) {
            parser.enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION);
            JsonNode value = strictMapper.readTree(parser);
            if (value == null || parser.nextToken() != null) {
                throw invalid("BUNDLE_INVALID");
            }
            return value;
        } catch (CandidateValidationException ex) {
            throw ex;
        } catch (IOException ex) {
            throw invalid("BUNDLE_INVALID");
        }
    }

    private void validateManifestShape(JsonNode node) {
        requireExactFields(
            node,
            Set.of("request_no", "schema_ver", "files"),
            "MANIFEST_INVALID"
        );
    }

    private void validateJsonShape(String path, JsonNode node) {
        if ("candidate.json".equals(path)
            || SNAPSHOT_CANDIDATE_PATTERN.matcher(path).matches()) {
            validateCandidateShape(
                node,
                SNAPSHOT_CANDIDATE_PATTERN.matcher(path).matches()
                    ? "CANDIDATE_SNAPSHOT_INVALID"
                    : "CANDIDATE_INVALID"
            );
        } else if ("steps.json".equals(path)) {
            validateStepsShape(node);
        } else if (STEP_SNAPSHOT_PATTERN.matcher(path).matches()) {
            validateSnapshotShape(node);
        }
    }

    private void validateCandidateShape(
        JsonNode node,
        String code
    ) {
        requireExactFields(
            node,
            Set.of(
                "request_no", "schema_ver", "blocks",
                "assets", "quality"
            ),
            code
        );
        requireArray(node.get("blocks"), code);
        for (JsonNode block : node.get("blocks")) {
            requireExactFields(
                block,
                Set.of(
                    "block_no", "read_order", "type", "parent_no",
                    "heading_level", "text", "confidence", "anchors"
                ),
                code
            );
            requireArray(block.get("anchors"), code);
            for (JsonNode anchor : block.get("anchors")) {
                validateAnchorShape(anchor, code);
            }
        }

        requireArray(node.get("assets"), code);
        for (JsonNode asset : node.get("assets")) {
            requireExactFields(
                asset,
                Set.of(
                    "block_no", "asset_type", "path",
                    "mime_type", "caption", "confidence"
                ),
                code
            );
        }

        JsonNode quality = node.get("quality");
        requireExactFields(
            quality,
            Set.of(
                "quality_score", "unit", "checked", "warned",
                "rule_ver", "checks", "issues"
            ),
            code
        );
        requireExactFields(
            quality.get("checks"),
            Set.of("schema", "anchors", "links"),
            code
        );
        requireArray(quality.get("issues"), code);
        for (JsonNode issue : quality.get("issues")) {
            requireExactFields(
                issue,
                Set.of(
                    "issue_no", "block_no", "part_no",
                    "rule_code", "severity", "reason"
                ),
                code
            );
        }
    }

    private void validateAnchorShape(JsonNode anchor, String code) {
        if (anchor == null || !anchor.isObject()) {
            throw invalid(code);
        }
        JsonNode kindNode = anchor.get("kind");
        if (kindNode == null || !kindNode.isTextual()) {
            throw invalid(code);
        }
        switch (kindNode.asText()) {
            case "PAGE" -> requireExactFields(
                anchor,
                Set.of("part_no", "kind", "page_no", "bbox"),
                code
            );
            case "GRID" -> requireAllowedFields(
                anchor,
                Set.of(
                    "part_no", "kind", "sheet_name", "cell_range"
                ),
                Set.of("part_no", "kind", "cell_range"),
                code
            );
            case "NODE" -> requireExactFields(
                anchor,
                Set.of("part_no", "kind", "node_path"),
                code
            );
            default -> throw invalid(code);
        }
    }

    private void validateStepsShape(JsonNode node) {
        requireArray(node, "CANDIDATE_STEPS_INVALID");
        for (JsonNode step : node) {
            validateStepShape(step, "CANDIDATE_STEPS_INVALID");
        }
    }

    private void validateSnapshotShape(JsonNode node) {
        requireExactFields(
            node,
            Set.of(
                "snapshot_ver", "request_no", "schema_ver",
                "parser_ver", "template_ver", "rule_ver", "step",
                "document_before", "document_after", "input"
            ),
            "CANDIDATE_SNAPSHOT_INVALID"
        );
        validateStepShape(
            node.get("step"),
            "CANDIDATE_SNAPSHOT_INVALID"
        );
    }

    private void validateStepShape(JsonNode step, String code) {
        requireExactFields(
            step,
            Set.of(
                "step_no", "attempt", "step_code", "outcome",
                "before_value", "after_value", "reason",
                "can_restore", "call_kind", "started_at", "ended_at"
            ),
            code
        );
    }

    private void requireArray(JsonNode node, String code) {
        if (node == null || !node.isArray()) {
            throw invalid(code);
        }
    }

    private void requireExactFields(
        JsonNode node,
        Set<String> required,
        String code
    ) {
        requireAllowedFields(node, required, required, code);
    }

    private void requireAllowedFields(
        JsonNode node,
        Set<String> allowed,
        Set<String> required,
        String code
    ) {
        if (node == null || !node.isObject()) {
            throw invalid(code);
        }
        Set<String> actual = new HashSet<>();
        node.fieldNames().forEachRemaining(actual::add);
        if (!allowed.containsAll(actual)
            || !actual.containsAll(required)) {
            throw invalid(code);
        }
    }

    private void validatePreview(
        ZipFile zip,
        ZipEntry entry,
        String path
    ) {
        String lower = path.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".txt")) {
            RawEntry raw = readBounded(
                zip,
                entry,
                properties.maxJsonBytes(),
                "BUNDLE_INVALID"
            );
            try {
                String text = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(raw.bytes()))
                    .toString();
                if (text.indexOf('\0') >= 0) {
                    throw invalid("BUNDLE_INVALID");
                }
            } catch (CharacterCodingException ex) {
                throw invalid("BUNDLE_INVALID");
            }
            return;
        }

        byte[] header = new byte[12];
        int length = 0;
        try (InputStream input = zip.getInputStream(entry)) {
            while (length < header.length) {
                int read = input.read(
                    header,
                    length,
                    header.length - length
                );
                if (read == -1) {
                    break;
                }
                length += read;
            }
        } catch (IOException ex) {
            throw invalid("BUNDLE_INVALID");
        }

        boolean valid;
        if (lower.endsWith(".png")) {
            valid = length >= 8
                && header[0] == (byte) 0x89
                && header[1] == 0x50
                && header[2] == 0x4E
                && header[3] == 0x47
                && header[4] == 0x0D
                && header[5] == 0x0A
                && header[6] == 0x1A
                && header[7] == 0x0A;
        } else if (lower.endsWith(".jpg")
            || lower.endsWith(".jpeg")) {
            valid = length >= 3
                && header[0] == (byte) 0xFF
                && header[1] == (byte) 0xD8
                && header[2] == (byte) 0xFF;
        } else {
            valid = length >= 12
                && header[0] == 'R'
                && header[1] == 'I'
                && header[2] == 'F'
                && header[3] == 'F'
                && header[8] == 'W'
                && header[9] == 'E'
                && header[10] == 'B'
                && header[11] == 'P';
        }
        if (!valid) {
            throw invalid("BUNDLE_INVALID");
        }
    }

    private long addLimited(
        long current,
        long addition,
        long limit,
        String code
    ) {
        try {
            long value = Math.addExact(current, addition);
            if (value > limit) {
                throw invalid(code);
            }
            return value;
        } catch (ArithmeticException ex) {
            throw invalid(code);
        }
    }

    private MessageDigest sha256() {
        try {
            return MessageDigest.getInstance("SHA-256");
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    private CandidateValidationException invalid(String code) {
        return new CandidateValidationException(code);
    }

    private record RawEntry(
        byte[] bytes,
        long size,
        byte[] digest
    ) {

        private RawEntry(byte[] bytes, byte[] digest) {
            this(bytes, bytes.length, digest);
        }

        private String sha256() {
            return HexFormat.of().formatHex(digest);
        }
    }
}
