import type {
  Account,
  ApiErrorBody,
  Archive,
  ChangePasswordPayload,
  CreatePayload,
  Credentials,
  Csrf,
  Diff,
  EvalOptions,
  EvalRun,
  Evaluation,
  ExportPart,
  FileInfo,
  Handoff,
  HandoffQuery,
  Health,
  IR,
  LocationResult,
  Manifest,
  Page,
  Plan,
  PlanInput,
  Policy,
  PolicyCreated,
  PreviewQuery,
  Quality,
  ReparsePayload,
  RestorePayload,
  Revision,
  Run,
  RunStatus,
  Runtime,
  Step,
  User,
} from "../types/api";

const API_BASE = (import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");

type QueryValue = string | number | boolean | null | undefined;

interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
  idempotencyKey?: string;
  skipAuthEvent?: boolean;
  /** 单条资源归属探测（如工作台权限降级、追溯/接口查询）遇到 403 时交由页面自行处理，不全局回跳 */
  skipForbiddenEvent?: boolean;
}

export class ApiError extends Error {
  status: number;
  code: string;
  requestNo: string | null;
  retryable: boolean;

  constructor(status: number, code: string, message: string, requestNo: string | null = null, retryable = false) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestNo = requestNo;
    this.retryable = retryable;
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

const FALLBACK_MESSAGES: Record<number, string> = {
  400: "请求参数有误，请检查后重试。",
  401: "登录已失效，请重新登录。",
  403: "没有访问该资源的权限，或安全校验失败。",
  404: "请求的资源不存在。",
  409: "数据状态或版本已变化，请刷新后重新核对。",
  413: "文件过大，超出允许的上传大小。",
  415: "不支持该文件格式。",
  422: "请求内容不符合契约或引用无效。",
  503: "服务暂不可用，请稍后重试。",
};

let csrfToken: string | null = null;
let csrfRequest: Promise<string> | null = null;

function buildUrl(path: string, query?: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === "") continue;
      params.set(key, String(value));
    }
  }
  const queryString = params.toString();
  return `${API_BASE}${path}${queryString ? `?${queryString}` : ""}`;
}

async function readError(response: Response): Promise<ApiError> {
  let payload: Partial<ApiErrorBody> | null = null;
  try {
    payload = (await response.json()) as Partial<ApiErrorBody>;
  } catch {
    payload = null;
  }
  const code = payload?.code || `HTTP_${response.status}`;
  const message = payload?.message || FALLBACK_MESSAGES[response.status] || `请求失败（HTTP ${response.status}）`;
  return new ApiError(
    response.status,
    code,
    message,
    payload?.request_no ?? null,
    payload?.retryable ?? response.status >= 500,
  );
}

async function loadCsrf(): Promise<string> {
  if (csrfRequest) return csrfRequest;
  csrfRequest = (async () => {
    let response: Response;
    try {
      response = await fetch(buildUrl("/v1/csrf"), {
        method: "GET",
        credentials: "include",
        headers: { Accept: "application/json" },
      });
    } catch {
      throw new ApiError(0, "NETWORK", "无法连接服务，请确认后端已启动。", null, true);
    }
    if (!response.ok) throw await readError(response);
    const data = (await response.json()) as Csrf;
    csrfToken = data.token;
    return data.token;
  })();
  try {
    return await csrfRequest;
  } finally {
    csrfRequest = null;
  }
}

export function resetCsrf(): void {
  csrfToken = null;
  csrfRequest = null;
}

async function ensureCsrf(): Promise<string> {
  if (csrfToken) return csrfToken;
  return loadCsrf();
}

async function refreshCsrf(): Promise<string> {
  resetCsrf();
  return loadCsrf();
}

async function requestJson<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  const upperMethod = method.toUpperCase();
  const mutating = upperMethod !== "GET" && upperMethod !== "HEAD";
  let csrfRetried = false;

  for (;;) {
    const headers: Record<string, string> = { Accept: "application/json" };

    if (mutating) {
      headers["X-CSRF-TOKEN"] = csrfRetried ? await refreshCsrf() : await ensureCsrf();
    }
    if (options.idempotencyKey) {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }

    let body: BodyInit | undefined;
    if (options.formData) {
      body = options.formData;
    } else if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(options.body);
    }

    let response: Response;
    try {
      response = await fetch(buildUrl(path, options.query), {
        method: upperMethod,
        credentials: "include",
        headers,
        body,
        signal: options.signal,
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new ApiError(0, "NETWORK", "无法连接服务，请检查网络或确认后端已启动。", null, true);
    }

    if (response.status === 204) return undefined as T;

    if (!response.ok) {
      const apiError = await readError(response);
      // CSRF 令牌可能随会话轮换失效，刷新后仅重试一次
      if (mutating && response.status === 403 && apiError.code === "CSRF_INVALID" && !csrfRetried) {
        csrfRetried = true;
        continue;
      }
      notifyAuthEvents(response.status, apiError, options.skipAuthEvent === true, options.skipForbiddenEvent === true);
      throw apiError;
    }

    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      return (await response.json()) as T;
    }
    return (await response.text()) as unknown as T;
  }
}

