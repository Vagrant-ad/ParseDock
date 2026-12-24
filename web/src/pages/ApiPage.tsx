import {
  BarChart3Icon,
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileSpreadsheetIcon,
  LoaderCircleIcon,
  PlayIcon,
  SearchIcon,
  ServerIcon,
  SparklesIcon,
  WebhookIcon,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, describeError, isAbortError } from "../api/client";
import {
  ACCEPTED_EXAMPLE,
  CHART_HANDOFF_EXAMPLE,
  MANIFEST_EXAMPLE,
  TABLE_HANDOFF_EXAMPLE,
} from "../api/examples";
import { Content, InlineError, Notice, PageIntro, RunStatusTag, Tag } from "../components/Common";
import { Dialog } from "../components/Dialog";
import { FileTypeIcon } from "../components/FileTypeIcon";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { useRouter, useSearchParams } from "../router";
import type { Asset, FileInfo, Handoff, Manifest, Run } from "../types/api";
import { RUN_STATUS_LABELS, copyText, formatJson, saveBlob } from "../utils/format";
import {
  assetDisplayName,
  assetDownloadName,
  assetPreviewPlan,
  decodeUtf8,
  delimiterForAsset,
  parseDelimitedText,
  sourceLabel,
} from "../workbench/model";

const TABS = [
  {
    key: "parse",
    label: "标准解析入口",
    path: "/v1/parse",
    badge: "异步受理 · 202",
    desc: "上游数据治理流水线上传原件并获取异步请求号，再通过状态接口轮询或拉取统一 IR 1.0 结果。",
  },
  {
    key: "table",
    label: "表格识别与还原",
    path: "/v1/handoff/table",
    badge: "下游交接 · TABLE",
    desc: "向下游智能表格识别与还原智能体交接指定表格资产的元数据、来源锚点与授权下载地址。",
  },
  {
    key: "chart",
    label: "图表数据化",
    path: "/v1/handoff/chart",
    badge: "下游交接 · IMAGE",
    desc: "向下游图表数据化智能体交接指定图表/图像资产的来源坐标、置信度与授权下载地址。",
  },
] as const;

type SnippetLang = "http" | "curl" | "python";

type HandoffAssetPreview =
  | { kind: "loading" }
  | { kind: "image"; url: string }
  | { kind: "table"; rows: string[][] }
  | { kind: "none" };

function buildParseSnippet(lang: SnippetLang, origin: string): string {
  if (lang === "curl") {
    return `curl -X POST "${origin}/v1/parse" \\
  -b cookies.txt \\
  -H "X-CSRF-TOKEN: <csrf-token>" \\
  -H "Idempotency-Key: REQ-0246" \\
  -F "file=@./sample.pdf" \\
  -F "schema=1.0" \\
  -F 'config={"route":"AUTO"}'`;
  }
  if (lang === "python") {
    return `import requests

session = requests.Session()
# 1. 获取 CSRF 并登录（略去账号凭据）
csrf = session.get("${origin}/v1/csrf").json()["token"]

with open("sample.pdf", "rb") as f:
    resp = session.post(
        "${origin}/v1/parse",
        headers={"X-CSRF-TOKEN": csrf, "Idempotency-Key": "REQ-0246"},
        files={"file": f},
        data={"schema": "1.0", "config": '{"route":"AUTO"}'},
    )
print(resp.status_code, resp.json())`;
  }
  return `POST /v1/parse HTTP/1.1
Host: ${origin.replace(/^https?:\/\//, "")}
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <token>
Idempotency-Key: REQ-0246
Content-Type: multipart/form-data

file = <binary>
schema = 1.0
config = {"route":"AUTO"}`;
}

function buildHandoffSnippet(
  lang: SnippetLang,
  origin: string,
  path: string,
  body: { request_no: string; rev_no: number; block_no: number },
): string {
  const json = formatJson(body);
  if (lang === "curl") {
    return `curl -X POST "${origin}${path}" \\
  -b cookies.txt \\
  -H "X-CSRF-TOKEN: <csrf-token>" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(body)}'`;
  }
  if (lang === "python") {
    return `import requests

resp = session.post(
    "${origin}${path}",
    headers={"X-CSRF-TOKEN": csrf},
    json=${json},
)
handoff = resp.json()
asset_bytes = session.get("${origin}" + handoff["download"]).content`;
  }
  return `POST ${path} HTTP/1.1
Host: ${origin.replace(/^https?:\/\//, "")}
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <token>
Content-Type: application/json

${json}`;
}

