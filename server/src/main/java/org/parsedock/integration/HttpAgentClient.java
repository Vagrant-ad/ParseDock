package org.parsedock.integration;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.config.ParseDockProperties;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.util.StringUtils;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.http.HttpClient;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Optional;

public class HttpAgentClient implements AgentClient {

    private static final MediaType ZIP_MEDIA_TYPE =
        MediaType.parseMediaType("application/zip");
    private static final int ERROR_BODY_LIMIT = 64 * 1024;

    private final RestClient restClient;
    private final RestClient replayRestClient;
    private final ObjectMapper objectMapper;

    public HttpAgentClient(
        ParseDockProperties.Agent properties,
        RestClient.Builder restClientBuilder,
        ObjectMapper objectMapper
    ) {
        HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(properties.connectTimeout())
            .build();

        JdkClientHttpRequestFactory requestFactory =
            new JdkClientHttpRequestFactory(httpClient);
        requestFactory.setReadTimeout(properties.responseTimeout());

        HttpClient replayHttpClient = HttpClient.newBuilder()
            .connectTimeout(properties.connectTimeout())
            .build();
        JdkClientHttpRequestFactory replayRequestFactory =
            new JdkClientHttpRequestFactory(replayHttpClient);
        replayRequestFactory.setReadTimeout(properties.replayTimeout());

        RestClient.Builder builder = restClientBuilder
            .baseUrl(properties.baseUrl())
            .messageConverters(converters -> converters.add(
                0,
                new MappingJackson2HttpMessageConverter(objectMapper)
            ));

        if (StringUtils.hasText(properties.token())) {
            builder.defaultHeader(
                HttpHeaders.AUTHORIZATION,
                "Bearer " + properties.token()
            );
        }

        this.restClient = builder
            .requestFactory(requestFactory)
            .build();
        this.replayRestClient = builder
            .requestFactory(replayRequestFactory)
            .build();
        this.objectMapper = objectMapper;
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
            int status = ex.getStatusCode().value();
            return status != 401 && status != 403;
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
                throw unavailable("解析服务未返回探测结果", null);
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
            throw unavailable("解析预检服务暂不可用", null);
        } catch (ResourceAccessException ex) {
            throw unavailable("无法连接解析预检服务", null);
        } catch (RestClientException ex) {
            throw unavailable("解析预检服务返回无效结果", null);
        }
    }

    @Override
    public Optional<WorkerSnapshot> findWorker(String requestNo) {
        try {
            WorkerSnapshot result = restClient.get()
                .uri("/internal/v1/runs/{requestNo}", requestNo)
                .retrieve()
                .body(WorkerSnapshot.class);

            if (result == null) {
                throw protocolError("解析服务未返回运行状态", requestNo);
            }
            return Optional.of(result);
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == 404) {
                return Optional.empty();
            }
            throw mapResponseError(ex, requestNo);
        } catch (ResourceAccessException ex) {
            throw unavailable("无法连接解析执行服务", requestNo);
        } catch (RestClientException ex) {
            throw protocolError("解析执行状态响应无效", requestNo);
        }
    }

    @Override
    public WorkerStartResult startRun(Path sourceFile, InternalMeta meta) {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        HttpHeaders metaHeaders = new HttpHeaders();
        metaHeaders.setContentType(MediaType.APPLICATION_JSON);

        try {
            body.add("file", new FileSystemResource(sourceFile));
            body.add(
                "meta",
                new HttpEntity<>(
                    objectMapper.writeValueAsString(meta),
                    metaHeaders
                )
            );

            WorkerStartResult result = restClient.post()
                .uri("/internal/v1/runs")
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .body(body)
                .retrieve()
                .body(WorkerStartResult.class);

            if (result == null) {
                throw protocolError("解析服务未返回受理状态", meta.requestNo());
            }
            return result;
        } catch (JsonProcessingException ex) {
            throw protocolError("无法序列化内部运行参数", meta.requestNo());
        } catch (RestClientResponseException ex) {
            throw mapResponseError(ex, meta.requestNo());
        } catch (ResourceAccessException ex) {
            throw unavailable("无法连接解析执行服务", meta.requestNo());
        } catch (RestClientException ex) {
            throw protocolError("解析执行受理响应无效", meta.requestNo());
        }
    }

    @Override
    public void cancelRun(String requestNo) {
        try {
            restClient.post()
                .uri("/internal/v1/runs/{requestNo}/cancel", requestNo)
                .retrieve()
                .toBodilessEntity();
        } catch (RestClientResponseException ex) {
            if (ex.getStatusCode().value() == 404) {
                return;
            }
        } catch (RuntimeException ignored) {
            // 业务数据库已完成权威取消，Agent 通知失败不阻断取消响应
        }
    }

    @Override
    public BundleDownload downloadBundle(String requestNo, long maxBytes) {
        if (maxBytes <= 0) {
            throw new IllegalArgumentException("maxBytes must be positive");
        }

        Path target = null;
        try {
            target = Files.createTempFile("parsedock-bundle-", ".zip");
            Path destination = target;

            BundleDownload result = restClient.get()
                .uri(
                    "/internal/v1/runs/{requestNo}/bundle",
                    requestNo
                )
                .exchange((request, response) -> {
                    InputStream responseBody = response.getBody();
                    int status = response.getStatusCode().value();
                    if (status < 200 || status >= 300) {
                        byte[] errorBody = responseBody == null
                            ? new byte[0]
                            : responseBody.readNBytes(ERROR_BODY_LIMIT);
                        throw errorFromResponse(status, errorBody, requestNo);
                    }

                    MediaType contentType =
                        response.getHeaders().getContentType();
                    if (contentType == null
                        || !ZIP_MEDIA_TYPE.isCompatibleWith(contentType)) {
                        throw protocolError(
                            "候选包响应类型不是 application/zip",
                            requestNo
                        );
                    }

                    long contentLength =
                        response.getHeaders().getContentLength();
                    if (contentLength > maxBytes) {
                        throw bundleTooLarge(requestNo);
                    }

                    long total = copyBundle(
                        responseBody,
                        destination,
                        maxBytes,
                        requestNo
                    );
                    return new BundleDownload(destination, total);
                });

            if (result == null) {
                throw protocolError("解析服务未返回候选包", requestNo);
            }
            return result;
        } catch (AgentCallException ex) {
            deleteQuietly(target);
            throw ex;
        } catch (RestClientResponseException ex) {
            deleteQuietly(target);
            throw mapResponseError(ex, requestNo);
        } catch (ResourceAccessException ex) {
            deleteQuietly(target);
            throw unavailable("无法下载解析候选包", requestNo);
        } catch (RestClientException ex) {
            deleteQuietly(target);
            throw protocolError("候选包下载响应无效", requestNo);
        } catch (IOException ex) {
            deleteQuietly(target);
            throw unavailable("无法创建本地候选包临时文件", requestNo);
        }
    }

    @Override
    public ReplayDiff replay(
        Path snapshot,
        int stepNo,
        String ruleVer
    ) {
        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("snapshot", new FileSystemResource(snapshot));
        body.add("step_no", Integer.toString(stepNo));
        body.add("rule_ver", ruleVer);

        try {
            ReplayDiff result = replayRestClient.post()
                .uri("/internal/v1/replay")
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .body(body)
                .retrieve()
                .body(ReplayDiff.class);

            if (result == null) {
                throw protocolError("解析服务未返回回放结果", null);
            }
            return result;
        } catch (RestClientResponseException ex) {
            throw mapResponseError(ex, null);
        } catch (ResourceAccessException ex) {
            throw unavailable("无法连接解析回放服务", null);
        } catch (RestClientException ex) {
            throw protocolError("解析回放响应无效", null);
        }
    }

    private long copyBundle(
        InputStream input,
        Path target,
        long maxBytes,
        String requestNo
    ) {
        if (input == null) {
            throw protocolError("候选包响应内容为空", requestNo);
        }

        long total = 0;
        byte[] buffer = new byte[64 * 1024];
        try (
            InputStream source = input;
            OutputStream output = Files.newOutputStream(
                target,
                StandardOpenOption.TRUNCATE_EXISTING
            )
        ) {
            int read;
            while ((read = source.read(buffer)) != -1) {
                total += read;
                if (total > maxBytes) {
                    throw bundleTooLarge(requestNo);
                }
                output.write(buffer, 0, read);
            }
        } catch (AgentCallException ex) {
            throw ex;
        } catch (IOException ex) {
            throw unavailable("候选包传输中断", requestNo);
        }

        if (total == 0) {
            throw protocolError("候选包内容为空", requestNo);
        }
        return total;
    }

    private AgentCallException mapResponseError(
        RestClientResponseException ex,
        String fallbackRequestNo
    ) {
        return errorFromResponse(
            ex.getStatusCode().value(),
            ex.getResponseBodyAsByteArray(),
            fallbackRequestNo
        );
    }

    private AgentCallException errorFromResponse(
        int status,
        byte[] body,
        String fallbackRequestNo
    ) {
        AgentError error = parseError(body);
        String code = error != null && StringUtils.hasText(error.code())
            ? error.code()
            : defaultCode(status);
        String requestNo = error != null
            && StringUtils.hasText(error.requestNo())
            ? error.requestNo()
            : fallbackRequestNo;
        boolean retryable = error == null
            ? status >= 500 || status == 429
            : error.retryable();
        String message = error != null
            && StringUtils.hasText(error.message())
            ? error.message()
            : "解析服务请求失败";
        return new AgentCallException(
            status,
            code,
            message,
            retryable,
            requestNo
        );
    }

    private AgentError parseError(byte[] body) {
        if (body == null || body.length == 0) {
            return null;
        }
        try {
            return objectMapper.readValue(body, AgentError.class);
        } catch (IOException ex) {
            return null;
        }
    }

    private String defaultCode(int status) {
        if (status == 401 || status == 403) {
            return "AGENT_AUTH_FAILED";
        }
        if (status == 404) {
            return "RUN_NOT_FOUND";
        }
        if (status == 409) {
            return "AGENT_CONFLICT";
        }
        if (status == 413) {
            return "BUNDLE_TOO_LARGE";
        }
        if (status >= 500) {
            return "SERVICE_UNAVAILABLE";
        }
        return "AGENT_REJECTED";
    }

    private AgentCallException unavailable(
        String message,
        String requestNo
    ) {
        return new AgentCallException(
            503,
            "SERVICE_UNAVAILABLE",
            message,
            true,
            requestNo
        );
    }

    private AgentCallException protocolError(
        String message,
        String requestNo
    ) {
        return new AgentCallException(
            502,
            "AGENT_PROTOCOL_ERROR",
            message,
            false,
            requestNo
        );
    }

    private AgentCallException bundleTooLarge(String requestNo) {
        return new AgentCallException(
            413,
            "BUNDLE_TOO_LARGE",
            "候选包超过允许大小",
            false,
            requestNo
        );
    }

    private void deleteQuietly(Path file) {
        if (file == null) {
            return;
        }
        try {
            Files.deleteIfExists(file);
        } catch (IOException ignored) {
            // 临时文件清理失败不影响原始异常
        }
    }

    private record AgentError(
        @JsonProperty("request_no") String requestNo,
        String code,
        String message,
        boolean retryable
    ) {
    }
}
