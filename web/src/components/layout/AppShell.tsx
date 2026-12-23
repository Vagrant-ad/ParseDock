import { motion, useReducedMotion } from "motion/react";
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
import { Dialog } from "@/components/Dialog";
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

function crumbFor(path: string): string {
  const key = activeKeyFor(path);
  if (key === "new") return "新建解析";
  if (path.startsWith("/tasks/") && !path.includes("/revisions/")) return "任务详情";
  if (key === "docs") return "文档库";
  if (key === "tasks") return "解析任务";
  if (key === "work") return "原文对照";
  if (key === "api") return "接口集成";
  if (key === "trace") return "运行追溯";
  if (key === "evals") return "回归评测";
  if (key === "ops") return "运行配置";
  if (key === "users") return "用户管理";
  return "ParseDock";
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
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const reduceMotion = useReducedMotion();
  const activeKey = activeKeyFor(path);
  const isAdmin = user?.role === "ADMIN";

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
          "h-11 w-full justify-start gap-3 px-3.5 text-sidebar-foreground",
          active && "bg-accent font-semibold text-primary hover:bg-accent hover:text-primary",
          slim && "justify-center px-0",
        )}
        aria-label={item.label}
        aria-current={active ? "page" : undefined}
        onClick={() => navigate(item.path)}
      >
        <Icon className="size-[18px] shrink-0" aria-hidden="true" />
        {!slim && <span>{item.label}</span>}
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
        <Button type="button" className="mb-2.5 h-10 w-full justify-center" aria-label="新建解析" onClick={() => navigate("/new")}>
          <PlusIcon />
          {!slim && <span>新建解析</span>}
        </Button>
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
      <main>
        <header>
          <Button type="button" variant="ghost" size="icon" aria-label="切换侧栏" onClick={toggleSlim}>
            <MenuIcon />
          </Button>
          <span className="wide muted">解析工作台　/</span>
          <b className="crumb">{crumbFor(path)}</b>
          <div className="end" />
          <small className="wide">HTTP v1 · IR 1.0</small>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                ref={accountButtonRef}
                type="button"
                variant="ghost"
                className="h-auto flex-none gap-2 px-2 py-1.5"
                aria-label="账户菜单"
              >
                <AvatarMark />
                <span className="flex flex-col text-left leading-tight">
                  {user?.username}
                  <small className="block text-[11px] leading-tight">
                    {user ? ROLE_LABELS[user.role] : ""}
                  </small>
                </span>
                <ChevronDownIcon className="size-4" aria-hidden="true" />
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
              <DropdownMenuItem onSelect={() => setProfileOpen(true)}>账户信息</DropdownMenuItem>
              {isAdmin && <DropdownMenuItem onSelect={() => navigate("/users")}>用户管理</DropdownMenuItem>}
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => void logout()}>
                <LogOutIcon />
                退出登录
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        {children}
      </main>
      <Dialog
        open={profileOpen}
        title="账户信息"
        onClose={() => setProfileOpen(false)}
        returnFocusRef={accountButtonRef}
      >
        {user && (
          <>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>用户名</b>
                <br />
                <small>{user.username}</small>
              </div>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>角色</b>
                <br />
                <small>{ROLE_LABELS[user.role]}</small>
              </div>
            </div>
            <div className="entry flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <b>访问范围</b>
                <br />
                <small>
                  {user.role === "ADMIN"
                    ? "全部工作空间，以及回归评测、运行配置、用户管理"
                    : "文档库、解析任务、原文对照、接口集成、运行追溯"}
                </small>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <Button type="button" variant="outline" className="ml-auto" onClick={() => setProfileOpen(false)}>
                关闭
              </Button>
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
}
