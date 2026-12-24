import type { Access, AccessResolution, Client, LocationResult, Route } from "./types";
import type { FileInfo, Page, Role, Run } from "../types/api";

export async function readRevision<T extends Pick<Client, "getResult">>(
  client: T,
  route: Route,
  access: Access,
  signal: AbortSignal,
) {
  if (access === "location") throw new Error("仅可查看脱敏定位，无法读取正文或资产");
  if (access !== "full") throw new Error("没有查看权限");
  const revision = Number(route.revNo);
  if (!route.requestNo || !/^[1-9]\d*$/.test(route.revNo) || !Number.isSafeInteger(revision)) {
    throw new Error("请求号或版本号无效");
  }
  signal.throwIfAborted();
  const result = await client.getResult(route.requestNo, revision, signal);
  signal.throwIfAborted();
  if (result.request_no !== route.requestNo || result.rev_no !== revision || result.schema_ver !== "1.0") {
    throw new Error("返回的请求或版本不匹配");
  }
  return result;
}

export interface HostProbe {
  getRun(requestNo: string, signal?: AbortSignal, options?: { skipForbiddenEvent?: boolean }): Promise<Run>;
  listFiles(
    params: { archived?: boolean; page?: number; size?: number },
    signal?: AbortSignal,
  ): Promise<Page<FileInfo>>;
}

/**
 * 按服务端 getRun 语义确认工作台访问权限：
 * - getRun 返回 access_level === "location" 时直接进入仅定位视图，不读取文件列表、正文、预览或资产；
 * - getRun 返回 access_level === "denied" 或非法值时一律拒绝；
 * - 仅在 getRun 成功且 access_level 为 "full"（或兼容未返回该字段）时判定为 full，并取所有者文件元信息；
 * - 管理员在 getRun 403/404 时仍兼容降级为 location，其余情况一律 denied。
 */
export async function resolveWorkbenchAccess(
  client: HostProbe,
  route: Route,
  role: Role,
  signal: AbortSignal,
): Promise<AccessResolution> {
  const revision = Number(route.revNo);
  if (!route.requestNo || !/^[1-9]\d*$/.test(route.revNo) || !Number.isSafeInteger(revision)) {
    return { access: "denied", message: "请求号或版本号无效。" };
  }
  signal.throwIfAborted();
  let run: Run;
  try {
    run = await client.getRun(route.requestNo, signal, { skipForbiddenEvent: true });
  } catch (error) {
    if (signal.aborted) throw error;
    const status = (error as { status?: number } | null)?.status;
    if ((status === 404 || status === 403) && role === "ADMIN") return { access: "location" };
    if (status === 404 || status === 403) {
      return { access: "denied", message: "解析请求或版本不存在，或当前账户没有查看权限。" };
    }
    if (status === 400 || status === 422) {
      return { access: "denied", message: "解析请求参数无效，无法确认查看权限。" };
    }
    return { access: "denied", message: "暂时无法确认访问权限，请稍后重试。" };
  }
  signal.throwIfAborted();
  if (run.request_no !== route.requestNo || run.task_id !== route.taskId) {
    return { access: "denied", message: "访问地址与解析请求不匹配，无法确认查看权限。" };
  }

  // 优先依据服务端返回的权威 access_level 分流，防止管理员仅定位结果被误判为 full
  if (run.access_level === "location") {
    return { access: "location" };
  }
  if (run.access_level === "denied") {
    return { access: "denied", message: "解析请求或版本不存在，或当前账户没有查看权限。" };
  }
  if (run.access_level !== undefined && run.access_level !== "full") {
    return { access: "denied", message: "暂时无法确认访问权限，请稍后重试。" };
  }

  let filename: string | undefined;
  let formatCode: string | undefined;
  try {
    const [active, archived] = await Promise.all([
      client.listFiles({ archived: false, page: 1, size: 100 }, signal),
      client.listFiles({ archived: true, page: 1, size: 100 }, signal),
    ]);
    signal.throwIfAborted();
    const matched = [...active.items, ...archived.items].find((item) => item.file_id === run.file_id);
    filename = matched?.file_name;
    formatCode = matched?.format_code;
  } catch (error) {
    // 文件名与格式是可选的展示信息，读取失败不阻止已确认的所有者查看结果
    if (signal.aborted) throw error;
  }
  const resolution: AccessResolution = { access: "full" };
  if (run.file_id) resolution.fileId = run.file_id;
  if (filename) resolution.filename = filename;
  if (formatCode) resolution.formatCode = formatCode;
  return resolution;
}

export async function readLocation(
  client: Pick<Client, "getLocation">,
  route: Route,
  access: Access,
  signal: AbortSignal,
): Promise<LocationResult> {
  if (access !== "location") throw new Error("当前权限不可读取脱敏定位");
  const revision = Number(route.revNo);
  if (!route.requestNo || !/^[1-9]\d*$/.test(route.revNo) || !Number.isSafeInteger(revision)) {
    throw new Error("请求号或版本号无效");
  }
  signal.throwIfAborted();
  const result = await client.getLocation(route.requestNo, revision, signal);
  signal.throwIfAborted();
  if (result.request_no !== route.requestNo || result.rev_no !== revision) {
    throw new Error("返回的请求或版本不匹配");
  }
  if (!Array.isArray(result.locations)) throw new Error("脱敏定位数据无效");
  return result;
}
