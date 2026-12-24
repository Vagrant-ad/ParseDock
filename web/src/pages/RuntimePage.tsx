import { useEffect, useState } from "react";
import { api, isAbortError } from "../api/client";
import {
  ConfirmDialog,
  Content,
  ErrorBlock,
  InlineError,
  LoadingBlock,
  Notice,
  PageIntro,
  Tag,
} from "../components/Common";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRouter } from "../router";
import type { ModelMode, Runtime } from "../types/api";
import { MODEL_MODE_LABELS, formatDateTime } from "../utils/format";

export function RuntimePage() {
  const { navigate } = useRouter();
  const { toast } = useToast();
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const [mode, setMode] = useState<ModelMode>("OFF");
  const [modelVer, setModelVer] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<unknown>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api
      .getRuntime(controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setRuntime(data);
        setMode(data.model_mode);
        setModelVer(data.model_ver ?? "");
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(err);
        setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick]);

  const reload = () => setReloadTick((tick) => tick + 1);

  const handleApply = async () => {
    setApplying(true);
    setApplyError(null);
    try {
      const created = await api.createPolicy({
        model_mode: mode,
        model_ver: mode === "OFF" ? null : modelVer.trim(),
      });
      toast(`策略 v${created.policy_id} 已生效。`, "ok");
      setConfirmOpen(false);
      setModelVer(mode === "OFF" ? "" : modelVer.trim());
      reload();
    } catch (err) {
      setApplyError(err);
    } finally {
      setApplying(false);
    }
  };

  if (loading && !runtime) {
    return (
      <Content>
        <PageIntro title="运行配置" subtitle="仅管理员可修改运行策略。更改对后续请求生效。" />
        <Card>
          <LoadingBlock text="正在加载运行配置…" />
        </Card>
      </Content>
    );
  }

  if (error || !runtime) {
    return (
      <Content>
        <PageIntro title="运行配置" subtitle="仅管理员可修改运行策略。更改对后续请求生效。" />
        <Card>
          <ErrorBlock error={error} onRetry={reload} />
        </Card>
      </Content>
    );
  }

  const targetVer = mode === "OFF" ? null : modelVer.trim() || null;
  const dirty = mode !== runtime.model_mode || targetVer !== (runtime.model_ver ?? null);
  const modeTone = runtime.model_mode === "LOCAL" ? "ok" : runtime.model_mode === "EXTERNAL" ? "warn" : "info";
  const modeTag = runtime.model_mode === "LOCAL" ? "仅域内" : runtime.model_mode === "EXTERNAL" ? "需出域授权" : "已关闭";

  return (
    <Content>
      <PageIntro
        title="运行配置"
        subtitle="仅管理员可修改运行策略。更改对后续请求生效。"
        actions={
          <Button type="button" variant="outline" loading={loading} onClick={reload}>
            刷新状态
          </Button>
        }
      />
      <div className="grid grid-cols-[minmax(0,1.45fr)_minmax(260px,1fr)] items-start gap-5 max-[1140px]:grid-cols-1">
        <Card>
          <h2>大模型策略</h2>
          <div className="entry flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <b>当前策略 v{runtime.policy_id}</b>
              <br />
              <small>{MODEL_MODE_LABELS[runtime.model_mode] || runtime.model_mode}</small>
            </div>
            <Tag tone={modeTone}>{modeTag}</Tag>
          </div>
          <div className="entry flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <b>生效时间</b>
              <br />
              <small>{formatDateTime(runtime.effective_at)}</small>
            </div>
          </div>
          <div className="entry flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <b>模型版本</b>
              <br />
              <small>{runtime.model_ver || "—"}</small>
            </div>
          </div>
          <Label className="my-4 flex flex-col items-stretch gap-1.5">
            模型调用
            <Select
              value={mode}
              disabled={applying}
              onValueChange={(value) => {
                setMode(value as ModelMode);
                setFormError(null);
                setApplyError(null);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="OFF">关闭大模型</SelectItem>
                <SelectItem value="LOCAL">仅本地大模型</SelectItem>
                <SelectItem value="EXTERNAL">外部 API</SelectItem>
              </SelectContent>
            </Select>
          </Label>
          {mode !== "OFF" && (
            <Label className="my-4 flex flex-col items-stretch gap-1.5">
              模型版本
              <Input
                value={modelVer}
                placeholder={mode === "LOCAL" ? "例如 local-llm-v1" : "例如 external-api-v1"}
                onChange={(event) => {
                  setModelVer(event.target.value);
                  setFormError(null);
                  setApplyError(null);
                }}
                disabled={applying}
              />
            </Label>
          )}
          {mode === "EXTERNAL" && (
            <Notice tone="warn">
              外部 API 会产生出域调用，仅在被部署环境允许时生效；未获授权时请求会被阻断。
            </Notice>
          )}
          <Notice tone="info">
            关闭大模型时仍可执行本地 OCR、结构校验和规则重试。外部请求始终受部署授权约束。
          </Notice>
          {formError && (
            <Notice tone="fail" role="alert">
              {formError}
            </Notice>
          )}
          {applyError !== null && !confirmOpen && <InlineError error={applyError} />}
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              disabled={!dirty || applying}
              loading={applying}
              onClick={() => {
                if (mode !== "OFF" && !modelVer.trim()) {
                  setFormError("启用大模型时必须填写模型版本。");
                  return;
                }
                setFormError(null);
                setApplyError(null);
                setConfirmOpen(true);
              }}
            >
              应用策略
            </Button>
            {!dirty && <small className="muted">当前配置未变更</small>}
          </div>
        </Card>

        <Card>
          <h2>服务状态</h2>
          <div className="entry flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <b>parser.document</b>
              <br />
              <small>HTTP v1 · IR 1.0</small>
            </div>
            <Tag tone={runtime.registered ? "ok" : "warn"}>{runtime.registered ? "已注册" : "未注册"}</Tag>
          </div>
          <div className="entry flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <b>解析服务</b>
              <br />
              <small>{runtime.healthy ? "健康检查通过" : "健康检查未通过"}</small>
            </div>
            <Tag tone={runtime.healthy ? "ok" : "fail"}>{runtime.healthy ? "就绪" : "不可用"}</Tag>
          </div>
          <h3>最近请求</h3>
          {runtime.request_no ? (
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>{runtime.request_no}</b>
                <br />
                <small>最近一次受理的请求，点击右侧查看运行追溯</small>
              </div>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto px-1.5 py-0.5"
                onClick={() => navigate(`/trace/${encodeURIComponent(runtime.request_no!)}`)}
              >
                追溯
              </Button>
            </div>
          ) : (
            <p className="muted">暂无请求记录。</p>
          )}
          <h3>分项调用统计</h3>
          <div className="statRows">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <span>本地 OCR</span>
              <b>{runtime.counts.OCR_LOCAL} 次</b>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <span>本地大模型</span>
              <b>{runtime.counts.LLM_LOCAL} 次</b>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <span>外部调用</span>
              <b>{runtime.counts.EXTERNAL} 次</b>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <span>拦截外呼</span>
              <b>{runtime.counts.BLOCKED} 次</b>
            </div>
          </div>
          <small className="muted">当前策略与最近一次请求分开展示；历史统计不会随新策略切换。</small>
        </Card>
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="确认应用策略"
        message={
          <>
            将追加策略：{MODEL_MODE_LABELS[mode]}
            {mode !== "OFF" ? ` · 模型版本 ${modelVer.trim()}` : ""}。新策略仅对后续请求生效，历史记录与统计保留。
          </>
        }
        confirmLabel="确认应用"
        pending={applying}
        error={applyError}
        onCancel={() => {
          if (!applying) {
            setConfirmOpen(false);
            setApplyError(null);
          }
        }}
        onConfirm={() => void handleApply()}
      />
    </Content>
  );
}