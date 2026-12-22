package org.parsedock.file.storage;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

public class LocalObjectStorage implements ObjectStorage {

    private final Path root;

    public LocalObjectStorage(String rootPath) throws IOException {
        this.root = Path.of(rootPath).toAbsolutePath().normalize();
        Files.createDirectories(this.root);
    }

    @Override
    public void store(String objectKey, InputStream input) throws IOException {
        Path target = resolveSafe(objectKey);
        Files.createDirectories(target.getParent());
        Files.copy(input, target, StandardCopyOption.REPLACE_EXISTING);
    }

    @Override
    public InputStream open(String objectKey) throws IOException {
        Path target = resolveSafe(objectKey);
        if (!Files.isRegularFile(target)) {
            throw new IOException("Object not found: " + objectKey);
        }
        return Files.newInputStream(target);
    }

    @Override
    public boolean exists(String objectKey) {
        try {
            return Files.isRegularFile(resolveSafe(objectKey));
        } catch (IllegalArgumentException ex) {
            return false;
        }
    }

    @Override
    public void delete(String objectKey) throws IOException {
        Files.deleteIfExists(resolveSafe(objectKey));
    }

    @Override
    public boolean isReady() {
        try {
            return Files.isDirectory(root)
                && Files.isReadable(root)
                && Files.isWritable(root);
        } catch (SecurityException ex) {
            return false;
        }
    }

    private Path resolveSafe(String objectKey) {
        if (objectKey == null || objectKey.isBlank()) {
            throw new IllegalArgumentException("Object key must not be blank");
        }

        Path relative;
        try {
            relative = Path.of(objectKey);
        } catch (InvalidPathException ex) {
            throw new IllegalArgumentException("Invalid object key", ex);
        }

        if (relative.isAbsolute()) {
            throw new IllegalArgumentException("Object key must be relative");
        }

        for (Path part : relative) {
            if ("..".equals(part.toString())) {
                throw new IllegalArgumentException("Object key must not contain '..'");
            }
        }

        Path target = root.resolve(relative).normalize();
        if (!target.startsWith(root) || target.equals(root)) {
            throw new IllegalArgumentException("Object key escapes storage root");
        }
        return target;
    }
}
