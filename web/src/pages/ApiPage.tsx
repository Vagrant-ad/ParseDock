import { useEffect, useMemo, useState } from "react";
import { api, describeError } from "../api/client";
import {
  ACCEPTED_EXAMPLE,
  CHART_HANDOFF_EXAMPLE,
  MANIFEST_EXAMPLE,
  TABLE_HANDOFF_EXAMPLE,
} from "../api/examples";
import { Content, InlineError, PageIntro, Tag } from "../components/Common";
import { Dialog } from "../components/Dialog";
import { useToast } from "../components/Toast";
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
    if (!hasInput) return handoffExample;
    return {
      request_no: requestNoInput.trim() || "REQ-0001",
      rev_no: Number(revInput) || 0,
      block_no: Number(blockInput) || 0,
    };
  }, [requestNoInput, revInput, blockInput, handoffExample]);

  const requestText = useMemo(() => {
    if (isParse) return PARSE_REQUEST_EXAMPLE;
    return `POST ${tab.path}\nContent-Type: application/json\n\n${formatJson(requestBody)}`;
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
          <button type="button" className="line" onClick={() => void openManifest()}>
            服务清单
          </button>
        }
      />
      <div className="card flat">
        <nav>
          {TABS.map((item, index) => (
            <button key={item.key} type="button" className={index === tabIndex ? "on" : ""} onClick={() => setTab(index)}>
              {item.label}
            </button>
          ))}
        </nav>
        <div className="pad">
          <div className="flex between">
            <h2>
              <span className="blue">POST</span>　{tab.path}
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
                <label>
                  请求编号
                  <input
                    placeholder="REQ-0001"
                    value={requestNoInput}
                    onChange={(event) => setRequestNoInput(event.target.value)}
                    disabled={callPending}
                  />
                </label>
                <label>
                  版本号
                  <input
                    inputMode="numeric"
                    placeholder="1"
                    value={revInput}
                    onChange={(event) => setRevInput(event.target.value)}
                    disabled={callPending}
                  />
                </label>
                <label>
                  块号
                  <input
                    inputMode="numeric"
                    placeholder={tabIndex === 1 ? "3" : "2"}
                    value={blockInput}
                    onChange={(event) => setBlockInput(event.target.value)}
                    disabled={callPending}
                  />
                </label>
                <button type="button" className="primary" disabled={callPending} onClick={() => void handleCall()}>
                  {callPending ? "调用中…" : "调用接口"}
                </button>
              </div>
              {formError && (
                <div className="note fail" role="alert">
                  {formError}
                </div>
              )}
              {callError !== null && <InlineError error={callError} />}
              {callResult && (
                <div className="note ok flex between">
                  <span>
                    已返回 {callResult.asset_type} 资产 · {callResult.path} · 置信度{" "}
                    {Math.round(callResult.confidence * 100)}%
                  </span>
                  <button
                    type="button"
                    className="link"
                    disabled={lookupPending}
                    onClick={() =>
                      void handleViewResult(callResult.request_no, {
                        assets: true,
                        blockNo: callResult.block_no,
                      })
                    }
                  >
                    查看对应资产
                  </button>
                </div>
              )}
            </>
          )}

          <div className="grid">
            <div>
              <div className="flex between">
                <b>请求</b>
                <button type="button" className="link" onClick={() => void copy(requestText, "请求")}>
                  复制请求
                </button>
              </div>
              <pre>{requestText}</pre>
              {isParse && (
                <>
                  <p className="muted">GET /v1/runs/&lt;request_no&gt;</p>
                  <div className="flex">
                    <input
                      aria-label="按请求号查看结果"
                      placeholder="输入请求号查看结果"
                      value={lookupRequestNo}
                      onChange={(event) => setLookupRequestNo(event.target.value)}
                    />
                    <button
                      type="button"
                      className="primary"
                      disabled={lookupPending}
                      onClick={() => void handleViewResult(lookupRequestNo)}
                    >
                      {lookupPending ? "查询中…" : "查看对应结果"}
                    </button>
                  </div>
                </>
              )}
            </div>
            <div>
              <div className="flex between">
                <b>
                  响应 · {callResult && !isParse ? "实时" : isParse ? "契约示例 202" : "契约示例 200"}
                </b>
                <button type="button" className="link" onClick={() => void copy(responseText, "响应")}>
                  复制响应
                </button>
              </div>
              <pre>{responseText}</pre>
            </div>
          </div>
        </div>
      </div>

      <Dialog
        open={manifestOpen}
        title="服务清单"
        onClose={() => setManifestOpen(false)}
        wide
        footer={
          <div className="flex">
            <button type="button" className="line" onClick={() => setManifestOpen(false)}>
              关闭
            </button>
            <button
              type="button"
              className="primary end"
              disabled={!manifest}
              onClick={() => manifest && void copy(formatJson(manifest), "清单")}
            >
              复制清单
            </button>
          </div>
        }
      >
        {manifestLoading && <p className="muted">正在加载服务清单…</p>}
        {manifestError !== null && !manifestLoading && (
          <div className="note fail">
            <p>{describeError(manifestError)}</p>
            <button
              type="button"
              className="line"
              onClick={() => {
                setManifest(null);
                void openManifest();
              }}
            >
              重新加载
            </button>
          </div>
        )}
        {manifest && <pre>{formatJson(manifest)}</pre>}
      </Dialog>
    </Content>
  );
}