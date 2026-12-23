package org.parsedock.result.service;

import org.parsedock.file.storage.ObjectStorage;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

@Component
@Profile("!mock")
public class StoredObjectReader {

    private final ObjectStorage objectStorage;

    public StoredObjectReader(ObjectStorage objectStorage) {
        this.objectStorage = objectStorage;
    }

    public boolean existsPublished(String objectKey, String requestNo) {
        validatePublicationPrefix(objectKey, requestNo);
        return objectStorage.exists(objectKey);
    }

    public VerifiedObject verifyPublished(
        String objectKey,
        String requestNo,
        byte[] expectedSha256,
        long expectedSize
    ) {
        validatePublicationPrefix(objectKey, requestNo);
        if (expectedSha256 == null || expectedSha256.length != 32) {
            throw new StoredObjectException(
                StoredObjectException.Reason.INTEGRITY
            );
        }
        if (!objectStorage.exists(objectKey)) {
            throw new StoredObjectException(
                StoredObjectException.Reason.MISSING
            );
        }

        try (InputStream input = objectStorage.open(objectKey)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total = Math.addExact(total, read);
                digest.update(buffer, 0, read);
            }
            byte[] actual = digest.digest();
            if (!MessageDigest.isEqual(expectedSha256, actual)
                || (expectedSize >= 0 && expectedSize != total)) {
                throw new StoredObjectException(
                    StoredObjectException.Reason.INTEGRITY
                );
            }
            return new VerifiedObject(
                objectKey,
                total,
                actual,
                HexFormat.of().formatHex(actual)
            );
        } catch (StoredObjectException ex) {
            throw ex;
        } catch (ArithmeticException ex) {
            throw new StoredObjectException(
                StoredObjectException.Reason.INTEGRITY
            );
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        } catch (IOException ex) {
            throw new StoredObjectException(
                StoredObjectException.Reason.UNAVAILABLE
            );
        }
    }

    public VerifiedObject verifyPublished(
        String objectKey,
        String requestNo,
        String expectedSha256Hex,
        long expectedSize
    ) {
        if (expectedSha256Hex == null
            || !expectedSha256Hex.matches("[0-9a-f]{64}")) {
            throw new StoredObjectException(
                StoredObjectException.Reason.INTEGRITY
            );
        }
        return verifyPublished(
            objectKey,
            requestNo,
            HexFormat.of().parseHex(expectedSha256Hex),
            expectedSize
        );
    }

    public void writePublishedTo(
        String objectKey,
        String requestNo,
        OutputStream output
    ) throws IOException {
        validatePublicationPrefix(objectKey, requestNo);
        try (InputStream input = objectStorage.open(objectKey)) {
            input.transferTo(output);
        }
    }

    public void writeVerifiedTo(
        String objectKey,
        String requestNo,
        byte[] expectedSha256,
        long expectedSize,
        OutputStream output
    ) throws IOException {
        validatePublicationPrefix(objectKey, requestNo);
        if (expectedSha256 == null || expectedSha256.length != 32) {
            throw new StoredObjectException(
                StoredObjectException.Reason.INTEGRITY
            );
        }
        if (!objectStorage.exists(objectKey)) {
            throw new StoredObjectException(
                StoredObjectException.Reason.MISSING
            );
        }
        try (InputStream input = objectStorage.open(objectKey)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int read;
            while ((read = input.read(buffer)) != -1) {
                total = Math.addExact(total, read);
                digest.update(buffer, 0, read);
                output.write(buffer, 0, read);
            }
            if (!MessageDigest.isEqual(
                expectedSha256,
                digest.digest()
            ) || (expectedSize >= 0 && expectedSize != total)) {
                throw new StoredObjectException(
                    StoredObjectException.Reason.INTEGRITY
                );
            }
        } catch (StoredObjectException ex) {
            throw ex;
        } catch (ArithmeticException ex) {
            throw new StoredObjectException(
                StoredObjectException.Reason.INTEGRITY
            );
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }

    public void validatePublicationPrefix(
        String objectKey,
        String requestNo
    ) {
        if (objectKey == null
            || requestNo == null
            || !objectKey.startsWith(
                "published/" + requestNo + "/"
            )) {
            throw new StoredObjectException(
                StoredObjectException.Reason.INTEGRITY
            );
        }
    }

    public record VerifiedObject(
        String objectKey,
        long sizeBytes,
        byte[] sha256,
        String sha256Hex
    ) {
    }
}
