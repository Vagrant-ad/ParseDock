import { useCallback, useEffect, useState } from "react";
import { api, isAbortError } from "../api/client";
import {
  Content,
  ErrorBlock,
  LoadingBlock,
  PageIntro,
  RunStatusTag,
} from "../components/Common";
import { useRouter } from "../router";
import type { FileInfo, Run, RunStatus } from "../types/api";
import { errorCodeDescription, formatBytes } from "../utils/format";

function stageText(run: Run): string {
  if (run.status === "QUEUED") return "等待调度";
  if (run.status === "RUNNING") {
    const stages = ["等待调度", "探测文件", "恢复版面", "整理资产", "校验结果"];
    return stages[Math.min(4, Math.floor(run.progress / 20))];
  }
  if (run.status === "DONE") return "解析已完成";
  if (run.status === "WARNED") return "解析完成，存在质量预警";
  return "解析失败";
}

function isActiveStatus(status: RunStatus): boolean {
  return status === "QUEUED" || status === "RUNNING";
}

export function TaskProgressPage({ taskId, requestNo }: { taskId: string; requestNo: string }) {
  const { navigate } = useRouter();
  const [run, setRun] = useState<Run | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [file, setFile] = useState<FileInfo | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api
      .getRun(requestNo, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setRun(result);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(err);
        setLoading(false);
      });
    return () => controller.abort();
  }, [requestNo, reloadTick]);

  const loadFile = useCallback(async (fileId: string, signal: AbortSignal) => {
    try {
      const [active, archived] = await Promise.all([
        api.listFiles({ archived: false, page: 1, size: 100 }, signal),
        api.listFiles({ archived: true, page: 1, size: 100 }, signal),
      ]);
      if (signal.aborted) return;
      const found = [...active.items, ...archived.items].find((item) => item.file_id === fileId) || null;
      setFile(found);
    } catch {
      // 文件名缺失时退回显示原件编号
    }
  }, []);

  useEffect(() => {
    if (!run) return;
    const controller = new AbortController();
    void loadFile(run.file_id, controller.signal);
    return () => controller.abort();
  }, [run?.file_id, loadFile]);

  const active = run ? isActiveStatus(run.status) : false;

  useEffect(() => {
    if (!active || !run) return;
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setInterval(() => {
      api
        .getRun(requestNo, controller.signal)
        .then((result) => {
          if (!cancelled) setRun(result);
        })
        .catch(() => undefined);
    }, 2000);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [active, requestNo, run?.request_no]);

  const reload = () => setReloadTick((tick) => tick + 1);

  if (loading && !run) {
    return (
      <Content>
        <PageIntro title={requestNo} subtitle={`任务 #${taskId}`} />
        <div className="card">
          <LoadingBlock text="正在加载运行信息…" />
        </div>
      </Content>
    );
  }

  if (error || !run) {
    return (
      <Content>
        <PageIntro title={requestNo} subtitle={`任务 #${taskId}`} />
        <div className="card">
          <ErrorBlock error={error} onRetry={reload} />
          <div className="flex" style={{ marginTop: 16 }}>
            <button type="button" className="line" onClick={() => navigate("/tasks")}>
              返回任务列表
            </button>
          </div>
        </div>
      </Content>
    );
  }

  const failed = run.status === "FAILED";
  const success = (run.status === "DONE" || run.status === "WARNED") && run.rev_no !== null;
  const fileName = file?.file_name || `文档 #${run.file_id}`;

  return (
    <Content>
      <PageIntro
        title={run.request_no}
        subtitle={
          <>
            {fileName}
            {file ? ` · ${formatBytes(file.size_bytes)}` : ""}
          </>
        }
        actions={<RunStatusTag status={run.status} />}
      />
      <div className="card">
        <h2>{stageText(run)}</h2>
        {failed ? (
          <div className="note fail">
            <b>{run.error_code || "FAILED"}</b>
            <p>{errorCodeDescription(run.error_code)}</p>
          </div>
        ) : (
          <>
            <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={run.progress}>
              <div style={{ width: `${Math.max(0, Math.min(100, run.progress))}%` }} />
            </div>
            <p>
              {run.progress}%　<span className="muted">任务 #{run.task_id}</span>
            </p>
          </>
        )}
        {run.status === "WARNED" && (
          <div className="note warn">结果已发布并带有质量预警，请前往原文对照查看质量报告与预警内容。</div>
        )}
        {active && (
          <p className="muted" role="status">
            运行状态每 2 秒自动刷新，结束后停止轮询。
          </p>
        )}
        <div className="flex" style={{ marginTop: 16 }}>
          {success && (
            <button
              type="button"
              className="primary"
              onClick={() =>
                navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${run.rev_no}`)
              }
            >
              查看结果
            </button>
          )}
          {failed && (
            <button type="button" className="primary" onClick={() => navigate("/new")}>
              重新选择文件
            </button>
          )}
          <button type="button" className="line" onClick={() => navigate(`/trace/${encodeURIComponent(run.request_no)}`)}>
            加工记录
          </button>
          <button type="button" className="line" onClick={() => navigate("/tasks")}>
            返回任务列表
          </button>
        </div>
      </div>
    </Content>
  );
}