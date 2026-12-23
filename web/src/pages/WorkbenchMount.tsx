import { useEffect, useState } from "react";
import { api, isAbortError } from "../api/client";
import { Content, ErrorBlock, LoadingBlock, Notice, PageIntro } from "../components/Common";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useRouter } from "../router";
import type { Run } from "../types/api";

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
  return (
    <Content>
      <PageIntro
        title="原文对照"
        subtitle={`请求 ${requestNo} · 任务 #${taskId} · 版本 v${revNo}`}
      />
      <Card>
        <h2>原文对照工作台</h2>
        <Notice tone="info">
          原文对照工作台由 workbench 模块提供；路由与请求、版本参数已按契约挂载就绪。
        </Notice>
        <p className="muted">
          路由：/tasks/{taskId}/runs/{requestNo}/revisions/{revNo}
        </p>
        <p className="muted">查询参数：{search || "无"}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="outline"
            onClick={() => navigate(`/tasks/${taskId}/runs/${encodeURIComponent(requestNo)}`)}
          >
            查看任务
          </Button>
          <Button type="button" variant="outline" onClick={() => navigate("/tasks")}>
            返回任务列表
          </Button>
        </div>
      </Card>
    </Content>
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