export function ApiPage() {
  const { navigate } = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const reduceMotion = useReducedMotion();
  const tabParam = searchParams.get("tab");
  const tabIndex = tabParam === "table" ? 1 : tabParam === "chart" ? 2 : 0;
  const tab = TABS[tabIndex];
  const isParse = tabIndex === 0;
  const expectedAssetType = tabIndex === 1 ? "TABLE" : "IMAGE";

  const [snippetLang, setSnippetLang] = useState<SnippetLang>("http");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);

  // 服务清单
  const [manifestOpen, setManifestOpen] = useState(false);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [manifestError, setManifestError] = useState<unknown>(null);

  // 近期已完成任务与资产快速填充
  const [recentRuns, setRecentRuns] = useState<Run[]>([]);
  const [fileMap, setFileMap] = useState<Record<string, FileInfo>>({});
  const [sampleRunKey, setSampleRunKey] = useState<string>("");
  const [sampleAssets, setSampleAssets] = useState<Asset[]>([]);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [sampleHint, setSampleHint] = useState<string | null>(null);

  // Handoff 表单与调用状态
  const [requestNoInput, setRequestNoInput] = useState("");
  const [revInput, setRevInput] = useState("");
  const [blockInput, setBlockInput] = useState("");
  const [callPending, setCallPending] = useState(false);
  const [callResult, setCallResult] = useState<Handoff | null>(null);
  const [callError, setCallError] = useState<unknown>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [handoffPreview, setHandoffPreview] = useState<HandoffAssetPreview>({ kind: "none" });
  const [downloadingAsset, setDownloadingAsset] = useState(false);

  // 标准解析状态查询
  const [lookupRequestNo, setLookupRequestNo] = useState("");
  const [lookupPending, setLookupPending] = useState(false);
  const [liveRunResult, setLiveRunResult] = useState<Run | null>(null);
  const [liveRunError, setLiveRunError] = useState<unknown>(null);

  const origin = typeof window !== "undefined" ? window.location.origin : "http://127.0.0.1:8080";

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  // 加载近期已发布的任务与原件名，供一键填充真实样本参数
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      api.listTasks({ archived: false, page: 1, size: 50 }, controller.signal),
      api.listFiles({ archived: false, page: 1, size: 100 }, controller.signal).catch(() => ({ items: [] as FileInfo[], total: 0 })),
      api.listFiles({ archived: true, page: 1, size: 100 }, controller.signal).catch(() => ({ items: [] as FileInfo[], total: 0 })),
    ])
      .then(([taskPage, activeFiles, archivedFiles]) => {
        if (controller.signal.aborted) return;
        const published = taskPage.items.filter(
          (item) => (item.status === "DONE" || item.status === "WARNED") && item.rev_no !== null,
        );
        setRecentRuns(published);
        const map: Record<string, FileInfo> = {};
        for (const f of [...activeFiles.items, ...archivedFiles.items]) {
          map[f.file_id] = f;
        }
        setFileMap(map);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setCallResult(null);
    setCallError(null);
    setFormError(null);
    setSampleHint(null);
  }, [tabIndex]);

  // 选中样本任务后加载该版本结果，筛选出匹配当前 Tab 的表格/图表资产
  useEffect(() => {
    if (isParse || !sampleRunKey) {
      setSampleAssets([]);
      setSampleLoading(false);
      return;
    }
    const picked = recentRuns.find((item) => item.request_no === sampleRunKey);
    if (!picked || picked.rev_no === null) return;

    const controller = new AbortController();
    setSampleLoading(true);
    setSampleHint(null);
    api
      .getResult(picked.request_no, picked.rev_no, controller.signal)
      .then((ir) => {
        if (controller.signal.aborted) return;
        const matched = ir.assets.filter((asset) => asset.asset_type === expectedAssetType);
        setSampleAssets(matched);
        setRequestNoInput(picked.request_no);
        setRevInput(String(picked.rev_no));
        if (matched.length > 0) {
          setBlockInput(String(matched[0].block_no));
          setSampleHint(null);
        } else {
          setBlockInput("");
          setSampleHint(
            expectedAssetType === "TABLE"
              ? "该文档版本不包含表格（TABLE）资产，请切换含表格的文档或手动输入块号。"
              : "该文档版本不包含图片/图表（IMAGE）资产，请切换含图片的文档或手动输入块号。",
          );
        }
        setSampleLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setSampleAssets([]);
        setSampleHint(describeError(err));
        setSampleLoading(false);
      });

    return () => controller.abort();
  }, [isParse, sampleRunKey, expectedAssetType, recentRuns]);

  // 调用 handoff 成功后拉取对应资产内容做轻量内联预览
  useEffect(() => {
    if (!callResult) {
      setHandoffPreview({ kind: "none" });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    setHandoffPreview({ kind: "loading" });

    api
      .downloadAsset(callResult.request_no, callResult.rev_no, callResult.block_no, signal)
      .then(async (blob) => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (signal.aborted) return;
        if (!bytes.length) {
          setHandoffPreview({ kind: "none" });
          return;
        }
        const syntheticAsset: Asset = {
          block_no: callResult.block_no,
          asset_type: callResult.asset_type,
          path: callResult.path,
          mime_type: callResult.mime_type,
          caption: callResult.caption,
          confidence: callResult.confidence,
        };
        const plan = assetPreviewPlan(syntheticAsset, blob.type);
        if (plan.mode === "image") {
          url = URL.createObjectURL(new Blob([bytes], { type: plan.mime }));
          if (signal.aborted) {
            URL.revokeObjectURL(url);
            url = undefined;
            return;
          }
          setHandoffPreview({ kind: "image", url });
          return;
        }
        const text = decodeUtf8(bytes);
        const delimiter = delimiterForAsset(syntheticAsset);
        if (text && delimiter) {
          const rows = parseDelimitedText(text, delimiter);
          setHandoffPreview(rows.length ? { kind: "table", rows } : { kind: "none" });
          return;
        }
        setHandoffPreview({ kind: "none" });
      })
      .catch((err) => {
        if (signal.aborted || isAbortError(err)) return;
        setHandoffPreview({ kind: "none" });
      });

    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [callResult]);

  const setTab = (index: number) => {
    const key = TABS[index].key;
    navigate(key === "parse" ? "/api" : `/api?tab=${key}`, { replace: true });
  };

  const copy = async (text: string, label: string, key: string) => {
    const ok = await copyText(text);
    if (ok) {
      setCopiedKey(key);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedKey(null), 1600);
      toast(`${label}已复制。`, "ok");
    } else {
      toast("复制失败，请手动选择内容后复制。", "warn");
    }
  };

  const openManifest = async () => {
    setManifestOpen(true);
    if (manifest) return;
    setManifestLoading(true);
    setManifestError(null);
    try {
      const data = await api.getManifest();
      setManifest(data);
    } catch (err) {
      setManifestError(err);
    } finally {
      setManifestLoading(false);
    }
  };

  const handoffExample = tabIndex === 1 ? TABLE_HANDOFF_EXAMPLE : CHART_HANDOFF_EXAMPLE;

  const requestBody = useMemo(() => {
    const hasInput = requestNoInput.trim() || revInput.trim() || blockInput.trim();
    if (!hasInput) {
      return {
        request_no: handoffExample.request_no,
        rev_no: handoffExample.rev_no,
        block_no: handoffExample.block_no,
      };
    }
    return {
      request_no: requestNoInput.trim() || handoffExample.request_no,
      rev_no: Number(revInput) || handoffExample.rev_no,
      block_no: Number(blockInput) || handoffExample.block_no,
    };
  }, [requestNoInput, revInput, blockInput, handoffExample]);

  const requestText = useMemo(() => {
    if (isParse) return buildParseSnippet(snippetLang, origin);
    return buildHandoffSnippet(snippetLang, origin, tab.path, requestBody);
  }, [isParse, snippetLang, origin, tab.path, requestBody]);

  const responseText = useMemo(() => {
    if (isParse) {
      return formatJson(liveRunResult ?? ACCEPTED_EXAMPLE);
    }
    return formatJson(callResult ?? handoffExample);
  }, [isParse, liveRunResult, callResult, handoffExample]);

  const responseBadge = isParse
    ? liveRunResult
      ? "实时响应 · GET /v1/runs"
      : "契约示例 · 202 Accepted"
    : callResult
      ? "实时响应 · 200 OK"
      : "契约示例 · 200 OK";

  const handleCall = async () => {
    const requestNo = requestNoInput.trim();
    const revNo = Number(revInput);
    const blockNo = Number(blockInput);
    setFormError(null);
    setCallError(null);
    setCallResult(null);
    if (!requestNo) {
      setFormError("请输入请求编号，或从上方“快速填充”选择已有文档。");
      return;
    }
    if (!Number.isInteger(revNo) || revNo < 1) {
      setFormError("版本号必须为正整数。");
      return;
    }
    if (!Number.isInteger(blockNo) || blockNo < 1) {
      setFormError("块号必须为正整数。");
      return;
    }
    setCallPending(true);
    try {
      const payload = { request_no: requestNo, rev_no: revNo, block_no: blockNo };
      const data = tabIndex === 1 ? await api.handoffTable(payload) : await api.handoffChart(payload);
      setCallResult(data);
      toast("下游交接接口调用成功。", "ok");
    } catch (err) {
      setCallError(err);
      toast(describeError(err), "fail");
    } finally {
      setCallPending(false);
    }
  };

  const handleDownloadHandoffAsset = async () => {
    if (!callResult || downloadingAsset) return;
    setDownloadingAsset(true);
    try {
      const blob = await api.downloadAsset(callResult.request_no, callResult.rev_no, callResult.block_no);
      const name = assetDownloadName({ path: callResult.path }, callResult.block_no);
      saveBlob(blob, name);
      toast(`已开始下载 ${name}`, "ok");
    } catch (err) {
      toast(describeError(err), "fail");
    } finally {
      setDownloadingAsset(false);
    }
  };

  const handleQueryLiveRun = async (targetReq?: string) => {
    const value = (targetReq ?? lookupRequestNo).trim();
    if (!value) {
      toast("请输入请求编号，或从下拉框选择已有任务。", "warn");
      return;
    }
    setLookupPending(true);
    setLiveRunError(null);
    try {
      const data = await api.getRun(value, undefined, { skipForbiddenEvent: true });
      setLiveRunResult(data);
      toast(`已获取 ${data.request_no} 实时状态。`, "ok");
    } catch (err) {
      setLiveRunResult(null);
      setLiveRunError(err);
      toast(describeError(err), "fail");
    } finally {
      setLookupPending(false);
    }
  };

  const locateRun = async (requestNo: string) => {
    const cached = recentRuns.find((item) => item.request_no === requestNo);
    if (cached) return cached;
    const result = await api.listTasks({ request_no: requestNo, page: 1, size: 20 });
    return result.items.find((item) => item.request_no === requestNo) || result.items[0] || null;
  };

  const handleViewResult = async (requestNo: string, options?: { assets?: boolean; blockNo?: number }) => {
    const value = requestNo.trim();
    if (!value) {
      toast("请输入请求编号。", "warn");
      return;
    }
    setLookupPending(true);
    try {
      const run = await locateRun(value);
      if (!run) {
        toast("未找到该请求的运行记录。", "warn");
        return;
      }
      if (run.rev_no === null) {
        navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}`);
        return;
      }
      const query = options?.assets && options.blockNo ? `?tab=assets&block=${options.blockNo}` : "";
      navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${run.rev_no}${query}`);
    } catch (err) {
      toast(describeError(err), "fail");
    } finally {
      setLookupPending(false);
    }
  };

  const fileNameFor = (fileId: string) => fileMap[fileId]?.file_name || `文档 #${fileId}`;
  const effectiveManifest = manifest ?? MANIFEST_EXAMPLE;

  return (
    <Content>
      <PageIntro
        title="接口集成"
        subtitle="对外统一解析入口与下游专项智能体交接调试台，支持注册制热插拔对接。"
        actions={
          <Button type="button" variant="outline" onClick={() => void openManifest()}>
            <ServerIcon className="size-4 text-primary" aria-hidden="true" />
            服务清单
          </Button>
        }
      />

      <Card className="gap-0 overflow-hidden p-0">
        <Tabs
          value={tab.key}
          onValueChange={(value) => {
            const nextIndex = TABS.findIndex((item) => item.key === value);
            if (nextIndex >= 0) setTab(nextIndex);
          }}
          className="gap-0"
        >
          <TabsList
            variant="line"
            className="h-auto w-full justify-start gap-5 border-b border-border bg-transparent px-[18px] pt-1"
          >
            {TABS.map((item) => {
              const active = tab.key === item.key;
              return (
                <TabsTrigger
                  key={item.key}
                  value={item.key}
                  className="relative h-auto flex-none gap-1.5 px-1 py-3.5 after:hidden"
                >
                  {item.key === "parse" ? (
                    <WebhookIcon className="size-3.5" aria-hidden="true" />
                  ) : item.key === "table" ? (
                    <FileSpreadsheetIcon className="size-3.5" aria-hidden="true" />
                  ) : (
                    <BarChart3Icon className="size-3.5" aria-hidden="true" />
                  )}
                  <span>{item.label}</span>
                  {active && (
                    <motion.span
                      layoutId="api-page-tab-indicator"
                      aria-hidden="true"
                      transition={
                        reduceMotion
                          ? { duration: 0 }
                          : { type: "spring", stiffness: 520, damping: 38 }
                      }
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-primary"
                    />
                  )}
                </TabsTrigger>
              );
            })}
          </TabsList>
        </Tabs>

        <div className="space-y-4 p-[20px]">
          {/* OpenAPI 风格端点栏 */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-table-header/75 px-4 py-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-md bg-primary px-2 py-0.5 font-mono text-[11.5px] font-bold tracking-wide text-primary-foreground">
                  POST
                </span>
                <code className="font-mono text-[15px] font-semibold text-foreground">{tab.path}</code>
                <Tag tone="info">{tab.badge}</Tag>
              </div>
              <p className="text-[12.5px] text-muted-foreground">{tab.desc}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="h-7 gap-1 bg-surface px-2.5 text-[12px]"
              onClick={() => void copy(`${origin}${tab.path}`, "端点地址", "endpoint")}
            >
              {copiedKey === "endpoint" ? (
                <CheckIcon className="size-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <CopyIcon className="size-3.5" aria-hidden="true" />
              )}
              复制端点
            </Button>
          </div>

          {/* Handoff：从已有文档快速填充 + 手动调试表单 */}
          {!isParse && (
            <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <SparklesIcon className="size-4 text-primary" aria-hidden="true" />
                  <b className="text-[13.5px] text-foreground">快速填充真实样本</b>
                  <span className="text-[12px] text-muted-foreground">
                    选择已解析文档自动筛选{tabIndex === 1 ? "表格" : "图片/图表"}块，无需手工抄写参数
                  </span>
                </div>
                {recentRuns.length > 0 && (
                  <Select
                    value={sampleRunKey || "NONE"}
                    onValueChange={(value) => {
                      if (value !== "NONE") setSampleRunKey(value);
                    }}
                  >
                    <SelectTrigger aria-label="选择已解析文档填充样本" className="h-8 w-[320px] max-w-full text-[12.5px]">
                      <SelectValue placeholder="从近期已完成文档填充…" />
                    </SelectTrigger>
                    <SelectContent className="max-w-[380px]">
                      <SelectItem value="NONE" disabled>
                        从近期已完成文档填充…
                      </SelectItem>
                      {recentRuns.map((item) => {
                        const file = fileMap[item.file_id];
                        return (
                          <SelectItem key={item.request_no} value={item.request_no}>
                            <span className="flex items-center gap-2">
                              <FileTypeIcon filename={file?.file_name} formatCode={file?.format_code} size="sm" />
                              <span className="max-w-[190px] truncate">{fileNameFor(item.file_id)}</span>
                              <span className="font-mono text-[11px] text-muted-foreground">v{item.rev_no}</span>
                            </span>
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                )}
              </div>

              {sampleLoading && (
                <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground" role="status">
                  <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden="true" />
                  正在读取该文档中的{tabIndex === 1 ? "表格" : "图片/图表"}资产列表…
                </div>
              )}

              {!sampleLoading && sampleHint && (
                <p className="rounded-lg bg-warning-bg/70 px-3 py-2 text-[12.5px] text-warning">{sampleHint}</p>
              )}

              {!sampleLoading && sampleAssets.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[12px] text-muted-foreground">
                    可选{tabIndex === 1 ? "表格" : "图表/图片"}资产（{sampleAssets.length}）：
                  </span>
                  {sampleAssets.slice(0, 12).map((asset) => {
                    const active = blockInput === String(asset.block_no);
                    return (
                      <button
                        key={asset.block_no}
                        type="button"
                        onClick={() => setBlockInput(String(asset.block_no))}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12px] transition-colors",
                          active
                            ? "border-primary/40 bg-accent font-medium text-primary"
                            : "border-border bg-table-header/70 text-muted-foreground hover:border-primary/30 hover:text-foreground",
                        )}
                      >
                        <span className="font-mono text-[11px]">#{asset.block_no}</span>
                        <span className="max-w-[160px] truncate">{assetDisplayName(asset)}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="handoffForm my-0 border-t border-border/70 pt-3">
                <Label className="m-0 min-w-[180px] flex-[1.5] flex-col items-stretch gap-1.5 text-xs font-normal text-muted-foreground">
                  请求编号（request_no）
                  <Input
                    placeholder="REQ-0001"
                    className="font-mono text-[13px]"
                    value={requestNoInput}
                    onChange={(event) => setRequestNoInput(event.target.value)}
                    disabled={callPending}
                  />
                </Label>
                <Label className="m-0 min-w-[100px] flex-1 flex-col items-stretch gap-1.5 text-xs font-normal text-muted-foreground">
                  版本号（rev_no）
                  <Input
                    inputMode="numeric"
                    placeholder="1"
                    className="font-mono text-[13px]"
                    value={revInput}
                    onChange={(event) => setRevInput(event.target.value)}
                    disabled={callPending}
                  />
                </Label>
                <Label className="m-0 min-w-[100px] flex-1 flex-col items-stretch gap-1.5 text-xs font-normal text-muted-foreground">
                  块号（block_no）
                  <Input
                    inputMode="numeric"
                    placeholder={tabIndex === 1 ? "3" : "2"}
                    className="font-mono text-[13px]"
                    value={blockInput}
                    onChange={(event) => setBlockInput(event.target.value)}
                    disabled={callPending}
                  />
                </Label>
                <Button type="button" loading={callPending} onClick={() => void handleCall()}>
                  <PlayIcon className="size-3.5" aria-hidden="true" />
                  调用交接接口
                </Button>
              </div>

              {formError && (
                <Notice tone="fail" role="alert" className="my-0">
                  {formError}
                </Notice>
              )}
              {callError !== null && <InlineError error={callError} />}

              {/* 交接成功后的下游资产可视化预览卡 */}
              {callResult && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-50/45 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Tag tone="ok">{callResult.asset_type} 交接成功</Tag>
                        <b className="truncate text-[13.5px] text-foreground">
                          {callResult.caption || `内容块 #${callResult.block_no}`}
                        </b>
                        <span className="font-mono text-[12px] text-muted-foreground">{callResult.path}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground">
                        <span className="tabular-nums">置信度 {Math.round(callResult.confidence * 100)}%</span>
                        <span>MIME: {callResult.mime_type}</span>
                        {callResult.anchors.length > 0 && (
                          <span>来源：{callResult.anchors.map(sourceLabel).join(" / ")}</span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        className="h-7 gap-1 bg-surface px-2.5 text-[12px]"
                        loading={downloadingAsset}
                        onClick={() => void handleDownloadHandoffAsset()}
                      >
                        <DownloadIcon className="size-3.5" aria-hidden="true" />
                        下载资产
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        className="h-7 gap-1 px-2.5 text-[12px]"
                        disabled={lookupPending}
                        onClick={() =>
                          void handleViewResult(callResult.request_no, {
                            assets: true,
                            blockNo: callResult.block_no,
                          })
                        }
                      >
                        <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                        在原文对照查看
                      </Button>
                    </div>
                  </div>

                  {handoffPreview.kind === "loading" && (
                    <div className="mt-3 flex items-center gap-1.5 text-[12px] text-muted-foreground">
                      <LoaderCircleIcon className="size-3.5 animate-spin" aria-hidden="true" />
                      正在加载交接资产预览…
                    </div>
                  )}

                  {handoffPreview.kind === "image" && (
                    <div className="mt-3 flex justify-center rounded-lg border border-border/80 bg-white p-3">
                      <img
                        src={handoffPreview.url}
                        alt={callResult.caption || "图表交接预览"}
                        className="max-h-[220px] max-w-full rounded object-contain"
                      />
                    </div>
                  )}

                  {handoffPreview.kind === "table" && (
                    <div className="mt-3 overflow-hidden rounded-lg border border-border/80 bg-white">
                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-[12px]">
                          <tbody>
                            {handoffPreview.rows.slice(0, 5).map((row, rIdx) => (
                              <tr
                                key={rIdx}
                                className={cn(
                                  "border-b border-border/60 last:border-b-0",
                                  rIdx === 0 && "bg-table-header font-medium text-muted-foreground",
                                )}
                              >
                                {row.slice(0, 6).map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="max-w-[180px] truncate border-r border-border/50 px-2.5 py-1.5 last:border-r-0"
                                    title={cell}
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="border-t border-border/60 bg-table-header/60 px-2.5 py-1 text-[11.5px] tabular-nums text-muted-foreground">
                        已预览前 {Math.min(5, handoffPreview.rows.length)} 行，共 {handoffPreview.rows.length} 行 ×{" "}
                        {Math.max(...handoffPreview.rows.map((r) => r.length), 0)} 列
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 标准解析 Tab：实时状态查询交互栏 */}
          {isParse && (
            <div className="space-y-2.5 rounded-xl border border-border bg-surface p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center rounded bg-emerald-600/12 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-emerald-700">
                    GET
                  </span>
                  <code className="font-mono text-[13px] font-medium text-foreground">/v1/runs/&lt;request_no&gt;</code>
                  <span className="text-[12px] text-muted-foreground">实时查询解析状态或直达结果</span>
                </div>
                {recentRuns.length > 0 && (
                  <Select
                    value={recentRuns.some((r) => r.request_no === lookupRequestNo) ? lookupRequestNo : "NONE"}
                    onValueChange={(value) => {
                      if (value !== "NONE") {
                        setLookupRequestNo(value);
                        void handleQueryLiveRun(value);
                      }
                    }}
                  >
                    <SelectTrigger aria-label="选择近期任务查询状态" className="h-8 w-[300px] max-w-full text-[12.5px]">
                      <SelectValue placeholder="从近期任务快速选择…" />
                    </SelectTrigger>
                    <SelectContent className="max-w-[360px]">
                      <SelectItem value="NONE" disabled>
                        从近期任务快速选择…
                      </SelectItem>
                      {recentRuns.map((item) => {
                        const file = fileMap[item.file_id];
                        return (
                          <SelectItem key={item.request_no} value={item.request_no}>
                            <span className="flex items-center gap-2">
                              <FileTypeIcon filename={file?.file_name} formatCode={file?.format_code} size="sm" />
                              <span className="max-w-[170px] truncate">{fileNameFor(item.file_id)}</span>
                              <span className="text-[11px] text-muted-foreground">
                                {RUN_STATUS_LABELS[item.status]}
                              </span>
                            </span>
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[240px] flex-1">
                  <SearchIcon
                    className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    aria-label="按请求号查询实时状态"
                    placeholder="输入请求编号（如 REQ-...）"
                    className="pl-8 font-mono text-[13px]"
                    value={lookupRequestNo}
                    onChange={(event) => setLookupRequestNo(event.target.value)}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  loading={lookupPending}
                  onClick={() => void handleQueryLiveRun()}
                >
                  查询实时状态
                </Button>
                <Button
                  type="button"
                  disabled={lookupPending}
                  onClick={() => void handleViewResult(lookupRequestNo)}
                >
                  <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
                  查看对应结果
                </Button>
              </div>

              {liveRunError !== null && <InlineError error={liveRunError} />}

              {liveRunResult && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-table-header/70 px-3 py-2 text-[12.5px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <RunStatusTag status={liveRunResult.status} />
                    <span className="font-mono font-medium">{liveRunResult.request_no}</span>
                    <span className="text-muted-foreground">
                      任务 #{liveRunResult.task_id} · 进度 {liveRunResult.progress}%
                      {liveRunResult.rev_no !== null ? ` · 已发布 v${liveRunResult.rev_no}` : ""}
                    </span>
                  </div>
                  <span className="text-[11.5px] text-emerald-700">下方响应区已切换为实时返回 JSON</span>
                </div>
              )}
            </div>
          )}

          {/* 请求与响应高对比代码块 */}
          <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-4 max-[1100px]:grid-cols-1">
            <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0f172a] text-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3.5 py-2">
                <div className="flex items-center gap-1" role="group" aria-label="选择请求代码语言">
                  {(
                    [
                      { key: "http", label: "HTTP" },
                      { key: "curl", label: "cURL" },
                      { key: "python", label: "Python" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setSnippetLang(item.key)}
                      className={cn(
                        "rounded-md px-2 py-0.5 font-mono text-[11.5px] transition-colors",
                        snippetLang === item.key
                          ? "bg-primary text-white font-semibold"
                          : "text-slate-400 hover:bg-slate-800 hover:text-slate-100",
                      )}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => void copy(requestText, "请求代码", "request")}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  {copiedKey === "request" ? (
                    <>
                      <CheckIcon className="size-3.5 text-emerald-400" aria-hidden="true" />
                      已复制
                    </>
                  ) : (
                    <>
                      <CopyIcon className="size-3.5" aria-hidden="true" />
                      复制请求
                    </>
                  )}
                </button>
              </div>
              <pre className="!m-0 max-h-[420px] overflow-auto !rounded-none !border-0 !bg-transparent p-4 font-mono text-[12.5px] leading-[1.65] text-slate-100">
                {requestText}
              </pre>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0f172a] text-slate-100">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-3.5 py-2">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-200">
                  <span
                    className={cn(
                      "size-2 rounded-full",
                      (isParse && liveRunResult) || (!isParse && callResult) ? "bg-emerald-400" : "bg-sky-400",
                    )}
                    aria-hidden="true"
                  />
                  {responseBadge}
                </span>
                <button
                  type="button"
                  onClick={() => void copy(responseText, "响应内容", "response")}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11.5px] text-slate-300 transition-colors hover:bg-slate-800 hover:text-white"
                >
                  {copiedKey === "response" ? (
                    <>
                      <CheckIcon className="size-3.5 text-emerald-400" aria-hidden="true" />
                      已复制
                    </>
                  ) : (
                    <>
                      <CopyIcon className="size-3.5" aria-hidden="true" />
                      复制响应
                    </>
                  )}
                </button>
              </div>
              <pre className="!m-0 max-h-[420px] overflow-auto !rounded-none !border-0 !bg-transparent p-4 font-mono text-[12.5px] leading-[1.65] text-emerald-200">
                {responseText}
              </pre>
            </div>
          </div>
        </div>
      </Card>

      {/* 服务清单弹窗：结构化能力概览 + 原始 JSON */}
      <Dialog
        open={manifestOpen}
        title="服务清单 · GET /v1/manifest"
        onClose={() => setManifestOpen(false)}
        wide
        footer={
          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="outline" onClick={() => setManifestOpen(false)}>
              关闭
            </Button>
            <Button
              type="button"
              className="ml-auto"
              disabled={!manifest}
              onClick={() => manifest && void copy(formatJson(manifest), "服务清单", "manifest")}
            >
              {copiedKey === "manifest" ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />}
              复制原始 JSON
            </Button>
          </div>
        }
      >
        {manifestLoading && (
          <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground" role="status">
            <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
            正在从服务端读取实时服务清单…
          </div>
        )}
        {manifestError !== null && !manifestLoading && (
          <Notice tone="fail" className="my-3">
            <p>{describeError(manifestError)}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-2 bg-background"
              onClick={() => {
                setManifest(null);
                void openManifest();
              }}
            >
              重新加载
            </Button>
          </Notice>
        )}
        {manifest && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-table-header/75 px-3 py-2">
                <span className="text-[11px] text-muted-foreground">服务标识</span>
                <p className="mt-0.5 font-mono text-[13px] font-semibold text-foreground">{effectiveManifest.name}</p>
              </div>
              <div className="rounded-lg border border-border bg-table-header/75 px-3 py-2">
                <span className="text-[11px] text-muted-foreground">统一入口</span>
                <p className="mt-0.5 font-mono text-[13px] font-semibold text-primary">{effectiveManifest.api}</p>
              </div>
              <div className="rounded-lg border border-border bg-table-header/75 px-3 py-2">
                <span className="text-[11px] text-muted-foreground">IR 契约版本</span>
                <p className="mt-0.5 font-mono text-[13px] font-semibold text-foreground">
                  IR {effectiveManifest.schema_ver}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-table-header/75 px-3 py-2">
                <span className="text-[11px] text-muted-foreground">健康探针</span>
                <p className="mt-0.5 font-mono text-[13px] font-semibold text-emerald-700">
                  {effectiveManifest.health}
                </p>
              </div>
            </div>

            <div>
              <span className="text-[12px] font-medium text-muted-foreground">预留的下游专项智能体交接端点</span>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {effectiveManifest.handoffs.map((endpoint) => (
                  <span
                    key={endpoint}
                    className="inline-flex items-center gap-1.5 rounded-full border border-primary/25 bg-accent/70 px-3 py-1 font-mono text-[12px] font-medium text-primary"
                  >
                    POST {endpoint}
                  </span>
                ))}
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#0f172a]">
              <div className="border-b border-slate-800 bg-slate-900/90 px-3.5 py-1.5 font-mono text-[11.5px] text-slate-400">
                GET /v1/manifest · 原始响应
              </div>
              <pre className="!m-0 max-h-[280px] overflow-auto !rounded-none !border-0 !bg-transparent p-3.5 font-mono text-[12.5px] leading-[1.6] text-emerald-200">
                {formatJson(manifest)}
              </pre>
            </div>
          </div>
        )}
      </Dialog>
    </Content>
  );
}
