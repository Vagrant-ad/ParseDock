package org.parsedock.file.storage;

import java.io.IOException;
import java.io.InputStream;

public interface ObjectStorage {

    void store(String objectKey, InputStream input) throws IOException;

    InputStream open(String objectKey) throws IOException;

    boolean exists(String objectKey);

    void delete(String objectKey) throws IOException;

    boolean isReady();
}
