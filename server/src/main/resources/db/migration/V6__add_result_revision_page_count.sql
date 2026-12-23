ALTER TABLE result_rev
  ADD COLUMN page_count INT NULL AFTER schema_ver;

UPDATE result_rev rr
  JOIN parse_job pj ON pj.job_id = rr.job_id
  JOIN source_file sf ON sf.file_id = pj.file_id
  LEFT JOIN (
    SELECT job_id, rev_no, MAX(page_no) AS max_page
    FROM source_anchor
    WHERE kind = 'PAGE'
    GROUP BY job_id, rev_no
  ) page_anchor
    ON page_anchor.job_id = rr.job_id
   AND page_anchor.rev_no = rr.rev_no
SET rr.page_count = CASE
  WHEN sf.format_code IN (
    'PDF', 'PPTX', 'PPT', 'PNG', 'JPEG', 'TIFF', 'BMP', 'WEBP'
  )
    THEN COALESCE(page_anchor.max_page, 1)
  ELSE NULL
END;

ALTER TABLE result_rev
  ADD CONSTRAINT chk_result_rev_page_count
    CHECK (page_count IS NULL OR page_count > 0);
