package org.parsedock.publish;

import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;

public record PublishedCheckReport(
    @JsonProperty("schema_ver") String schemaVer,
    @JsonProperty("bundle_sha256") String bundleSha256,
    @JsonProperty("checks") Checks checks,
    @JsonProperty("quality") CandidateDocument.Quality quality,
    @JsonProperty("previews") List<Preview> previews
) {

    public record Checks(
        @JsonProperty("manifest") boolean manifest,
        @JsonProperty("schema") boolean schema,
        @JsonProperty("anchors") boolean anchors,
        @JsonProperty("links") boolean links,
        @JsonProperty("steps") boolean steps,
        @JsonProperty("snapshots") boolean snapshots
    ) {
    }

    public record Preview(
        @JsonProperty("path") String path,
        @JsonProperty("object_key") String objectKey,
        @JsonProperty("sha256") String sha256,
        @JsonProperty("size_bytes") long sizeBytes
    ) {
    }
}
