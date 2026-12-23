ALTER TABLE parse_job
  ADD COLUMN worker_state VARCHAR(16) NULL AFTER status,
  ADD COLUMN candidate_bundle_key VARCHAR(512) NULL AFTER claim_token,
  ADD COLUMN candidate_bundle_sha256 BINARY(32) NULL AFTER candidate_bundle_key,
  ADD CONSTRAINT chk_parse_job_worker_state
    CHECK (
      worker_state IS NULL
      OR worker_state IN ('RUNNING', 'READY', 'FAILED')
    ),
  ADD UNIQUE KEY uk_parse_job_candidate_bundle_key (candidate_bundle_key),
  ADD KEY idx_parse_job_worker_poll
    (status, worker_state, lease_until, created_at, job_id);

ALTER TABLE process_step
  ADD COLUMN can_restore TINYINT(1) NOT NULL DEFAULT 0 AFTER after_value,
  ADD CONSTRAINT chk_process_step_can_restore
    CHECK (can_restore IN (0, 1));

UPDATE parse_job
SET worker_state = 'RUNNING'
WHERE status = 'RUNNING'
  AND worker_state IS NULL;

UPDATE parse_job
SET worker_state = 'FAILED'
WHERE status = 'FAILED'
  AND worker_state IS NULL;
