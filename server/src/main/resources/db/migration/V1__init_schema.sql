-- ParseDock 15 张业务表初始化
-- MySQL 8.0.16+, InnoDB, utf8mb4

CREATE TABLE app_user (
                        user_id       VARCHAR(64)  NOT NULL,
                        username      VARCHAR(64)  NOT NULL,
                        password_hash VARCHAR(255) NOT NULL,
                        role          VARCHAR(16)  NOT NULL,
                        enabled       TINYINT(1)   NOT NULL DEFAULT 1,
                        created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                        PRIMARY KEY (user_id),
                        UNIQUE KEY uk_app_user_username (username),
                        CONSTRAINT chk_app_user_role CHECK (role IN ('USER', 'ADMIN')),
                        CONSTRAINT chk_app_user_enabled CHECK (enabled IN (0, 1))
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE run_policy (
                          policy_id    BIGINT       NOT NULL AUTO_INCREMENT,
                          model_mode   VARCHAR(12)  NOT NULL,
                          model_ver    VARCHAR(96)  NULL,
                          operator_id  VARCHAR(64)  NOT NULL,
                          effective_at DATETIME(3)  NOT NULL,
                          PRIMARY KEY (policy_id),
                          UNIQUE KEY uk_run_policy_effective_at (effective_at),
                          CONSTRAINT chk_run_policy_mode
                            CHECK (model_mode IN ('OFF', 'LOCAL', 'EXTERNAL')),
                          CONSTRAINT chk_run_policy_model_ver
                            CHECK (model_mode = 'OFF' OR (model_ver IS NOT NULL AND model_ver <> ''))
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE source_file (
                           file_id     BIGINT       NOT NULL AUTO_INCREMENT,
                           owner_id    VARCHAR(64)  NOT NULL,
                           file_name   VARCHAR(255) NOT NULL,
                           format_code VARCHAR(16)  NOT NULL,
                           size_bytes  BIGINT       NOT NULL,
                           sha256      BINARY(32)   NOT NULL,
                           object_key  VARCHAR(512) NOT NULL,
                           created_at  DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                           archived_at DATETIME(3)  NULL,
                           PRIMARY KEY (file_id),
                           UNIQUE KEY uk_source_file_object_key (object_key),
                           KEY idx_source_file_owner_sha (owner_id, sha256),
                           KEY idx_source_file_owner_created (owner_id, created_at),
                           CONSTRAINT fk_source_file_owner
                             FOREIGN KEY (owner_id) REFERENCES app_user (user_id)
                               ON DELETE RESTRICT ON UPDATE RESTRICT,
                           CONSTRAINT chk_source_file_size CHECK (size_bytes > 0)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE parse_task (
                          task_id     BIGINT      NOT NULL AUTO_INCREMENT,
                          file_id     BIGINT      NOT NULL,
                          created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                          archived_at DATETIME(3) NULL,
                          PRIMARY KEY (task_id),
                          UNIQUE KEY uk_parse_task_task_file (task_id, file_id),
                          KEY idx_parse_task_file_created (file_id, created_at),
                          CONSTRAINT fk_parse_task_file
                            FOREIGN KEY (file_id) REFERENCES source_file (file_id)
                              ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE parse_job (
                         job_id        BIGINT       NOT NULL AUTO_INCREMENT,
                         task_id       BIGINT       NOT NULL,
                         file_id       BIGINT       NOT NULL,
                         request_no    VARCHAR(64)  NOT NULL,
                         policy_id     BIGINT       NOT NULL,
                         parser_ver    VARCHAR(64)  NOT NULL,
                         api_ver       VARCHAR(32)  NOT NULL,
                         route_code    VARCHAR(32)  NULL,
                         status        VARCHAR(16)  NOT NULL DEFAULT 'QUEUED',
                         progress      TINYINT UNSIGNED NOT NULL DEFAULT 0,
                         error_code    VARCHAR(48)  NULL,
                         config        JSON         NOT NULL,
                         input_hash    BINARY(32)   NOT NULL,
                         lease_until   DATETIME(3)  NULL,
                         claim_token   VARCHAR(64)  NULL,
                         created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                         finished_at   DATETIME(3)  NULL,
                         PRIMARY KEY (job_id),
                         UNIQUE KEY uk_parse_job_request_no (request_no),
                         KEY idx_parse_job_task_history (task_id, created_at, job_id),
                         KEY idx_parse_job_queue (status, created_at, job_id),
                         KEY idx_parse_job_lease (status, lease_until),
                         KEY idx_parse_job_task_file (task_id, file_id),
                         CONSTRAINT fk_parse_job_task_file
                           FOREIGN KEY (task_id, file_id) REFERENCES parse_task (task_id, file_id)
                             ON DELETE RESTRICT ON UPDATE RESTRICT,
                         CONSTRAINT fk_parse_job_file
                           FOREIGN KEY (file_id) REFERENCES source_file (file_id)
                             ON DELETE RESTRICT ON UPDATE RESTRICT,
                         CONSTRAINT fk_parse_job_policy
                           FOREIGN KEY (policy_id) REFERENCES run_policy (policy_id)
                             ON DELETE RESTRICT ON UPDATE RESTRICT,
                         CONSTRAINT chk_parse_job_route
                           CHECK (route_code IS NULL OR route_code IN ('AUTO', 'TEXT', 'OCR', 'MIXED', 'NATIVE')),
                         CONSTRAINT chk_parse_job_status
                           CHECK (status IN ('QUEUED', 'RUNNING', 'DONE', 'WARNED', 'FAILED')),
                         CONSTRAINT chk_parse_job_progress CHECK (progress <= 100),
                         CONSTRAINT chk_parse_job_finished
                           CHECK (finished_at IS NULL OR finished_at >= created_at)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE result_rev (
                          job_id        BIGINT        NOT NULL,
                          rev_no        INT           NOT NULL,
                          restored_from INT           NULL,
                          schema_ver    VARCHAR(32)   NOT NULL,
                          check_report  JSON          NOT NULL,
                          quality_score DECIMAL(5,4)  NOT NULL,
                          published_at  DATETIME(3)   NOT NULL,
                          PRIMARY KEY (job_id, rev_no),
                          KEY idx_result_rev_restored (job_id, restored_from),
                          CONSTRAINT fk_result_rev_job
                            FOREIGN KEY (job_id) REFERENCES parse_job (job_id)
                              ON DELETE RESTRICT ON UPDATE RESTRICT,
                          CONSTRAINT fk_result_rev_restored
                            FOREIGN KEY (job_id, restored_from) REFERENCES result_rev (job_id, rev_no)
                              ON DELETE RESTRICT ON UPDATE RESTRICT,
                          CONSTRAINT chk_result_rev_no CHECK (rev_no > 0),
                          CONSTRAINT chk_result_rev_restored CHECK (restored_from IS NULL OR restored_from > 0),
                          CONSTRAINT chk_result_rev_quality CHECK (quality_score BETWEEN 0 AND 1)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE content_block (
                             job_id        BIGINT       NOT NULL,
                             rev_no        INT          NOT NULL,
                             block_no      INT          NOT NULL,
                             read_order    INT          NOT NULL,
                             block_type    VARCHAR(16)  NOT NULL,
                             parent_no     INT          NULL,
                             heading_level SMALLINT     NULL,
                             body_text     LONGTEXT     NULL,
                             confidence    DECIMAL(5,4) NULL,
                             PRIMARY KEY (job_id, rev_no, block_no),
                             UNIQUE KEY uk_content_block_read_order (job_id, rev_no, read_order),
                             KEY idx_content_block_parent (job_id, rev_no, parent_no),
                             CONSTRAINT fk_content_block_rev
                               FOREIGN KEY (job_id, rev_no) REFERENCES result_rev (job_id, rev_no)
                                 ON DELETE RESTRICT ON UPDATE RESTRICT,
                             CONSTRAINT fk_content_block_parent
                               FOREIGN KEY (job_id, rev_no, parent_no)
                                 REFERENCES content_block (job_id, rev_no, block_no)
                                 ON DELETE RESTRICT ON UPDATE RESTRICT,
                             CONSTRAINT chk_content_block_type
                               CHECK (block_type IN ('heading', 'paragraph', 'list', 'code', 'image', 'table', 'formula')),
                             CONSTRAINT chk_content_block_numbers
                               CHECK (block_no > 0 AND read_order > 0 AND (parent_no IS NULL OR parent_no > 0)),
                             CONSTRAINT chk_content_block_heading
                               CHECK (block_type <> 'heading' OR (heading_level IS NOT NULL AND heading_level > 0)),
                             CONSTRAINT chk_content_block_heading_level
                               CHECK (heading_level IS NULL OR heading_level > 0),
                             CONSTRAINT chk_content_block_confidence
                               CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE source_anchor (
                             job_id      BIGINT        NOT NULL,
                             rev_no      INT           NOT NULL,
                             block_no    INT           NOT NULL,
                             part_no     INT           NOT NULL,
                             kind        VARCHAR(12)   NOT NULL,
                             page_no     INT           NULL,
                             bbox        JSON          NULL,
                             sheet_name  VARCHAR(128)  NULL,
                             cell_range  VARCHAR(64)   NULL,
                             node_path   TEXT          NULL,
                             PRIMARY KEY (job_id, rev_no, block_no, part_no),
                             CONSTRAINT fk_source_anchor_block
                               FOREIGN KEY (job_id, rev_no, block_no)
                                 REFERENCES content_block (job_id, rev_no, block_no)
                                 ON DELETE RESTRICT ON UPDATE RESTRICT,
                             CONSTRAINT chk_source_anchor_kind CHECK (kind IN ('PAGE', 'GRID', 'NODE')),
                             CONSTRAINT chk_source_anchor_part CHECK (part_no > 0),
                             CONSTRAINT chk_source_anchor_fields
                               CHECK (
                                 (kind = 'PAGE' AND page_no IS NOT NULL AND page_no > 0 AND bbox IS NOT NULL)
                                   OR (kind = 'GRID' AND cell_range IS NOT NULL)
                                   OR (kind = 'NODE' AND node_path IS NOT NULL)
                                 )
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE asset (
                     job_id     BIGINT       NOT NULL,
                     rev_no     INT          NOT NULL,
                     block_no   INT          NOT NULL,
                     asset_type VARCHAR(16)  NOT NULL,
                     file_name  VARCHAR(255) NOT NULL,
                     object_key VARCHAR(512) NOT NULL,
                     sha256     BINARY(32)   NOT NULL,
                     mime_type  VARCHAR(96)  NOT NULL,
                     caption    TEXT         NULL,
                     confidence DECIMAL(5,4) NOT NULL,
                     PRIMARY KEY (job_id, rev_no, block_no),
                     KEY idx_asset_object_key (object_key),
                     CONSTRAINT fk_asset_block
                       FOREIGN KEY (job_id, rev_no, block_no)
                         REFERENCES content_block (job_id, rev_no, block_no)
                         ON DELETE RESTRICT ON UPDATE RESTRICT,
                     CONSTRAINT chk_asset_type
                       CHECK (asset_type IN ('IMAGE', 'TABLE', 'FORMULA')),
                     CONSTRAINT chk_asset_confidence CHECK (confidence BETWEEN 0 AND 1)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE quality_issue (
                             job_id     BIGINT      NOT NULL,
                             rev_no     INT         NOT NULL,
                             issue_no   INT         NOT NULL,
                             block_no   INT         NULL,
                             part_no    INT         NULL,
                             rule_code  VARCHAR(48) NOT NULL,
                             severity   VARCHAR(12) NOT NULL,
                             reason     TEXT        NOT NULL,
                             PRIMARY KEY (job_id, rev_no, issue_no),
                             KEY idx_quality_issue_block (job_id, rev_no, block_no),
                             KEY idx_quality_issue_anchor (job_id, rev_no, block_no, part_no),
                             CONSTRAINT fk_quality_issue_rev
                               FOREIGN KEY (job_id, rev_no) REFERENCES result_rev (job_id, rev_no)
                                 ON DELETE RESTRICT ON UPDATE RESTRICT,
                             CONSTRAINT fk_quality_issue_block
                               FOREIGN KEY (job_id, rev_no, block_no)
                                 REFERENCES content_block (job_id, rev_no, block_no)
                                 ON DELETE RESTRICT ON UPDATE RESTRICT,
                             CONSTRAINT fk_quality_issue_anchor
                               FOREIGN KEY (job_id, rev_no, block_no, part_no)
                                 REFERENCES source_anchor (job_id, rev_no, block_no, part_no)
                                 ON DELETE RESTRICT ON UPDATE RESTRICT,
                             CONSTRAINT chk_quality_issue_numbers
                               CHECK (issue_no > 0 AND (block_no IS NULL OR block_no > 0) AND (part_no IS NULL OR part_no > 0)),
                             CONSTRAINT chk_quality_issue_part
                               CHECK (part_no IS NULL OR block_no IS NOT NULL),
                             CONSTRAINT chk_quality_issue_severity
                               CHECK (severity IN ('INFO', 'WARN'))
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE process_step (
                            job_id       BIGINT       NOT NULL,
                            step_no      INT          NOT NULL,
                            step_code    VARCHAR(48)  NOT NULL,
                            attempt      SMALLINT UNSIGNED NOT NULL DEFAULT 1,
                            call_kind    VARCHAR(16)  NULL,
                            outcome      VARCHAR(12)  NOT NULL,
                            actor_id     VARCHAR(64)  NOT NULL,
                            before_value JSON         NULL,
                            after_value  JSON         NULL,
                            reason       TEXT         NOT NULL,
                            snapshot_key VARCHAR(512) NULL,
                            source_rev   INT          NULL,
                            output_rev   INT          NULL,
                            started_at   DATETIME(3)  NOT NULL,
                            ended_at     DATETIME(3)  NOT NULL,
                            PRIMARY KEY (job_id, step_no),
                            KEY idx_process_step_source (job_id, source_rev),
                            KEY idx_process_step_output (job_id, output_rev),
                            CONSTRAINT fk_process_step_job
                              FOREIGN KEY (job_id) REFERENCES parse_job (job_id)
                                ON DELETE RESTRICT ON UPDATE RESTRICT,
                            CONSTRAINT fk_process_step_source
                              FOREIGN KEY (job_id, source_rev) REFERENCES result_rev (job_id, rev_no)
                                ON DELETE RESTRICT ON UPDATE RESTRICT,
                            CONSTRAINT fk_process_step_output
                              FOREIGN KEY (job_id, output_rev) REFERENCES result_rev (job_id, rev_no)
                                ON DELETE RESTRICT ON UPDATE RESTRICT,
                            CONSTRAINT chk_process_step_numbers
                              CHECK (step_no > 0 AND attempt > 0),
                            CONSTRAINT chk_process_step_call_kind
                              CHECK (call_kind IS NULL OR call_kind IN ('OCR_LOCAL', 'LLM_LOCAL', 'EXTERNAL')),
                            CONSTRAINT chk_process_step_outcome
                              CHECK (outcome IN ('OK', 'FAILED', 'BLOCKED')),
                            CONSTRAINT chk_process_step_time CHECK (ended_at >= started_at)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE eval_plan (
                         plan_id      BIGINT       NOT NULL AUTO_INCREMENT,
                         dataset_ver  VARCHAR(96)  NOT NULL,
                         manifest_key VARCHAR(512) NOT NULL,
                         metric_ver   VARCHAR(64)  NOT NULL,
                         script_ver   VARCHAR(64)  NOT NULL,
                         policy_id    BIGINT       NOT NULL,
                         environment  JSON         NOT NULL,
                         created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                         PRIMARY KEY (plan_id),
                         KEY idx_eval_plan_policy (policy_id),
                         CONSTRAINT fk_eval_plan_policy
                           FOREIGN KEY (policy_id) REFERENCES run_policy (policy_id)
                             ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE eval_run (
                        run_id         BIGINT       NOT NULL AUTO_INCREMENT,
                        plan_id        BIGINT       NOT NULL,
                        baseline_id    BIGINT       NULL,
                        parser_ver     VARCHAR(64)  NOT NULL,
                        status         VARCHAR(16)  NOT NULL DEFAULT 'QUEUED',
                        created_at     DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
                        finished_at    DATETIME(3)  NULL,
                        failure_reason VARCHAR(512) NULL,
                        PRIMARY KEY (run_id),
                        UNIQUE KEY uk_eval_run_plan_run (plan_id, run_id),
                        KEY idx_eval_run_plan_created (plan_id, created_at),
                        KEY idx_eval_run_baseline (plan_id, baseline_id),
                        CONSTRAINT fk_eval_run_plan
                          FOREIGN KEY (plan_id) REFERENCES eval_plan (plan_id)
                            ON DELETE RESTRICT ON UPDATE RESTRICT,
                        CONSTRAINT fk_eval_run_baseline
                          FOREIGN KEY (plan_id, baseline_id) REFERENCES eval_run (plan_id, run_id)
                            ON DELETE RESTRICT ON UPDATE RESTRICT,
                        CONSTRAINT chk_eval_run_status
                          CHECK (status IN ('QUEUED', 'RUNNING', 'DONE', 'FAILED')),
                        CONSTRAINT chk_eval_run_finished
                          CHECK (finished_at IS NULL OR finished_at >= created_at)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE eval_case (
                         run_id   BIGINT       NOT NULL,
                         case_code VARCHAR(96) NOT NULL,
                         job_id   BIGINT       NOT NULL,
                         rev_no   INT          NULL,
                         verdict  VARCHAR(12)  NOT NULL DEFAULT 'PENDING',
                         detail   JSON         NULL,
                         PRIMARY KEY (run_id, case_code),
                         UNIQUE KEY uk_eval_case_job (job_id),
                         KEY idx_eval_case_job_rev (job_id, rev_no),
                         KEY idx_eval_case_run_verdict (run_id, verdict, case_code),
                         CONSTRAINT fk_eval_case_run
                           FOREIGN KEY (run_id) REFERENCES eval_run (run_id)
                             ON DELETE RESTRICT ON UPDATE RESTRICT,
                         CONSTRAINT fk_eval_case_job
                           FOREIGN KEY (job_id) REFERENCES parse_job (job_id)
                             ON DELETE RESTRICT ON UPDATE RESTRICT,
                         CONSTRAINT fk_eval_case_rev
                           FOREIGN KEY (job_id, rev_no) REFERENCES result_rev (job_id, rev_no)
                             ON DELETE RESTRICT ON UPDATE RESTRICT,
                         CONSTRAINT chk_eval_case_verdict
                           CHECK (verdict IN ('PENDING', 'PASS', 'FAIL', 'ERROR'))
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE eval_metric (
                           run_id       BIGINT        NOT NULL,
                           metric_code  VARCHAR(64)   NOT NULL,
                           metric_value DECIMAL(18,8) NULL,
                           unit_code    VARCHAR(12)   NOT NULL,
                           sample_count INT           NOT NULL,
                           evidence     JSON          NOT NULL,
                           PRIMARY KEY (run_id, metric_code),
                           CONSTRAINT fk_eval_metric_run
                             FOREIGN KEY (run_id) REFERENCES eval_run (run_id)
                               ON DELETE RESTRICT ON UPDATE RESTRICT,
                           CONSTRAINT chk_eval_metric_unit
                             CHECK (unit_code IN ('RATIO', 'SECOND')),
                           CONSTRAINT chk_eval_metric_count CHECK (sample_count >= 0)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;
