export type Role = "USER" | "ADMIN";
export type AccessLevel = "full" | "location" | "denied";
export type RouteCode = "AUTO" | "TEXT" | "OCR" | "MIXED" | "NATIVE";
export type RunStatus = "QUEUED" | "RUNNING" | "DONE" | "WARNED" | "FAILED";
export type ModelMode = "OFF" | "LOCAL" | "EXTERNAL";
export type MetricUnit = "RATIO" | "SECOND";
export type CaseVerdict = "PENDING" | "PASS" | "FAIL" | "ERROR";
export type EvalStatus = "QUEUED" | "RUNNING" | "DONE" | "FAILED";
export type SchemaVersion = "1.0";
export type BlockType = "heading" | "paragraph" | "list" | "code" | "image" | "table" | "formula";
export type AssetType = "TABLE" | "IMAGE" | "FORMULA";
export type QualityUnit = "page" | "block";
export type QualitySeverity = "WARN" | "INFO";
export type ExportPart = "zip" | "ir" | "body" | "assets" | "quality" | "steps" | "manifest";
export type BBox = [number, number, number, number];

export interface Page<T> {
  items: T[];
  total: number;
}

export interface ApiErrorBody {
  request_no: string | null;
  code: string;
  message: string;
  retryable: boolean;
}

export interface User {
  user_id: string;
  username: string;
  role: Role;
}

export interface Account extends User {
  enabled: boolean;
}

export interface Credentials {
  username: string;
  password: string;
}

export interface ChangePasswordPayload {
  current_password: string;
  new_password: string;
}

export interface Csrf {
  token: string;
}

export interface Health {
  ready: boolean;
}

export interface FileInfo {
  file_id: string;
  file_name: string;
  format_code: string;
  route_code: RouteCode;
  size_bytes: number;
  archived?: boolean;
}

export interface Archive {
  archived: boolean;
}

export interface ParseConfig {
  route: RouteCode;
}

export interface CreatePayload {
  file_id: string;
  schema_ver: SchemaVersion;
  config: ParseConfig;
}

export interface ReparsePayload {
  schema_ver: SchemaVersion;
  config: ParseConfig;
}

export interface Run {
  request_no: string;
  task_id: string;
  file_id: string;
  rev_no: number | null;
  status: RunStatus;
  progress: number;
  error_code: string | null;
  archived?: boolean;
  access_level?: AccessLevel;
}

export interface Revision {
  rev_no: number;
  published_at: string;
  page_count?: number;
  restored_from: number | null;
  access_level?: AccessLevel;
}

export interface Step {
  step_no: number;
  attempt: number;
  step_code: string;
  outcome: "OK" | "FAILED" | "BLOCKED";
  before_value: unknown;
  after_value: unknown;
  reason: string;
  can_restore: boolean;
  call_kind: "OCR_LOCAL" | "LLM_LOCAL" | "EXTERNAL" | null;
  started_at?: string;
  ended_at?: string;
}

export interface Diff {
  step_no: number;
  original: unknown;
  replayed: unknown;
  changed: boolean;
}

export type RestorePayload =
  | { expected_rev: number; source_rev: number }
  | { expected_rev: number; step_no: number };

export interface Manifest {
  name: "parser.document";
  api: string;
  schema_ver: "1.0";
  health: string;
  handoffs: string[];
}

export type Anchor =
  | { part_no: number; kind: "PAGE"; page_no: number; bbox: BBox }
  | { part_no: number; kind: "GRID"; sheet_name?: string; cell_range: string }
  | { part_no: number; kind: "NODE"; node_path: string };

export interface Block {
  block_no: number;
  read_order: number;
  type: BlockType;
  parent_no: number | null;
  heading_level: number | null;
  text: string;
  confidence: number | null;
  anchors: Anchor[];
}

export interface Asset {
  block_no: number;
  asset_type: AssetType;
  path: string;
  mime_type: string;
  caption: string;
  confidence: number;
}

export interface QualityChecks {
  schema: boolean;
  anchors: boolean;
  links: boolean;
}

export interface QualityIssue {
  issue_no: number;
  block_no: number | null;
  part_no: number | null;
  rule_code: string;
  severity: QualitySeverity;
  reason: string;
}

export interface Quality {
  quality_score: number;
  unit: QualityUnit;
  checked: number;
  warned: number;
  rule_ver: string;
  checks: QualityChecks;
  issues: QualityIssue[];
}

export interface IR {
  request_no: string;
  schema_ver: SchemaVersion;
  page_count?: number | null;
  blocks: Block[];
  assets: Asset[];
  quality: Quality;
  rev_no: number;
}

export interface PreviewQuery {
  page_no?: number;
  node_path?: string;
  sheet_name?: string;
  cell_range?: string;
}

export interface LocationRule {
  rule_code: string;
  anchors: Anchor[];
}

export interface LocationResult {
  request_no: string;
  rev_no: number;
  locations: LocationRule[];
}

export interface Handoff {
  request_no: string;
  rev_no: number;
  block_no: number;
  asset_type: AssetType;
  path: string;
  mime_type: string;
  caption: string;
  confidence: number;
  schema_ver: SchemaVersion;
  anchors: Anchor[];
  download: string;
}

export interface HandoffQuery {
  request_no: string;
  rev_no: number;
  block_no: number;
}

export interface Policy {
  model_mode: ModelMode;
  model_ver: string | null;
}

export interface RuntimeCounts {
  OCR_LOCAL: number;
  LLM_LOCAL: number;
  EXTERNAL: number;
  BLOCKED: number;
}

export interface Runtime {
  registered: boolean;
  healthy: boolean;
  policy_id: string;
  model_mode: ModelMode;
  model_ver: string | null;
  effective_at: string;
  request_no: string | null;
  counts: RuntimeCounts;
}

export interface PolicyCreated {
  policy_id: string;
  effective_at: string;
}

export interface EvalOptions {
  dataset_ver: string[];
  metric_ver: string[];
  script_ver: string[];
  policy_id: string[];
  parser_ver: string[];
}

export interface PlanInput {
  dataset_ver: string;
  metric_ver: string;
  script_ver: string;
  policy_id: string;
}

export interface Plan extends PlanInput {
  plan_id: string;
  environment: Record<string, unknown>;
}

export interface EvalRun {
  run_id: string;
  plan_id: string;
  parser_ver: string;
  baseline_id: string | null;
  status: EvalStatus;
}

export interface EvalMetric {
  metric_code: string;
  metric_value: number | null;
  unit_code: MetricUnit;
  sample_count: number;
  evidence: Record<string, unknown>;
  delta: number | null;
}

export interface EvalCase {
  case_code: string;
  request_no: string;
  rev_no: number | null;
  verdict: CaseVerdict;
  detail: Record<string, unknown> | null;
}

export interface Evaluation {
  run_id: string;
  plan_id: string;
  parser_ver: string;
  baseline_id: string | null;
  status: EvalStatus;
  failure_reason: string | null;
  metrics: EvalMetric[];
  cases: EvalCase[];
}