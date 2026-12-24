import { Suspense, lazy, useEffect, useMemo } from "react";
import { useAuth } from "./auth/AuthContext";
import { AppShell } from "./components/layout/AppShell";
import { useToast } from "./components/Toast";
import { AuthPage } from "./pages/AuthPage";
import { DocsPage } from "./pages/DocsPage";
import { NewParsePage } from "./pages/NewParsePage";
import { TaskProgressPage } from "./pages/TaskProgressPage";
import { TasksPage } from "./pages/TasksPage";
import { useRouter } from "./router";

const WorkbenchMount = lazy(() =>
  import("./pages/WorkbenchMount").then((m) => ({ default: m.WorkbenchMount })),
);
const WorkbenchRedirectPage = lazy(() =>
  import("./pages/WorkbenchMount").then((m) => ({ default: m.WorkbenchRedirectPage })),
);
const NotFoundPage = lazy(() =>
  import("./pages/WorkbenchMount").then((m) => ({ default: m.NotFoundPage })),
);
const TracePage = lazy(() => import("./pages/TracePage").then((m) => ({ default: m.TracePage })));
const ApiPage = lazy(() => import("./pages/ApiPage").then((m) => ({ default: m.ApiPage })));
const RuntimePage = lazy(() => import("./pages/RuntimePage").then((m) => ({ default: m.RuntimePage })));
const EvalPage = lazy(() => import("./pages/EvalPage").then((m) => ({ default: m.EvalPage })));
const UsersPage = lazy(() => import("./pages/UsersPage").then((m) => ({ default: m.UsersPage })));

const ADMIN_PATHS = ["/ops", "/users", "/evals"];

function BootScreen({ text = "正在恢复会话…" }: { text?: string }) {
  return (
    <div className="boot" role="status">
      <span className="spinner" aria-hidden="true" />
      {text}
    </div>
  );
}

function PageFallback() {
  return (
    <div
      className="flex min-h-[calc(100dvh-68px)] items-center justify-center text-sm text-muted-foreground"
      role="status"
    >
      <span className="spinner" aria-hidden="true" />
      正在加载页面…
    </div>
  );
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function documentTitleFor(path: string): string {
  const resultMatch = path.match(/^\/tasks\/([1-9]\d*)\/runs\/([^/]+)\/revisions\/([1-9]\d*)$/);
  if (resultMatch) return `${safeDecode(resultMatch[2])} v${resultMatch[3]} · 原文对照 - ParseDock`;
  const progressMatch = path.match(/^\/tasks\/([1-9]\d*)\/runs\/([^/]+)$/);
  if (progressMatch) return `${safeDecode(progressMatch[2])} · 任务详情 - ParseDock`;
  const traceMatch = path.match(/^\/trace\/([^/]+)$/);
  if (traceMatch) return `${safeDecode(traceMatch[1])} · 运行追溯 - ParseDock`;
  const map: Record<string, string> = {
    "/login": "登录 - ParseDock",
    "/register": "注册账户 - ParseDock",
    "/docs": "文档库 - ParseDock",
    "/tasks": "解析任务 - ParseDock",
    "/new": "新建解析 - ParseDock",
    "/workbench": "原文对照 - ParseDock",
    "/trace": "运行追溯 - ParseDock",
    "/api": "接口集成 - ParseDock",
    "/ops": "运行配置 - ParseDock",
    "/evals": "回归评测 - ParseDock",
    "/users": "用户管理 - ParseDock",
  };
  return map[path] || "ParseDock";
}

export function App() {
  const { user, ready } = useAuth();
  const { path, search, navigate } = useRouter();
  const { toast } = useToast();

  const isAuthPath = path === "/login" || path === "/register";
  const isAdminOnly = ADMIN_PATHS.includes(path);

  useEffect(() => {
    document.title = documentTitleFor(path);
  }, [path]);

  useEffect(() => {
    if (!ready) return;
    if (path === "/") {
      navigate(user ? "/tasks" : "/login", { replace: true });
      return;
    }
    if (isAuthPath && user) {
      navigate("/tasks", { replace: true });
      return;
    }
    if (!user && !isAuthPath) {
      const next = `${path}${search}`;
      const query = new URLSearchParams();
      if (next && next !== "/") query.set("next", next);
      const suffix = query.toString();
      navigate(`/login${suffix ? `?${suffix}` : ""}`, { replace: true });
      return;
    }
    if (user && isAdminOnly && user.role !== "ADMIN") {
      toast("需要管理员权限。", "warn");
      navigate("/tasks", { replace: true });
    }
  }, [ready, user, path, search, isAuthPath, isAdminOnly, navigate, toast]);

  const page = useMemo(() => {
    const resultMatch = path.match(/^\/tasks\/([1-9]\d*)\/runs\/([^/]+)\/revisions\/([1-9]\d*)$/);
    if (resultMatch) {
      return (
        <WorkbenchMount
          taskId={resultMatch[1]}
          requestNo={safeDecode(resultMatch[2])}
          revNo={resultMatch[3]}
        />
      );
    }
    const progressMatch = path.match(/^\/tasks\/([1-9]\d*)\/runs\/([^/]+)$/);
    if (progressMatch) {
      return <TaskProgressPage taskId={progressMatch[1]} requestNo={safeDecode(progressMatch[2])} />;
    }
    const traceMatch = path.match(/^\/trace(?:\/([^/]+))?$/);
    if (traceMatch) {
      return <TracePage requestNo={traceMatch[1] ? safeDecode(traceMatch[1]) : undefined} />;
    }
    switch (path) {
      case "/docs":
        return <DocsPage />;
      case "/tasks":
        return <TasksPage />;
      case "/new":
        return <NewParsePage />;
      case "/workbench":
        return <WorkbenchRedirectPage />;
      case "/api":
        return <ApiPage />;
      case "/ops":
        return <RuntimePage />;
      case "/evals":
        return <EvalPage />;
      case "/users":
        return <UsersPage />;
      default:
        return <NotFoundPage />;
    }
  }, [path]);

  if (!ready) return <BootScreen />;

  if (isAuthPath) {
    if (user) return <BootScreen text="正在进入工作台…" />;
    return <AuthPage mode={path === "/register" ? "register" : "login"} />;
  }

  if (!user) return <BootScreen text="正在前往登录…" />;

  if (isAdminOnly && user.role !== "ADMIN") return <BootScreen text="正在返回工作台…" />;

  if (path === "/") return <BootScreen text="正在进入工作台…" />;

  return (
    <AppShell>
      <Suspense fallback={<PageFallback />}>{page}</Suspense>
    </AppShell>
  );
}