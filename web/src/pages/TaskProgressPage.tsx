import { useCallback, useEffect, useState } from "react";
import { api, isAbortError } from "../api/client";
import {
  Content,
  ErrorBlock,
  LoadingBlock,
  Notice,
  PageIntro,
  RunStatusTag,
} from "../components/Common";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useRouter } from "../router";
import type { FileInfo, Run, RunStatus } from "../types/api";
import { errorCodeDescription, formatBytes } from "../utils/format";

function stageText(run: Run): string {
  if (run.status === "QUEUED") return "等待调度执行";
  if (run.status === "RUNNING") return "正在解析文档";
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
        <Card>
          <LoadingBlock text="正在加载运行信息…" />
        </Card>
      </Content>
    );
  }

  if (error || !run) {
    return (
      <Content>
        <PageIntro title={requestNo} subtitle={`任务 #${taskId}`} />
        <Card>
          <ErrorBlock error={error} onRetry={reload} />
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <Button type="button" variant="outline" onClick={() => navigate("/tasks")}>
              返回任务列表
            </Button>
          </div>
        </Card>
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
      <Card>
        <h2>{stageText(run)}</h2>
        {failed ? (
          <Notice tone="fail">
            <b>{run.error_code || "FAILED"}</b>
            <p>{errorCodeDescription(run.error_code)}</p>
          </Notice>
        ) : (
          <>
            <Progress
              value={Math.max(0, Math.min(100, run.progress))}
              className="my-3.5 h-[7px]"
              aria-label="解析进度"
            />
            <p>
              {run.progress}%　<span className="muted">任务 #{run.task_id}</span>
            </p>
          </>
        )}
        {run.status === "WARNED" && (
          <Notice tone="warn">结果已发布并带有质量预警，请前往原文对照查看质量报告与预警内容。</Notice>
        )}
        {active && (
          <p className="muted" role="status">
            运行状态每 2 秒自动刷新，结束后停止轮询。
          </p>
        )}
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          {success && (
            <Button
              type="button"
              onClick={() =>
                navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}/revisions/${run.rev_no}`)
              }
            >
              查看结果
            </Button>
          )}
          {failed && (
            <>
              <Button
                type="button"
                onClick={() =>
                  navigate(`/new?file=${encodeURIComponent(run.file_id)}&task=${encodeURIComponent(run.task_id)}`)
                }
              >
                重新解析该任务
              </Button>
              <Button type="button" variant="outline" onClick={() => navigate("/new")}>
                更换文件新建
              </Button>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate(`/trace/${encodeURIComponent(run.request_no)}`)}
          >
            加工记录
          </Button>
          <Button type="button" variant="outline" onClick={() => navigate("/tasks")}>
            返回任务列表
          </Button>
        </div>
      </Card>
    </Content>
  );
}