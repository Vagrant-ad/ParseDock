package org.parsedock.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.integration.AgentClient;
import org.parsedock.integration.HttpAgentClient;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.client.RestClient;

@Configuration
public class IntegrationConfig {

    @Bean
    public AgentClient agentClient(
        ParseDockProperties properties,
        RestClient.Builder restClientBuilder,
        ObjectMapper objectMapper
    ) {
        return new HttpAgentClient(
            properties.agent(),
            restClientBuilder,
            objectMapper
        );
    }
}
