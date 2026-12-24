import type { EvalStatus, MetricUnit, Role, RouteCode, RunStatus } from "../types/api";

export const ROUTE_LABELS: Record<RouteCode, string> = {
  AUTO: "自动选择",
  TEXT: "文本层解析",
  OCR: "本地 OCR",
  MIXED: "混合解析",
  NATIVE: "原生结构解析",
};

export const MODEL_MODE_LABELS: Record<string, string> = {
  OFF: "关闭大模型",
  LOCAL: "仅本地大模型",
  EXTERNAL: "外部 API",
};

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  QUEUED: "排队中",
  RUNNING: "处理中",
  DONE: "已完成",
  WARNED: "完成有预警",
  FAILED: "失败",
};

export const EVAL_STATUS_LABELS: Record<EvalStatus, string> = {
  QUEUED: "排队中",
  RUNNING: "评测中",
  DONE: "已完成",
  FAILED: "失败",
};

export const ROLE_LABELS: Record<Role, string> = {
  USER: "普通用户",
  ADMIN: "管理员",
};

const ERROR_CODE_LABELS: Record<string, string> = {
  PAGE_DAMAGED: "文件内容损坏，未发布结果。请更换可读的原件。",
  LOW_OCR: "识别置信度偏低，结果已发布并附带质量预警。",
  REV_CONFLICT: "版本已更新，请重新核对后再操作。",
  FILE_ARCHIVED: "记录已归档，请先恢复归档记录。",
  FORMAT_UNSUPPORTED: "不支持该文件格式，请重新选择原件。",
  RUN_INTERRUPTED: "解析服务重启导致运行中断，请重新解析该任务。",
  RUN_CANCELLED: "解析任务已手动取消，原件仍保存在文档库中，随时可重新解析。",
  RUN_ALREADY_FINISHED: "该解析任务已结束，无需取消。",
};

const ERROR_CODE_SHORT_LABELS: Record<string, string> = {
  PAGE_DAMAGED: "页面损坏",
  LOW_OCR: "OCR 置信度偏低",
  REV_CONFLICT: "版本冲突",
  FILE_ARCHIVED: "原件已归档",
  FORMAT_UNSUPPORTED: "格式不支持",
  RUN_INTERRUPTED: "服务中断",
  RUN_CANCELLED: "已取消",
};

export function errorCodeShortLabel(code: string | null): string {
  if (!code) return "";
  return ERROR_CODE_SHORT_LABELS[code] || code;
}

