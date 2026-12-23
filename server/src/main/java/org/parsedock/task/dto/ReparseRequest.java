package org.parsedock.task.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

public class ReparseRequest {

    private String schemaVer;
    private Config config;
    private boolean unknownField;

    public ReparseRequest() {
    }

    @JsonProperty("schema_ver")
    @NotNull
    @Pattern(regexp = "1\\.0")
    public String getSchemaVer() {
        return schemaVer;
    }


    @JsonProperty("schema_ver")
    public void setSchemaVer(String schemaVer) {
        this.schemaVer = schemaVer;
    }

    @JsonProperty("config")
    @NotNull
    @Valid
    public Config getConfig() {
        return config;
    }

    @JsonProperty("config")
    public void setConfig(Config config) {
        this.config = config;
    }

    public String schemaVer() {
        return schemaVer;
    }

    public Config config() {
        return config;
    }

    @JsonAnySetter
    public void captureUnknownField(String name, Object value) {
        this.unknownField = true;
    }

    @JsonIgnore
    @AssertTrue(message = "请求包含不支持的字段")
    public boolean isNoUnknownFields() {
        return !unknownField;
    }

    public static class Config {

        private String route;
        private boolean unknownField;

        public Config() {
        }

        @NotNull
        @Pattern(regexp = "AUTO|TEXT|OCR|MIXED|NATIVE")
        public String getRoute() {
            return route;
        }

        public void setRoute(String route) {
            this.route = route;
        }

        public String route() {
            return route;
        }

        @JsonAnySetter
        public void captureUnknownField(String name, Object value) {
            this.unknownField = true;
        }

        @JsonIgnore
        @AssertTrue(message = "config 包含不支持的字段")
        public boolean isNoUnknownFields() {
            return !unknownField;
        }
    }
}
