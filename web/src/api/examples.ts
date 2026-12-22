import type { Handoff, Manifest, Run } from "../types/api";

export const MANIFEST_EXAMPLE: Manifest = {
  name: "parser.document",
  api: "/v1/parse",
  schema_ver: "1.0",
  health: "/v1/health",
  handoffs: ["/v1/handoff/table", "/v1/handoff/chart"],
};

export const ACCEPTED_EXAMPLE: Run = {
  request_no: "REQ-0246",
  rev_no: null,
  task_id: "41",
  file_id: "17",
  status: "QUEUED",
  progress: 0,
  error_code: null,
};

export const TABLE_HANDOFF_EXAMPLE: Handoff = {
  schema_ver: "1.0",
  request_no: "REQ-0246",
  rev_no: 1,
  block_no: 3,
  asset_type: "TABLE",
  path: "assets/3.csv",
  mime_type: "text/csv",
  caption: "跨页压力表",
  confidence: 0.72,
  anchors: [
    { part_no: 1, kind: "PAGE", page_no: 1, bbox: [0.1, 0.3, 0.9, 0.55] },
    { part_no: 2, kind: "PAGE", page_no: 2, bbox: [0.1, 0.3, 0.9, 0.55] },
  ],
  download: "/v1/runs/REQ-0246/revisions/1/assets/3",
} as Handoff;

export const CHART_HANDOFF_EXAMPLE: Handoff = {
  schema_ver: "1.0",
  request_no: "REQ-0246",
  rev_no: 1,
  block_no: 2,
  asset_type: "IMAGE",
  path: "assets/2.png",
  mime_type: "image/png",
  caption: "压力趋势图",
  confidence: 0.98,
  anchors: [{ part_no: 1, kind: "PAGE", page_no: 1, bbox: [0.1, 0.1, 0.8, 0.25] }],
  download: "/v1/runs/REQ-0246/revisions/1/assets/2",
} as Handoff;