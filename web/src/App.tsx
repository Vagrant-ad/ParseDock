import { useEffect, useMemo } from "react";
import { useAuth } from "./auth/AuthContext";
import { AppShell } from "./components/layout/AppShell";
import { useToast } from "./components/Toast";
import { ApiPage } from "./pages/ApiPage";
import { AuthPage } from "./pages/AuthPage";
import { DocsPage } from "./pages/DocsPage";
import { EvalPage } from "./pages/EvalPage";
import { NewParsePage } from "./pages/NewParsePage";
import { RuntimePage } from "./pages/RuntimePage";
import { TaskProgressPage } from "./pages/TaskProgressPage";
import { TasksPage } from "./pages/TasksPage";
import { TracePage } from "./pages/TracePage";
import { UsersPage } from "./pages/UsersPage";
import { NotFoundPage, WorkbenchMount, WorkbenchRedirectPage } from "./pages/WorkbenchMount";
import { useRouter } from "./router";

const ADMIN_PATHS = ["/ops", "/users", "/evals"];

function BootScreen({ text = "正在恢复会话…" }: { text?: string }) {
  return (
    <div className="boot" role="status">
      <span className="spinner" aria-hidden="true" />
      {text}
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

export function App() {
  const { user, ready } = useAuth();
  const { path, search, navigate } = useRouter();
  const { toast } = useToast();

  const isAuthPath = path === "/login" || path === "/register";
  const isAdminOnly = ADMIN_PATHS.includes(path);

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
    return <AuthPage mode={path === "/register" ? "register" : "login"} key={path} />;
  }

  if (!user) return <BootScreen text="正在前往登录…" />;

  if (isAdminOnly && user.role !== "ADMIN") return <BootScreen text="正在返回工作台…" />;

  if (path === "/") return <BootScreen text="正在进入工作台…" />;

  return <AppShell>{page}</AppShell>;
}