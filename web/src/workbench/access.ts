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
 * access 未由结果接口返回，由宿主按服务端语义确认：
 * - getRun 仅对文件所有者返回成功，成功才传 full；filename 只取所有者文件列表；
 * - 管理员在 getRun 403/404 时服务端允许读取脱敏定位，传 location；
 * - 其余情况一律 denied，不猜测放行，也不读取正文、预览或资产。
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

  let filename: string | undefined;
  try {
    const [active, archived] = await Promise.all([
      client.listFiles({ archived: false, page: 1, size: 100 }, signal),
      client.listFiles({ archived: true, page: 1, size: 100 }, signal),
    ]);
    signal.throwIfAborted();
    filename = [...active.items, ...archived.items].find((item) => item.file_id === run.file_id)?.file_name;
  } catch (error) {
    // 文件名是可选的展示信息，读取失败不阻止已确认的所有者查看结果
    if (signal.aborted) throw error;
  }
  return filename ? { access: "full", filename } : { access: "full" };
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
