ALTER TABLE eval_run
  ADD COLUMN operator_id VARCHAR(64) NULL AFTER plan_id,
  ADD COLUMN claim_token VARCHAR(64) NULL AFTER failure_reason,
  ADD COLUMN lease_until DATETIME(3) NULL AFTER claim_token,
  ADD KEY idx_eval_run_queue (status, lease_until),
  ADD CONSTRAINT fk_eval_run_operator
    FOREIGN KEY (operator_id) REFERENCES app_user (user_id)
      ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE eval_case
  DROP FOREIGN KEY fk_eval_case_job,
  MODIFY COLUMN job_id BIGINT NULL;

ALTER TABLE eval_case
  ADD CONSTRAINT fk_eval_case_job
    FOREIGN KEY (job_id) REFERENCES parse_job (job_id)
      ON DELETE RESTRICT ON UPDATE RESTRICT;
