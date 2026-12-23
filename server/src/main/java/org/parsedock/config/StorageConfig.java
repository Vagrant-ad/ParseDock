package org.parsedock.config;

import org.parsedock.file.storage.LocalObjectStorage;
import org.parsedock.file.storage.ObjectStorage;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.io.IOException;

@Configuration
public class StorageConfig {

    @Bean
    public ObjectStorage objectStorage(ParseDockProperties properties)
        throws IOException {
        return new LocalObjectStorage(properties.storage().root());
    }
}
