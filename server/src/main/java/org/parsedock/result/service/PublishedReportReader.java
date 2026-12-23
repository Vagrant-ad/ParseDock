package org.parsedock.result.service;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.parsedock.common.error.ApiException;
import org.parsedock.common.preview.PreviewPolicy;
import org.parsedock.result.dto.ResultDocumentResponse;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.util.List;

@Component
@Profile("!mock")
public class PublishedReportReader {

    private final ObjectMapper objectMapper;

    public PublishedReportReader(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public ParsedReport read(String checkReport) {
        try {
            JsonNode root = objectMapper.readTree(checkReport);
            if (root == null || !root.isObject()) {
                throw invalid();
            }
            JsonNode qualityNode = root.get("quality");
            JsonNode previewsNode = root.get("previews");
            if (qualityNode == null
                || !qualityNode.isObject()
                || previewsNode == null
                || !previewsNode.isArray()) {
                throw invalid();
            }

            ResultDocumentResponse.Quality quality =
                objectMapper.treeToValue(
                    qualityNode,
                    ResultDocumentResponse.Quality.class
                );
            for (JsonNode previewNode : previewsNode) {
                if (previewNode == null
                    || !previewNode.isObject()
                    || !previewNode.has("size_bytes")
                    || !previewNode.get("size_bytes").isIntegralNumber()) {
                    throw invalid();
                }
            }
            List<PreviewFile> previews = objectMapper.convertValue(
                previewsNode,
                objectMapper.getTypeFactory().constructCollectionType(
                    List.class,
                    PreviewFile.class
                )
            );
            if (quality == null
                || quality.checks() == null
                || quality.issues() == null
                || previews == null) {
                throw invalid();
            }
            for (PreviewFile preview : previews) {
                if (preview == null
                    || preview.path() == null
                    || !preview.path().startsWith("previews/")
                    || PreviewPolicy.describe(preview.path()).isEmpty()
                    || preview.objectKey() == null
                    || preview.sha256() == null
                    || !preview.sha256().matches("[0-9a-f]{64}")
                    || preview.sizeBytes() < 0) {
                    throw invalid();
                }
            }
            return new ParsedReport(quality, List.copyOf(previews));
        } catch (ApiException ex) {
            throw ex;
        } catch (JsonProcessingException ex) {
            throw invalid();
        } catch (IllegalArgumentException ex) {
            throw invalid();
        }
    }

    private ApiException invalid() {
        return new ApiException(
            HttpStatus.SERVICE_UNAVAILABLE,
            "RESULT_DATA_INVALID",
            "版本检查报告不可用",
            false
        );
    }

    public record ParsedReport(
        ResultDocumentResponse.Quality quality,
        List<PreviewFile> previews
    ) {
    }

    public record PreviewFile(
        @JsonProperty("path") String path,
        @JsonProperty("object_key") String objectKey,
        @JsonProperty("sha256") String sha256,
        @JsonProperty("size_bytes") long sizeBytes
    ) {
    }
}
