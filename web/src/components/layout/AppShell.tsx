import { LayoutGroup, motion, useReducedMotion } from "motion/react";
import {
  BarChart3Icon,
  ChevronDownIcon,
  Code2Icon,
  Columns2Icon,
  FileTextIcon,
  HistoryIcon,
  ListChecksIcon,
  LogOutIcon,
  MenuIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/auth/AuthContext";
import { AvatarMark, BrandLogo } from "@/components/Brand";
import { ConfirmDialog } from "@/components/Common";
import { AccountDialog } from "@/components/layout/AccountDialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useRouter } from "@/router";
import { ROLE_LABELS } from "@/utils/format";

interface NavItem {
  key: string;
  label: string;
  icon: LucideIcon;
  path: string;
}

const WORKSPACE_NAV: NavItem[] = [
  { key: "docs", label: "文档库", icon: FileTextIcon, path: "/docs" },
  { key: "tasks", label: "解析任务", icon: ListChecksIcon, path: "/tasks" },
  { key: "work", label: "原文对照", icon: Columns2Icon, path: "/workbench" },
];

const INTEGRATION_NAV: NavItem[] = [
  { key: "api", label: "接口集成", icon: Code2Icon, path: "/api" },
  { key: "trace", label: "运行追溯", icon: HistoryIcon, path: "/trace" },
];

const EVALS_NAV: NavItem[] = [{ key: "evals", label: "回归评测", icon: BarChart3Icon, path: "/evals" }];

const SYSTEM_NAV: NavItem[] = [
  { key: "ops", label: "运行配置", icon: SlidersHorizontalIcon, path: "/ops" },
  { key: "users", label: "用户管理", icon: UsersIcon, path: "/users" },
];

function activeKeyFor(path: string): string {
  if (path.startsWith("/tasks") && path.includes("/revisions/")) return "work";
  if (path.startsWith("/tasks")) return "tasks";
  if (path === "/workbench") return "work";
  if (path.startsWith("/trace")) return "trace";
  if (path.startsWith("/api")) return "api";
  if (path.startsWith("/evals")) return "evals";
  if (path.startsWith("/ops")) return "ops";
  if (path.startsWith("/users")) return "users";
  if (path.startsWith("/docs")) return "docs";
  if (path.startsWith("/new")) return "new";
  return "";
}

interface Crumb {
  parent?: { label: string; path: string };
  current: string;
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function crumbFor(path: string): Crumb {
  const resultMatch = path.match(/^\/tasks\/([1-9]\d*)\/runs\/([^/]+)\/revisions\/([1-9]\d*)$/);
  if (resultMatch) {
    return {
      parent: { label: "解析任务", path: "/tasks" },
      current: `原文对照 · ${safeDecodeSegment(resultMatch[2])} v${resultMatch[3]}`,
    };
  }
  const progressMatch = path.match(/^\/tasks\/([1-9]\d*)\/runs\/([^/]+)$/);
  if (progressMatch) {
    return {
      parent: { label: "解析任务", path: "/tasks" },
      current: `任务详情 · ${safeDecodeSegment(progressMatch[2])}`,
    };
  }
  const traceMatch = path.match(/^\/trace\/([^/]+)$/);
  if (traceMatch) {
    return {
      parent: { label: "运行追溯", path: "/trace" },
      current: safeDecodeSegment(traceMatch[1]),
    };
  }
  const key = activeKeyFor(path);
  if (key === "new") return { parent: { label: "解析任务", path: "/tasks" }, current: "新建解析" };
  if (key === "docs") return { current: "文档库" };
  if (key === "tasks") return { current: "解析任务" };
  if (key === "work") return { current: "原文对照" };
  if (key === "api") return { current: "接口集成" };
  if (key === "trace") return { current: "运行追溯" };
  if (key === "evals") return { current: "回归评测" };
  if (key === "ops") return { current: "运行配置" };
  if (key === "users") return { current: "用户管理" };
  return { current: "ParseDock" };
}

export function AppShell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const { path, navigate } = useRouter();
  const [slim, setSlim] = useState<boolean>(() => {
    const saved = window.localStorage.getItem("parsedock.slim");
    if (saved === "1") return true;
    if (saved === "0") return false;
    return window.innerWidth < 1200;
  });
  const [profileOpen, setProfileOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [logoutPending, setLogoutPending] = useState(false);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const reduceMotion = useReducedMotion();
  const activeKey = activeKeyFor(path);
  const crumb = crumbFor(path);
  const isAdmin = user?.role === "ADMIN";

  const handleConfirmLogout = async () => {
    setLogoutPending(true);
    try {
      await logout();
      setLogoutOpen(false);
    } finally {
      setLogoutPending(false);
    }
  };

  const toggleSlim = () => {
    setSlim((value) => {
      const next = !value;
      window.localStorage.setItem("parsedock.slim", next ? "1" : "0");
      return next;
    });
  };

  const renderNav = (item: NavItem) => {
    const active = activeKey === item.key;
    const Icon = item.icon;
    const button = (
      <Button
        key={item.key}
        type="button"
        variant="ghost"
        className={cn(
          "relative h-11 w-full justify-start gap-3 overflow-hidden px-3.5 text-foreground/80 hover:bg-table-header hover:text-foreground",
          active && "font-semibold text-primary hover:bg-transparent hover:text-primary",
          slim && "justify-center px-0",
        )}
        aria-label={item.label}
        aria-current={active ? "page" : undefined}
        onClick={() => navigate(item.path)}
      >
        {active && (
          <motion.span
            layoutId="sidebar-active-pill"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-md border border-primary/15 bg-accent"
            transition={
              reduceMotion
                ? { duration: 0 }
                : { type: "spring", stiffness: 460, damping: 36, mass: 0.85 }
            }
          />
        )}
        <Icon className="relative z-10 size-[18px] shrink-0" aria-hidden="true" />
        {!slim && <span className="relative z-10">{item.label}</span>}
      </Button>
    );

    if (!slim) return button;
    return (
      <Tooltip key={`${item.key}-tooltip`}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent side="right">{item.label}</TooltipContent>
      </Tooltip>
    );
  };

  return (
    <div id="app" className={slim ? "slim" : ""}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground"
      >
        跳至主内容
      </a>
      <motion.aside
        initial={false}
        animate={{ width: slim ? 74 : 218 }}
        transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
      >
        <Button
          type="button"
          variant="ghost"
          className={cn(
            "h-auto w-full justify-start px-2 pb-5 pt-0.5 hover:bg-table-header",
            slim && "justify-center px-0",
          )}
          aria-label="ParseDock 首页"
          onClick={() => navigate("/tasks")}
        >
          <BrandLogo />
        </Button>
        <Button
          type="button"
          className="mb-2.5 h-10 w-full justify-center bg-gradient-to-b from-[#2b66d8] to-[#1e50b8] shadow-[0_2px_8px_-2px_rgba(35,91,202,0.42)] transition-all hover:brightness-[1.04] hover:shadow-[0_5px_14px_-3px_rgba(35,91,202,0.5)]"
          aria-label="新建解析"
          onClick={() => navigate("/new")}
        >
          <PlusIcon />
          {!slim && <span>新建解析</span>}
        </Button>
        <LayoutGroup id="sidebar-nav">
          <small>工作空间</small>
          {WORKSPACE_NAV.map(renderNav)}
          <small>集成与治理</small>
          {INTEGRATION_NAV.map(renderNav)}
          {isAdmin && (
            <>
              {EVALS_NAV.map(renderNav)}
              <small>系统管理</small>
              {SYSTEM_NAV.map(renderNav)}
            </>
          )}
        </LayoutGroup>
        <div className="foot">
          {slim ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  className="w-full justify-center"
                  aria-label="展开侧栏"
                  onClick={toggleSlim}
                >
                  <PanelLeftOpenIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">展开侧栏</TooltipContent>
            </Tooltip>
          ) : (
            <Button type="button" variant="ghost" className="w-full justify-start" onClick={toggleSlim}>
              <PanelLeftCloseIcon />
              <span>收起侧栏</span>
            </Button>
          )}
        </div>
      </motion.aside>
      <main id="main-content">
        <header>
          <Button type="button" variant="ghost" size="icon" aria-label="切换侧栏" onClick={toggleSlim}>
            <MenuIcon />
          </Button>
          <nav aria-label="页面路径" className="flex min-w-0 items-center gap-1.5 text-sm">
            {crumb.parent ? (
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto shrink-0 px-0 py-0 text-sm font-normal text-muted-foreground hover:text-primary"
                onClick={() => navigate(crumb.parent!.path)}
              >
                {crumb.parent.label}
              </Button>
            ) : (
              <span className="shrink-0 text-muted-foreground">解析工作台</span>
            )}
            <span className="shrink-0 text-muted-foreground/70" aria-hidden="true">/</span>
            <b className="crumb">{crumb.current}</b>
          </nav>
          <div className="end" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={accountButtonRef}
                type="button"
                variant="ghost"
                className="h-auto flex-none gap-2.5 px-2 py-1.5"
                aria-label="账户菜单"
              >
                <AvatarMark userId={user?.user_id} username={user?.username} size="sm" />
                <span className="flex flex-col text-left leading-tight">
                  <span className="text-sm font-medium text-foreground">{user?.username}</span>
                  <small className="block text-[11px] leading-tight">
                    {user ? ROLE_LABELS[user.role] : ""}
                  </small>
                </span>
                <ChevronDownIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[230px] p-2">
              <DropdownMenuLabel className="px-2 py-1.5">
                <span className="block text-sm font-semibold">{user?.username}</span>
                <span className="block text-xs font-normal text-muted-foreground">
                  {user ? ROLE_LABELS[user.role] : ""}
                </span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setProfileOpen(true)}>账户设置</DropdownMenuItem>
              {isAdmin && <DropdownMenuItem onSelect={() => navigate("/users")}>用户管理</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => setLogoutOpen(true)}>
                <LogOutIcon />
                退出登录
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <motion.div
          key={path}
          initial={reduceMotion ? false : { opacity: 0, y: activeKey === "work" ? 0 : 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.14, ease: "easeOut" }}
        >
          {children}
        </motion.div>
      </main>
      <AccountDialog
        open={profileOpen}
        user={user}
        onClose={() => setProfileOpen(false)}
        onRequestLogout={() => setLogoutOpen(true)}
        returnFocusRef={accountButtonRef}
      />
      <ConfirmDialog
        open={logoutOpen}
        title="确认退出登录"
        message={
          <>
            退出账户 <b>{user?.username}</b> 后将结束当前会话，需重新登录才能继续访问文档库与解析任务。
          </>
        }
        confirmLabel="确认退出"
        tone="danger"
        pending={logoutPending}
        onCancel={() => {
          if (!logoutPending) setLogoutOpen(false);
        }}
        onConfirm={() => void handleConfirmLogout()}
      />
    </div>
  );
}
