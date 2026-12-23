package org.parsedock.publish;

import org.parsedock.integration.AgentStep;

import java.nio.file.Path;
import java.util.List;
import java.util.Map;

public record CandidateBundle(
    Path zipFile,
    CandidateManifest manifest,
    CandidateDocument candidate,
    List<AgentStep> steps,
    Map<Integer, StepSnapshot> stepSnapshots,
    Map<String, CandidateDocument> snapshotCandidates,
    Map<String, BundleFileInfo> files
) {

    public record BundleFileInfo(
        String path,
        String sha256,
        long sizeBytes
    ) {
    }
}
