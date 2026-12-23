package org.parsedock.integration;

import org.parsedock.config.ParseDockProperties;
import org.springframework.http.HttpHeaders;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.util.StringUtils;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.net.http.HttpClient;

public class HttpAgentClient implements AgentClient {

    private final RestClient restClient;

    public HttpAgentClient(ParseDockProperties.Agent properties) {
        HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(properties.connectTimeout())
            .build();

        JdkClientHttpRequestFactory requestFactory =
            new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(properties.responseTimeout());

        RestClient.Builder builder = RestClient.builder()
            .requestFactory(requestFactory)
            .baseUrl(properties.baseUrl());

        if (StringUtils.hasText(properties.token())) {
            builder.defaultHeader(
                HttpHeaders.AUTHORIZATION,
                "Bearer " + properties.token()
            );
        }

        this.restClient = builder.build();
    }

    @Override
    public boolean isReachable() {
        try {
            restClient.get()
                .uri("/")
                .retrieve()
                .toBodilessEntity();
            return true;
        } catch (RestClientResponseException ex) {
            // 服务返回了 HTTP 响应，说明端口和进程可达。
            return true;
        } catch (ResourceAccessException ex) {
            return false;
        } catch (RuntimeException ex) {
            return false;
        }
    }
}
