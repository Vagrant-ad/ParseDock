ALTER TABLE source_file
  ADD COLUMN route_code VARCHAR(32) NOT NULL DEFAULT 'AUTO' AFTER format_code;

ALTER TABLE source_file
  ADD CONSTRAINT chk_source_file_route
    CHECK (route_code IN ('AUTO', 'TEXT', 'OCR', 'MIXED', 'NATIVE'));
