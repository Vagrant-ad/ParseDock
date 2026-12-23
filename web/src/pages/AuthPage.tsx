import { useState, type FormEvent } from "react";
import { useAuth } from "../auth/AuthContext";
import { InlineError } from "../components/Common";
import { BrandLogo } from "../components/Icon";
import { useRouter, useSearchParams } from "../router";

function safeNext(raw: string | null): string {
  if (!raw) return "/tasks";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/tasks";
  if (raw.startsWith("/login") || raw.startsWith("/register")) return "/tasks";
  return raw;
}

export function AuthPage({ mode }: { mode: "login" | "register" }) {
  const { login, register } = useAuth();
  const { navigate } = useRouter();
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));
  const expired = searchParams.get("expired") === "1";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const isRegister = mode === "register";

  const switchMode = (target: "login" | "register") => {
    const query = new URLSearchParams();
    if (next !== "/tasks") query.set("next", next);
    const suffix = query.toString();
    navigate(`/${target}${suffix ? `?${suffix}` : ""}`, { replace: true });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setLocalError(null);
    const trimmed = username.trim();
    if (!trimmed) {
      setLocalError("请输入用户名。");
      return;
    }
    if (trimmed.length > 64) {
      setLocalError("用户名不能超过 64 个字符。");
      return;
    }
    if (!password) {
      setLocalError("请输入密码。");
      return;
    }
    if (isRegister && password !== confirmPassword) {
      setLocalError("两次输入的密码不一致。");
      return;
    }
    setPending(true);
    try {
      if (isRegister) {
        await register({ username: trimmed, password });
      } else {
        await login({ username: trimmed, password });
      }
      navigate(next, { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="auth">
      <section className="art">
        <div>
          <BrandLogo />
          <h1>多源异构文档，解析为可追溯的结构化结果</h1>
          <p className="artLead">覆盖文档库、解析任务、运行追溯与回归评测，让每一次解析都有来源、有版本、有依据。</p>
          <div className="paper artPaper">
            <small>PARSE · INTERMEDIATE REPRESENTATION 1.0</small>
            <h2>统一中间表示</h2>
            <div className="artRow">
              <span className="artBadge">原文</span>
              <span>版式与阅读顺序</span>
            </div>
            <div className="artRow">
              <span className="artBadge">结构</span>
              <span>标题 · 段落 · 列表 · 表格 · 公式</span>
            </div>
            <div className="artRow">
              <span className="artBadge">锚点</span>
              <span>页码 / 区域 · 工作表 / 行列 · 原生节点</span>
            </div>
            <div className="artRow">
              <span className="artBadge">质量</span>
              <span>完整性校验 · 质量报告 · 版本快照</span>
            </div>
            <hr />
            <div className="artPills">
              <span>原文可回溯</span>
              <span>步骤可回放</span>
              <span>结果可复核</span>
            </div>
          </div>
        </div>
      </section>
      <section>
        <form onSubmit={handleSubmit} noValidate>
          <div className="authBrand">
            <BrandLogo />
          </div>
          <h1>{isRegister ? "创建账户" : "登录 ParseDock"}</h1>
          <p className="muted">
            {isRegister ? "注册后获得普通用户账户，可使用文档库、解析任务与接口集成。" : "使用账户登录解析工作台。"}
          </p>
          {expired && !isRegister && (
            <div className="note warn" role="status">
              会话已失效，请重新登录。
            </div>
          )}
          {localError && (
            <div className="note fail" role="alert">
              {localError}
            </div>
          )}
          {error !== null && <InlineError error={error} />}
          <label>
            用户名
            <input
              name="username"
              autoComplete="username"
              placeholder="请输入用户名"
              value={username}
              maxLength={64}
              onChange={(event) => setUsername(event.target.value)}
              disabled={pending}
            />
          </label>
          <label>
            密码
            <input
              name="password"
              type="password"
              autoComplete={isRegister ? "new-password" : "current-password"}
              placeholder="请输入密码"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={pending}
            />
          </label>
          {isRegister && (
            <label>
              确认密码
              <input
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                placeholder="请再次输入密码"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                disabled={pending}
              />
            </label>
          )}
          <button type="submit" className="primary full" disabled={pending}>
            {pending ? "请稍候…" : isRegister ? "注册并登录" : "登录"}
          </button>
          <p className="muted authSwitch">
            {isRegister ? "已有账户？" : "还没有账户？"}
            <button type="button" className="link" onClick={() => switchMode(isRegister ? "login" : "register")}>
              {isRegister ? "返回登录" : "注册账户"}
            </button>
          </p>
          </form>
      </section>
    </div>
  );
}