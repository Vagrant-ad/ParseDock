import { useEffect, useMemo, useState } from "react";
import { api, describeError } from "../api/client";
import {
  ACCEPTED_EXAMPLE,
  CHART_HANDOFF_EXAMPLE,
  MANIFEST_EXAMPLE,
  TABLE_HANDOFF_EXAMPLE,
} from "../api/examples";
import { Content, InlineError, Notice, PageIntro, Tag } from "../components/Common";
import { Dialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useRouter, useSearchParams } from "../router";
import type { Handoff } from "../types/api";
import { copyText, formatJson } from "../utils/format";

const TABS = [
  { key: "parse", label: "标准解析", path: "/v1/parse", example: TABLE_HANDOFF_EXAMPLE },
  { key: "table", label: "表格识别与还原", path: "/v1/handoff/table", example: TABLE_HANDOFF_EXAMPLE },
  { key: "chart", label: "图表数据化", path: "/v1/handoff/chart", example: CHART_HANDOFF_EXAMPLE },
] as const;

const PARSE_REQUEST_EXAMPLE = `POST /v1/parse
Cookie: JSESSIONID=<session>
X-CSRF-TOKEN: <token>
Idempotency-Key: REQ-0246
Content-Type: multipart/form-data

file = <binary>
schema = 1.0
config = {"route":"AUTO"}`;

