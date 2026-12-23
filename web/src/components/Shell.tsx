import { motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "../auth/AuthContext";
import { useRouter } from "../router";
import { ROLE_LABELS } from "../utils/format";
import { Dialog } from "./Dialog";
import { AvatarMark, BrandLogo, Icon, type IconName } from "./Icon";

interface NavItem {
  key: string;
  label: string;
  icon: IconName;
  path: string;
  adminOnly?: boolean;
}

const WORKSPACE_NAV: NavItem[] = [
  { key: "docs", label: "文档库", icon: "docs", path: "/docs" },
  { key: "tasks", label: "解析任务", icon: "tasks", path: "/tasks" },
  { key: "work", label: "原文对照", icon: "work", path: "/workbench" },
];

const INTEGRATION_NAV: NavItem[] = [
  { key: "api", label: "接口集成", icon: "api", path: "/api" },
  { key: "trace", label: "运行追溯", icon: "trace", path: "/trace" },
];

const SYSTEM_NAV: NavItem[] = [
  { key: "ops", label: "运行配置", icon: "ops", path: "/ops", adminOnly: true },
  { key: "users", label: "用户管理", icon: "users", path: "/users", adminOnly: true },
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

export function Shell({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const { path, navigate } = useRouter();
  const [slim, setSlim] = useState<boolean>(() => {
    const saved = window.localStorage.getItem("parsedock.slim");
    if (saved === "1") return true;
    if (saved === "0") return false;
    return window.innerWidth < 1200;
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const activeKey = activeKeyFor(path);
  const isAdmin = user?.role === "ADMIN";

  const toggleSlim = useCallback(() => {
    setSlim((value) => {
      const next = !value;
      window.localStorage.setItem("parsedock.slim", next ? "1" : "0");
      return next;
    });
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClick = (event: MouseEvent) => {
      if (!accountRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [path]);

  const renderNav = (item: NavItem) => (
    <button
      key={item.key}
      type="button"
      className={activeKey === item.key ? "on" : ""}
      title={item.label}
      aria-label={item.label}
      aria-current={activeKey === item.key ? "page" : undefined}
      onClick={() => navigate(item.path)}
    >
      <Icon name={item.icon} />
      <span>{item.label}</span>
    </button>
  );

  const go = (to: string) => {
    setMenuOpen(false);
    navigate(to);
  };

  return (
    <div id="app" className={slim ? "slim" : ""}>
      <motion.aside
        initial={false}
        animate={{ width: slim ? 74 : 218 }}
        transition={{ duration: reduceMotion ? 0 : 0.18, ease: "easeOut" }}
      >
        <div className="brandWrap" role="button" tabIndex={0} onClick={() => navigate("/tasks")} onKeyDown={(e) => e.key === "Enter" && navigate("/tasks")}>
          <BrandLogo />
        </div>
        <button type="button" className="primary" title="新建解析" aria-label="新建解析" onClick={() => navigate("/new")}>
          <Icon name="plus" />
          <span>新建解析</span>
        </button>
        <small>工作空间</small>
        {WORKSPACE_NAV.map(renderNav)}
        <small>集成与治理</small>
        {INTEGRATION_NAV.map(renderNav)}
        {isAdmin && (
          <>
            <button
              type="button"
              className={activeKey === "evals" ? "on" : ""}
              title="回归评测"
              aria-label="回归评测"
              aria-current={activeKey === "evals" ? "page" : undefined}
              onClick={() => navigate("/evals")}
            >
              <Icon name="evals" />
              <span>回归评测</span>
            </button>
            <small>系统管理</small>
            {SYSTEM_NAV.map(renderNav)}
          </>
        )}
        <div className="foot">
          <button type="button" title={slim ? "展开侧栏" : "收起侧栏"} aria-label="切换侧栏" onClick={toggleSlim}>
            <Icon name="back" />
            <span>收起侧栏</span>
          </button>
        </div>
      </motion.aside>
      <main>
        <header>
          <button type="button" aria-label="切换侧栏" title="切换侧栏" onClick={toggleSlim}>
            <Icon name="menu" />
          </button>
          <span className="wide muted">解析工作台　/</span>
          <b className="crumb">{crumbFor(path)}</b>
          <div className="end" />
          <small className="wide">HTTP v1 · IR 1.0</small>
          <div className="accountWrap" ref={accountRef}>
            <button
              type="button"
              className="account"
              aria-label="账户菜单"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <AvatarMark />
              <span>
                {user?.username}
                <small>{user ? ROLE_LABELS[user.role] : ""}</small>
              </span>
              <Icon name="down" />
            </button>
            {menuOpen && (
              <div className="menu" role="menu">
                <b>{user?.username}</b>
                <p className="muted">{user ? ROLE_LABELS[user.role] : ""}</p>
                <hr />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setProfileOpen(true);
                  }}
                >
                  账户信息
                </button>
                {isAdmin && (
                  <button type="button" role="menuitem" onClick={() => go("/users")}>
                    用户管理
                  </button>
                )}
                <button type="button" role="menuitem" onClick={() => void logout()}>
                  <Icon name="exit" />
                  退出登录
                </button>
              </div>
            )}
          </div>
        </header>
        {children}
      </main>
      <Dialog open={profileOpen} title="账户信息" onClose={() => setProfileOpen(false)}>
        {user && (
          <>
            <div className="entry flex between">
              <div>
                <b>用户名</b>
                <br />
                <small>{user.username}</small>
              </div>
            </div>
            <div className="entry flex between">
              <div>
                <b>角色</b>
                <br />
                <small>{ROLE_LABELS[user.role]}</small>
              </div>
            </div>
            <div className="entry flex between">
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
            <div className="flex" style={{ marginTop: 16 }}>
              <button type="button" className="line end" onClick={() => setProfileOpen(false)}>
                关闭
              </button>
            </div>
          </>
        )}
      </Dialog>
    </div>
  );
}