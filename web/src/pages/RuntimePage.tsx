import { useEffect, useState } from "react";
import { api, isAbortError } from "../api/client";
import {
  ConfirmDialog,
  Content,
  ErrorBlock,
  InlineError,
  LoadingBlock,
  PageIntro,
  Tag,
} from "../components/Common";
import { useToast } from "../components/Toast";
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
        <div className="card">
          <LoadingBlock text="正在加载运行配置…" />
        </div>
      </Content>
    );
  }

  if (error || !runtime) {
    return (
      <Content>
        <PageIntro title="运行配置" subtitle="仅管理员可修改运行策略。更改对后续请求生效。" />
        <div className="card">
          <ErrorBlock error={error} onRetry={reload} />
        </div>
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
          <button type="button" className="line" onClick={reload} disabled={loading}>
            {loading ? "刷新中…" : "刷新状态"}
          </button>
        }
      />
      <div className="grid">
        <div className="card">
          <h2>大模型策略</h2>
          <div className="entry flex between">
            <div>
              <b>当前策略 v{runtime.policy_id}</b>
              <br />
              <small>{MODEL_MODE_LABELS[runtime.model_mode] || runtime.model_mode}</small>
            </div>
            <Tag tone={modeTone}>{modeTag}</Tag>
          </div>
          <div className="entry flex between">
            <div>
              <b>生效时间</b>
              <br />
              <small>{formatDateTime(runtime.effective_at)}</small>
            </div>
          </div>
          <div className="entry flex between">
            <div>
              <b>模型版本</b>
              <br />
              <small>{runtime.model_ver || "—"}</small>
            </div>
          </div>
          <label>
            模型调用
            <select
              value={mode}
              onChange={(event) => {
                setMode(event.target.value as ModelMode);
                setFormError(null);
                setApplyError(null);
              }}
              disabled={applying}
            >
              <option value="OFF">关闭大模型</option>
              <option value="LOCAL">仅本地大模型</option>
              <option value="EXTERNAL">外部 API</option>
            </select>
          </label>
          {mode !== "OFF" && (
            <label>
              模型版本
              <input
                value={modelVer}
                placeholder={mode === "LOCAL" ? "例如 local-llm-v1" : "例如 external-api-v1"}
                onChange={(event) => {
                  setModelVer(event.target.value);
                  setFormError(null);
                  setApplyError(null);
                }}
                disabled={applying}
              />
            </label>
          )}
          {mode === "EXTERNAL" && (
            <div className="note warn">外部 API 会产生出域调用，仅在被部署环境允许时生效；未获授权时请求会被阻断。</div>
          )}
          <div className="note info">
            关闭大模型时仍可执行本地 OCR、结构校验和规则重试。外部请求始终受部署授权约束。
          </div>
          {formError && (
            <div className="note fail" role="alert">
              {formError}
            </div>
          )}
          {applyError !== null && !confirmOpen && <InlineError error={applyError} />}
          <button
            type="button"
            className="primary"
            disabled={!dirty || applying}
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
          </button>
          {!dirty && <small className="muted" style={{ marginLeft: 10 }}>当前配置未变更</small>}
        </div>

        <div className="card">
          <h2>服务状态</h2>
          <div className="entry flex between">
            <div>
              <b>parser.document</b>
              <br />
              <small>HTTP v1 · IR 1.0</small>
            </div>
            <Tag tone={runtime.registered ? "ok" : "warn"}>{runtime.registered ? "已注册" : "未注册"}</Tag>
          </div>
          <div className="entry flex between">
            <div>
              <b>解析服务</b>
              <br />
              <small>{runtime.healthy ? "健康检查通过" : "健康检查未通过"}</small>
            </div>
            <Tag tone={runtime.healthy ? "ok" : "fail"}>{runtime.healthy ? "就绪" : "不可用"}</Tag>
          </div>
          <h3>最近请求</h3>
          {runtime.request_no ? (
            <div className="entry flex between">
              <div>
                <b>{runtime.request_no}</b>
                <br />
                <small>最近一次受理的请求，点击右侧查看运行追溯</small>
              </div>
              <button type="button" className="link" onClick={() => navigate(`/trace/${encodeURIComponent(runtime.request_no!)}`)}>
                追溯
              </button>
            </div>
          ) : (
            <p className="muted">暂无请求记录。</p>
          )}
          <h3>分项调用统计</h3>
          <div className="statRows">
            <div className="flex between">
              <span>本地 OCR</span>
              <b>{runtime.counts.OCR_LOCAL} 次</b>
            </div>
            <div className="flex between">
              <span>本地大模型</span>
              <b>{runtime.counts.LLM_LOCAL} 次</b>
            </div>
            <div className="flex between">
              <span>外部调用</span>
              <b>{runtime.counts.EXTERNAL} 次</b>
            </div>
            <div className="flex between">
              <span>拦截外呼</span>
              <b>{runtime.counts.BLOCKED} 次</b>
            </div>
          </div>
          <small className="muted">当前策略与最近一次请求分开展示；历史统计不会随新策略切换。</small>
        </div>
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