export function ApiPage() {
  const { navigate } = useRouter();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const tabParam = searchParams.get("tab");
  const tabIndex = tabParam === "table" ? 1 : tabParam === "chart" ? 2 : 0;
  const tab = TABS[tabIndex];
  const isParse = tabIndex === 0;

  const [manifestOpen, setManifestOpen] = useState(false);
  const [manifest, setManifest] = useState<typeof MANIFEST_EXAMPLE | null>(null);
  const [manifestLoading, setManifestLoading] = useState(false);
  const [manifestError, setManifestError] = useState<unknown>(null);

  const [requestNoInput, setRequestNoInput] = useState("");
  const [revInput, setRevInput] = useState("");
  const [blockInput, setBlockInput] = useState("");
  const [callPending, setCallPending] = useState(false);
  const [callResult, setCallResult] = useState<Handoff | null>(null);
  const [callError, setCallError] = useState<unknown>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [lookupRequestNo, setLookupRequestNo] = useState("");
  const [lookupPending, setLookupPending] = useState(false);

  useEffect(() => {
    setCallResult(null);
    setCallError(null);
    setFormError(null);
  }, [tabIndex]);

  const setTab = (index: number) => {
    const key = TABS[index].key;
    navigate(key === "parse" ? "/api" : `/api?tab=${key}`, { replace: true });
  };

  const copy = async (text: string, label: string) => {
    const ok = await copyText(text);
    if (ok) toast(`${label}已复制。`, "ok");
    else toast("复制失败，请手动选择内容后复制。", "warn");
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
    if (isParse) return PARSE_REQUEST_EXAMPLE;
    return `POST ${tab.path}\nCookie: JSESSIONID=<session>\nX-CSRF-TOKEN: <token>\nContent-Type: application/json\n\n${formatJson(requestBody)}`;
  }, [isParse, tab.path, requestBody]);

  const responseExample = isParse ? ACCEPTED_EXAMPLE : handoffExample;
  const responseText = callResult && !isParse ? formatJson(callResult) : formatJson(responseExample);

  const handleCall = async () => {
    const requestNo = requestNoInput.trim();
    const revNo = Number(revInput);
    const blockNo = Number(blockInput);
    setFormError(null);
    setCallError(null);
    setCallResult(null);
    if (!requestNo) {
      setFormError("请输入请求编号。");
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
      toast("接口调用成功。", "ok");
    } catch (err) {
      setCallError(err);
      toast(describeError(err), "fail");
    } finally {
      setCallPending(false);
    }
  };

  const locateRun = async (requestNo: string) => {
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
      const query =
        options?.assets && options.blockNo
          ? `?tab=assets&block=${options.blockNo}`
          : "";
      navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${run.rev_no}${query}`);
    } catch (err) {
      toast(describeError(err), "fail");
    } finally {
      setLookupPending(false);
    }
  };

  return (
    <Content>
      <PageIntro
        title="接口集成"
        subtitle="parser.document　/　HTTP v1　/　IR 1.0"
        actions={
          <Button type="button" variant="outline" onClick={() => void openManifest()}>
            服务清单
          </Button>
        }
      />
      <Card className="gap-0 overflow-hidden p-0">
        <Tabs value={tab.key} onValueChange={(value) => {
          const nextIndex = TABS.findIndex((item) => item.key === value);
          if (nextIndex >= 0) setTab(nextIndex);
        }} className="gap-0">
          <TabsList variant="line" className="h-auto w-full justify-start gap-4 border-b border-border bg-transparent px-[18px] pt-1">
            {TABS.map((item) => (
              <TabsTrigger key={item.key} value={item.key} className="h-auto flex-none px-1 py-3.5">
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="p-[18px]">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <h2>
              <span className="font-semibold text-primary">POST</span>　{tab.path}
            </h2>
            {isParse && <Tag tone="info">异步解析</Tag>}
          </div>
          <p className="muted">
            {isParse
              ? "先获取 CSRF 令牌并登录。提交后按请求号查询运行状态。"
              : "通过请求、版本和块号定位资产，下游按授权下载。"}
          </p>

          {!isParse && (
            <>
              <div className="handoffForm">
                <Label className="m-0 min-w-[130px] flex-1 flex-col items-stretch gap-1.5 text-xs font-normal text-muted-foreground">
                  请求编号
                  <Input
                    placeholder="REQ-0001"
                    value={requestNoInput}
                    onChange={(event) => setRequestNoInput(event.target.value)}
                    disabled={callPending}
                  />
                </Label>
                <Label className="m-0 min-w-[130px] flex-1 flex-col items-stretch gap-1.5 text-xs font-normal text-muted-foreground">
                  版本号
                  <Input
                    inputMode="numeric"
                    placeholder="1"
                    value={revInput}
                    onChange={(event) => setRevInput(event.target.value)}
                    disabled={callPending}
                  />
                </Label>
                <Label className="m-0 min-w-[130px] flex-1 flex-col items-stretch gap-1.5 text-xs font-normal text-muted-foreground">
                  块号
                  <Input
                    inputMode="numeric"
                    placeholder={tabIndex === 1 ? "3" : "2"}
                    value={blockInput}
                    onChange={(event) => setBlockInput(event.target.value)}
                    disabled={callPending}
                  />
                </Label>
                <Button type="button" loading={callPending} onClick={() => void handleCall()}>
                  调用接口
                </Button>
              </div>
              {formError && (
                <Notice tone="fail" role="alert" className="my-3">
                  {formError}
                </Notice>
              )}
              {callError !== null && <InlineError error={callError} />}
              {callResult && (
                <Notice tone="ok" className="my-3">
                  <div className="flex w-full items-center justify-between gap-3">
                    <span>
                      已返回 {callResult.asset_type} 资产 · {callResult.path} · 置信度{" "}
                      {Math.round(callResult.confidence * 100)}%
                    </span>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto shrink-0 px-1.5 py-0.5"
                      disabled={lookupPending}
                      onClick={() =>
                        void handleViewResult(callResult.request_no, {
                          assets: true,
                          blockNo: callResult.block_no,
                        })
                      }
                    >
                      查看对应资产
                    </Button>
                  </div>
                </Notice>
              )}
            </>
          )}

          <div className="grid grid-cols-[minmax(0,1.45fr)_minmax(260px,1fr)] items-start gap-5 max-[1140px]:grid-cols-1">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <b>请求</b>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto px-1.5 py-0.5"
                  onClick={() => void copy(requestText, "请求")}
                >
                  复制请求
                </Button>
              </div>
              <pre className="max-h-[420px] overflow-auto">{requestText}</pre>
              {isParse && (
                <>
                  <p className="muted">GET /v1/runs/&lt;request_no&gt;</p>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Input
                      aria-label="按请求号查看结果"
                      placeholder="输入请求号查看结果"
                      className="min-w-[200px] flex-1"
                      value={lookupRequestNo}
                      onChange={(event) => setLookupRequestNo(event.target.value)}
                    />
                    <Button
                      type="button"
                      loading={lookupPending}
                      onClick={() => void handleViewResult(lookupRequestNo)}
                    >
                      查看对应结果
                    </Button>
                  </div>
                </>
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <b>
                  响应 · {callResult && !isParse ? "实时" : isParse ? "契约示例 202" : "契约示例 200"}
                </b>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto px-1.5 py-0.5"
                  onClick={() => void copy(responseText, "响应")}
                >
                  复制响应
                </Button>
              </div>
              <pre className="max-h-[420px] overflow-auto">{responseText}</pre>
            </div>
          </div>
        </div>
      </Card>

      <Dialog
        open={manifestOpen}
        title="服务清单"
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
              onClick={() => manifest && void copy(formatJson(manifest), "清单")}
            >
              复制清单
            </Button>
          </div>
        }
      >
        {manifestLoading && <p className="muted">正在加载服务清单…</p>}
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
        {manifest && <pre>{formatJson(manifest)}</pre>}
      </Dialog>
    </Content>
  );
}