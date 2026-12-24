import { useEffect, useState } from "react";
import { LoaderCircleIcon } from "lucide-react";
import { api, isAbortError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Content, ErrorBlock, LoadingBlock, PageIntro } from "../components/Common";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useRouter } from "../router";
import type { Run } from "../types/api";
import { resolveWorkbenchAccess } from "../workbench/access";
import type { AccessResolution } from "../workbench/types";
import { Workbench } from "../workbench/Workbench";

export function WorkbenchRedirectPage() {
  const { navigate } = useRouter();
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api
      .listTasks({ page: 1, size: 50 }, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        const target: Run | undefined = page.items.find(
          (run) => (run.status === "DONE" || run.status === "WARNED") && run.rev_no !== null,
        );
        if (target) {
          navigate(
            `/tasks/${target.task_id}/runs/${encodeURIComponent(target.request_no)}/revisions/${target.rev_no}`,
            { replace: true },
          );
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(err);
        setLoading(false);
      });
    return () => controller.abort();
  }, [navigate, reloadTick]);

  return (
    <Content>
      <PageIntro title="原文对照" subtitle="打开最近一次已发布的解析结果。" />
      <Card>
        {loading && <LoadingBlock text="正在查找可用结果…" />}
        {!loading && error !== null && (
          <ErrorBlock error={error} onRetry={() => setReloadTick((tick) => tick + 1)} />
        )}
        {!loading && error === null && (
          <div className="empty muted">
            <p>还没有已发布的解析结果。</p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <Button type="button" onClick={() => navigate("/new")}>
                新建解析
              </Button>
              <Button type="button" variant="outline" onClick={() => navigate("/tasks")}>
                查看解析任务
              </Button>
            </div>
          </div>
        )}
      </Card>
    </Content>
  );
}

type AccessState = { phase: "loading" } | { phase: "ready"; resolution: AccessResolution };

export function WorkbenchMount({
  taskId,
  requestNo,
  revNo,
}: {
  taskId: string;
  requestNo: string;
  revNo: string;
}) {
  const { search, navigate } = useRouter();
  const { user } = useAuth();
  const [state, setState] = useState<AccessState>({ phase: "loading" });
  const [tick, setTick] = useState(0);

  // 宿主先用仅所有者可见的 getRun 确认权限；access 未由结果接口返回，无法确认时降级为 denied
  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    setState({ phase: "loading" });
    resolveWorkbenchAccess(api, { taskId, requestNo, revNo }, user.role, controller.signal)
      .then((resolution) => {
        if (!controller.signal.aborted) setState({ phase: "ready", resolution });
      })
      .catch((error) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setState({
          phase: "ready",
          resolution: { access: "denied", message: "无法确认访问权限，请刷新后重试。" },
        });
      });
    return () => controller.abort();
  }, [taskId, requestNo, revNo, user, tick]);

  if (!user || state.phase === "loading") {
    return (
      <div
        role="status"
        className="flex min-h-[calc(100dvh-68px)] items-center justify-center gap-2 text-sm text-muted-foreground"
      >
        <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
        正在确认访问权限…
      </div>
    );
  }

  const { resolution } = state;
  const retryAccessable =
    resolution.access === "denied" && Boolean(resolution.message && /无法确认访问权限|稍后重试/.test(resolution.message));
  return (
    <Workbench
      taskId={taskId}
      requestNo={requestNo}
      revNo={revNo}
      client={api}
      access={resolution.access}
      fileId={resolution.fileId}
      filename={resolution.filename}
      formatCode={resolution.formatCode}
      search={search}
      notice={resolution.message}
      onOpenRevision={(nextRev) =>
        navigate(`/tasks/${taskId}/runs/${encodeURIComponent(requestNo)}/revisions/${nextRev}`)
      }
      onOpenTrace={() => navigate(`/trace/${encodeURIComponent(requestNo)}`)}
      onBack={() => navigate("/tasks")}
      onRetryAccess={retryAccessable ? () => setTick((value) => value + 1) : undefined}
    />
  );
}

export function NotFoundPage() {
  const { navigate } = useRouter();
  return (
    <Content>
      <PageIntro title="页面不存在" subtitle="请检查访问地址，或返回工作台继续操作。" />
      <Card>
        <div className="empty muted">
          <p>未找到对应页面。</p>
          <Button type="button" onClick={() => navigate("/tasks")}>
            返回解析任务
          </Button>
        </div>
      </Card>
    </Content>
  );
}
