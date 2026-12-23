package org.parsedock.integration;

import java.nio.file.Path;

public interface AgentClient {

    boolean isReachable();

    ProbeResult probe(Path file);
}