async function downloadBlob(
  path: string,
  signal?: AbortSignal,
  query?: Record<string, QueryValue>,
): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(buildUrl(path, query), {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/octet-stream, text/plain, application/json" },
      signal,
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiError(0, "NETWORK", "无法连接服务，请检查网络或确认后端已启动。", null, true);
  }
  if (!response.ok) {
    const apiError = await readError(response);
    notifyAuthEvents(response.status, apiError, false);
    throw apiError;
  }
  return response.blob();
}

function notifyAuthEvents(
  status: number,
  error: ApiError,
  skipAuthEvent: boolean,
  skipForbiddenEvent = false,
): void {
  if (status === 401 && !skipAuthEvent) {
    window.dispatchEvent(new CustomEvent("parsedock:unauthorized"));
    return;
  }
  if (status === 403 && error.code === "FORBIDDEN" && !skipForbiddenEvent) {
    window.dispatchEvent(new CustomEvent("parsedock:forbidden"));
  }
}

export const api = {
  health: () => requestJson<Health>("GET", "/v1/health", { skipAuthEvent: true }),
  ensureCsrf,
  refreshCsrf,
  resetCsrf,
  register: (credentials: Credentials) =>
    requestJson<User>("POST", "/v1/register", { body: credentials, skipAuthEvent: true }),
  login: (credentials: Credentials) =>
    requestJson<User>("POST", "/v1/login", { body: credentials, skipAuthEvent: true }),
  logout: () => requestJson<void>("POST", "/v1/logout", { skipAuthEvent: true }),
  me: (signal?: AbortSignal) => requestJson<User>("GET", "/v1/me", { signal, skipAuthEvent: true }),
  changePassword: async (payload: ChangePasswordPayload) => {
    await requestJson<void>("POST", "/v1/me/password", { body: payload });
    await refreshCsrf().catch(() => undefined);
  },

  listUsers: (params: { page?: number; size?: number }, signal?: AbortSignal) =>
    requestJson<Page<Account>>("GET", "/v1/users", { query: params, signal }),
  setUserEnabled: (userId: string, enabled: boolean) =>
    requestJson<Account>("PATCH", `/v1/users/${encodeURIComponent(userId)}`, { body: { enabled } }),

  uploadFile: (file: File, signal?: AbortSignal) => {
    const form = new FormData();
    form.append("file", file);
    return requestJson<FileInfo>("POST", "/v1/files", { formData: form, signal });
  },
  listFiles: (params: { archived?: boolean; page?: number; size?: number }, signal?: AbortSignal) =>
    requestJson<Page<FileInfo>>("GET", "/v1/files", { query: params, signal }),
  archiveFile: (fileId: string, archived: boolean) =>
    requestJson<Archive>("PATCH", `/v1/files/${encodeURIComponent(fileId)}`, { body: { archived } }),
  downloadOriginal: (fileId: string, signal?: AbortSignal) =>
    downloadBlob(`/v1/files/${encodeURIComponent(fileId)}/original`, signal),

  createTask: (payload: CreatePayload, idempotencyKey: string, signal?: AbortSignal) =>
    requestJson<Run>("POST", "/v1/tasks", { body: payload, idempotencyKey, signal }),
  listTasks: (
    params: {
      status?: RunStatus;
      request_no?: string;
      file_id?: string;
      archived?: boolean;
      page?: number;
      size?: number;
    },
    signal?: AbortSignal,
  ) => requestJson<Page<Run>>("GET", "/v1/tasks", { query: params, signal }),
  rerunTask: (taskId: string, payload: ReparsePayload, idempotencyKey: string) =>
    requestJson<Run>("POST", `/v1/tasks/${encodeURIComponent(taskId)}/runs`, {
      body: payload,
      idempotencyKey,
    }),
  listTaskRuns: (taskId: string, params: { page?: number; size?: number }, signal?: AbortSignal) =>
    requestJson<Page<Run>>("GET", `/v1/tasks/${encodeURIComponent(taskId)}/runs`, { query: params, signal }),
  archiveTask: (taskId: string, archived: boolean) =>
    requestJson<Archive>("PATCH", `/v1/tasks/${encodeURIComponent(taskId)}`, { body: { archived } }),
  parseOneShot: (file: File, config: { route: string }, idempotencyKey: string) => {
    const form = new FormData();
    form.append("file", file);
    form.append("schema", "1.0");
    form.append("config", JSON.stringify(config));
    return requestJson<Run>("POST", "/v1/parse", { formData: form, idempotencyKey });
  },
  getRun: (requestNo: string, signal?: AbortSignal, options?: { skipForbiddenEvent?: boolean }) =>
    requestJson<Run>("GET", `/v1/runs/${encodeURIComponent(requestNo)}`, {
      signal,
      skipForbiddenEvent: options?.skipForbiddenEvent,
    }),
  cancelRun: (requestNo: string, signal?: AbortSignal) =>
    requestJson<Run>("POST", `/v1/runs/${encodeURIComponent(requestNo)}/cancel`, { signal }),

  listRevisions: (requestNo: string, params: { page?: number; size?: number }, signal?: AbortSignal) =>
    requestJson<Page<Revision>>("GET", `/v1/runs/${encodeURIComponent(requestNo)}/revisions`, {
      query: params,
      signal,
    }),
  getResult: (requestNo: string, revNo: number, signal?: AbortSignal) =>
    requestJson<IR>(
      "GET",
      `/v1/runs/${encodeURIComponent(requestNo)}/revisions/${encodeURIComponent(String(revNo))}`,
      { signal },
    ),
  getPreview: (
    requestNo: string,
    revNo: number,
    query: PreviewQuery = {},
    signal?: AbortSignal,
  ) =>
    downloadBlob(
      `/v1/runs/${encodeURIComponent(requestNo)}/revisions/${encodeURIComponent(String(revNo))}/preview`,
      signal,
      query as Record<string, QueryValue>,
    ),
  downloadAsset: (requestNo: string, revNo: number, blockNo: number, signal?: AbortSignal) =>
    downloadBlob(
      `/v1/runs/${encodeURIComponent(requestNo)}/revisions/${encodeURIComponent(String(revNo))}/assets/${encodeURIComponent(String(blockNo))}`,
      signal,
    ),
  getQuality: (requestNo: string, revNo: number, signal?: AbortSignal) =>
    requestJson<Quality>(
      "GET",
      `/v1/runs/${encodeURIComponent(requestNo)}/revisions/${encodeURIComponent(String(revNo))}/quality`,
      { signal },
    ),
  exportResult: (requestNo: string, revNo: number, part: ExportPart, signal?: AbortSignal) =>
    downloadBlob(
      `/v1/runs/${encodeURIComponent(requestNo)}/revisions/${encodeURIComponent(String(revNo))}/export`,
      signal,
      { part },
    ),
  getLocation: (requestNo: string, revNo?: number, signal?: AbortSignal) =>
    requestJson<LocationResult>("GET", `/v1/runs/${encodeURIComponent(requestNo)}/location`, {
      query: revNo === undefined ? undefined : { rev_no: revNo },
      signal,
      skipForbiddenEvent: true,
    }),
  listSteps: (requestNo: string, params: { page?: number; size?: number }, signal?: AbortSignal) =>
    requestJson<Page<Step>>("GET", `/v1/runs/${encodeURIComponent(requestNo)}/steps`, {
      query: params,
      signal,
      skipForbiddenEvent: true,
    }),
  replayStep: (requestNo: string, stepNo: number) =>
    requestJson<Diff>("POST", `/v1/runs/${encodeURIComponent(requestNo)}/replay`, {
      body: { step_no: stepNo },
      skipForbiddenEvent: true,
    }),
  restoreRun: (requestNo: string, payload: RestorePayload) =>
    requestJson<Run>("POST", `/v1/runs/${encodeURIComponent(requestNo)}/restore`, {
      body: payload,
      skipForbiddenEvent: true,
    }),

  getManifest: (signal?: AbortSignal) => requestJson<Manifest>("GET", "/v1/manifest", { signal }),
  handoffTable: (query: HandoffQuery) =>
    requestJson<Handoff>("POST", "/v1/handoff/table", { body: query, skipForbiddenEvent: true }),
  handoffChart: (query: HandoffQuery) =>
    requestJson<Handoff>("POST", "/v1/handoff/chart", { body: query, skipForbiddenEvent: true }),

  getRuntime: (signal?: AbortSignal) => requestJson<Runtime>("GET", "/v1/runtime", { signal }),
  createPolicy: (policy: Policy) => requestJson<PolicyCreated>("POST", "/v1/policies", { body: policy }),

  getEvalOptions: (signal?: AbortSignal) => requestJson<EvalOptions>("GET", "/v1/eval/options", { signal }),
  listPlans: (params: { page?: number; size?: number }, signal?: AbortSignal) =>
    requestJson<Page<Plan>>("GET", "/v1/eval/plans", { query: params, signal }),
  createPlan: (input: PlanInput) => requestJson<Plan>("POST", "/v1/eval/plans", { body: input }),
  listPlanRuns: (planId: string, params: { page?: number; size?: number }, signal?: AbortSignal) =>
    requestJson<Page<EvalRun>>("GET", `/v1/eval/plans/${encodeURIComponent(planId)}/runs`, { query: params, signal }),
  startEvaluation: (planId: string, payload: { parser_ver: string; baseline_id: string | null }) =>
    requestJson<EvalRun>("POST", `/v1/eval/plans/${encodeURIComponent(planId)}/runs`, { body: payload }),
  getEvaluation: (runId: string, signal?: AbortSignal) =>
    requestJson<Evaluation>("GET", `/v1/eval/runs/${encodeURIComponent(runId)}`, { signal }),
};

export function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 0) return error.message;
    return error.message;
  }
  if (error instanceof Error && error.message) return error.message;
  return "操作失败，请稍后重试。";
}

export function errorCodeText(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}