export function errorCodeDescription(code: string | null): string {
  if (!code) return "未提供错误码。";
  return ERROR_CODE_LABELS[code] || "解析未正常完成，请查看加工记录或联系管理员。";
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatFileSize(bytes: number): string {
  return formatBytes(bytes);
}

export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function valuesEqual(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

export function formatMetricValue(value: number | null, unit: MetricUnit): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (unit === "RATIO") {
    if (Math.abs(value) <= 1) return `${(value * 100).toFixed(2)}%`;
    return `${value.toFixed(2)}%`;
  }
  return `${value.toFixed(3)} 秒`;
}

export function formatMetricDelta(delta: number | null, unit: MetricUnit): string {
  if (delta === null || delta === undefined || Number.isNaN(delta)) return "—";
  const digits = unit === "RATIO" ? 2 : 3;
  const sign = delta > 0 ? "+" : "";
  const suffix = unit === "RATIO" ? " 个百分点" : " 秒";
  return `${sign}${delta.toFixed(digits)}${suffix}`;
}

const METRIC_CODE_LABELS: Record<string, { label: string; lowerIsBetter?: boolean }> = {
  DIGITAL_CHAR_ACC: { label: "数字字符准确率" },
  SCAN_CER: { label: "扫描字符错误率 (CER)", lowerIsBetter: true },
  READING_ORDER: { label: "阅读顺序准确率" },
  READING_ORDER_ACC: { label: "阅读顺序准确率" },
  HEADING_TREE: { label: "标题树准确率" },
  HEADING_TREE_ACC: { label: "标题树准确率" },
  SCHEMA_VALID_RATE: { label: "结构校验通过率" },
  ANCHOR_COMPLETE_RATE: { label: "来源锚点完整率" },
  ASSET_IMAGE_ACC: { label: "图片资产准确率" },
  ASSET_TABLE_ACC: { label: "表格资产准确率" },
  ASSET_FORMULA_ACC: { label: "公式资产准确率" },
  LOW_QUALITY_RECALL: { label: "低质量页预警召回率" },
  TIME_100P: { label: "100 页解析耗时", lowerIsBetter: true },
};

export function metricCodeLabel(code: string): string {
  return METRIC_CODE_LABELS[code]?.label || code;
}

/** 根据指标方向判定较基线变化是改善、退化还是持平 */
export function metricDeltaDirection(
  code: string,
  delta: number | null,
  unit: MetricUnit,
): "better" | "worse" | "neutral" {
  if (delta === null || Number.isNaN(delta) || Math.abs(delta) < 1e-9) return "neutral";
  const lowerIsBetter =
    METRIC_CODE_LABELS[code]?.lowerIsBetter ?? (unit === "SECOND" || /CER|ERROR|TIME|LATENCY/i.test(code));
  if (lowerIsBetter) return delta < 0 ? "better" : "worse";
  return delta > 0 ? "better" : "worse";
}

export function formatDurationMs(startedAt?: string | null, endedAt?: string | null): string | null {
  if (!startedAt || !endedAt) return null;
  const start = Date.parse(startedAt);
  const end = Date.parse(endedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  const ms = end - start;
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} 秒`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes} 分 ${seconds} 秒`;
}

export function fileExtTone(ext: string): "pdf" | "sheet" | "default" {
  const upper = ext.toUpperCase();
  if (upper === "PDF") return "pdf";
  if (["CSV", "TSV", "XLS", "XLSX", "ODS", "ET"].includes(upper)) return "sheet";
  return "default";
}

export function formatEvidence(evidence: Record<string, unknown> | null | undefined): string {
  if (!evidence) return "—";
  const entries = Object.entries(evidence);
  if (entries.length === 0) return "—";
  return entries
    .map(([key, value]) => `${key}: ${typeof value === "object" && value !== null ? JSON.stringify(value) : String(value)}`)
    .join("；");
}

export function formatAnchor(anchor: { kind: string; [key: string]: unknown }): string {
  if (anchor.kind === "PAGE") {
    const page = anchor.page_no;
    const bbox = Array.isArray(anchor.bbox) ? (anchor.bbox as number[]).map((v) => v.toFixed(2)).join(", ") : "";
    return `第 ${page} 页 · [${bbox}]`;
  }
  if (anchor.kind === "GRID") {
    const sheet = anchor.sheet_name ? `${anchor.sheet_name} · ` : "";
    return `${sheet}${anchor.cell_range}`;
  }
  if (anchor.kind === "NODE") {
    return `原生节点 /${String(anchor.node_path).replace(/^\//, "")}`;
  }
  return String(anchor.kind);
}

export function formatJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function saveText(filename: string, content: string, type = "application/json"): void {
  saveBlob(new Blob([content], { type }), filename);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to selection fallback
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export function createIdempotencyKey(): string {
  const timestamp = Date.now().toString(36).toUpperCase();
  const randomPart = Math.random().toString(36).slice(2, 8).toUpperCase();
  const randomPart2 = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `REQ-${timestamp}-${randomPart}${randomPart2}`.slice(0, 64);
}

export function fileExtension(name: string): string {
  const index = name.lastIndexOf(".");
  if (index <= 0 || index === name.length - 1) return "FILE";
  return name.slice(index + 1).toUpperCase();
}

export function formatCategory(formatCode: string): string {
  const code = formatCode.toUpperCase();
  if (["XLS", "XLSX", "CSV", "ET", "ODS"].some((item) => code.includes(item))) return "工作表 / 行列";
  if (["DOC", "DOCX", "PPT", "PPTX", "TXT", "MD", "HTML", "HTM", "XML", "JSON"].some((item) => code.includes(item))) {
    return "原生节点";
  }
  return "页码 / 区域";
}

export function startCase(text: string): string {
  return text.replace(/_/g, " ");
}