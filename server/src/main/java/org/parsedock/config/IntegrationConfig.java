package org.parsedock.config;

import org.parsedock.integration.AgentClient;
import org.parsedock.integration.HttpAgentClient;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class IntegrationConfig {

    @Bean
    public AgentClient agentClient(ParseDockProperties properties) {
        return new HttpAgentClient(properties.agent());
    }
}
