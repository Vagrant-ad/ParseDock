package org.parsedock.evaluation.model;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;

import java.util.List;

@JsonIgnoreProperties(ignoreUnknown = true)
public record EvaluationManifest(
    @JsonProperty("dataset_ver") String datasetVer,
    String status,
    List<Case> cases
) {

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Case(
        @JsonProperty("case_code") String caseCode,
        String format,
        String extension,
        String route,
        Integer pages,
        String source,
        String sha256,
        String status
    ) {
    }
}
