package org.parsedock.integration;

import org.parsedock.common.error.ApiException;
import org.parsedock.config.ParseDockProperties;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.util.StringUtils;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.net.http.HttpClient;
import java.nio.file.Path;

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
            return true;
        } catch (ResourceAccessException ex) {
            return false;
        } catch (RuntimeException ex) {
            return false;
        }
    }

    @Override
    public ProbeResult probe(Path file) {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new FileSystemResource(file));

        try {
            ProbeResult result = restClient.post()
                .uri("/internal/v1/probe")
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .body(body)
                .retrieve()
                .body(ProbeResult.class);

            if (result == null) {
                throw unavailable("解析服务未返回探测结果");
            }
            return result;
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == 415) {
                throw new ApiException(
                    HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                    "UNSUPPORTED_FORMAT",
                    "不支持的或损坏的文件格式",
                    false
                );
            }
            throw unavailable("解析预检服务暂不可用");
        } catch (ResourceAccessException ex) {
            throw unavailable("无法连接解析预检服务");
        }
    }

    private ApiException unavailable(String message) {
        return new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "SERVICE_UNAVAILABLE",
            message,
            true
        );
    }
}
