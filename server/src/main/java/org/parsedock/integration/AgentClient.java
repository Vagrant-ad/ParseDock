package org.parsedock.integration;

import java.nio.file.Path;
import java.util.Optional;

public interface AgentClient {

    boolean isReachable();

    ProbeResult probe(Path file);

    Optional<WorkerSnapshot> findWorker(String requestNo);

    WorkerStartResult startRun(Path sourceFile, InternalMeta meta);

    default void cancelRun(String requestNo) {
    }

    BundleDownload downloadBundle(String requestNo, long maxBytes);

    ReplayDiff replay(Path snapshot, int stepNo, String ruleVer);
}
