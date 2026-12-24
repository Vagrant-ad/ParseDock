import { motion, useReducedMotion } from "motion/react";
import {
  CheckIcon,
  CircleAlertIcon,
  EyeIcon,
  EyeOffIcon,
  LockKeyholeIcon,
  ShieldCheckIcon,
  TriangleAlertIcon,
  UserIcon,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../auth/AuthContext";
import { InlineError } from "../components/Common";
import { BrandLogo } from "@/components/Brand";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { safeNext, useRouter, useSearchParams } from "../router";

export { safeNext };

export function AuthPage({ mode }: { mode: "login" | "register" }) {
  const { login, register } = useAuth();
  const { navigate } = useRouter();
  const searchParams = useSearchParams();
  const reduceMotion = useReducedMotion();
  const next = safeNext(searchParams.get("next"));
  const expired = searchParams.get("expired") === "1";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const isRegister = mode === "register";
  const passwordLengthOk = password.length >= 6;
  const passwordMatchOk = confirmPassword.length > 0 && password === confirmPassword;

  useEffect(() => {
    setError(null);
    setLocalError(null);
    setConfirmPassword("");
  }, [mode]);

  const switchMode = (target: "login" | "register") => {
    if (target === mode) return;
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
    if (isRegister && password.length < 6) {
      setLocalError("密码长度至少为 6 个字符。");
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

      <section className="bg-background">
        <div className="w-full max-w-[430px]">
          <div className="rounded-[14px] border border-border bg-surface p-8 shadow-[0_10px_32px_rgba(23,38,61,0.06)]">
            <div
              className="mb-6 grid grid-cols-2 rounded-[9px] bg-secondary p-1"
              role="tablist"
              aria-label="登录或注册"
            >
              {(
                [
                  { key: "login", label: "账户登录" },
                  { key: "register", label: "注册账户" },
                ] as const
              ).map((item) => {
                const active = mode === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    disabled={pending}
                    onClick={() => switchMode(item.key)}
                    className={cn(
                      "relative h-9 cursor-pointer rounded-[7px] text-sm font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="auth-mode-pill"
                        aria-hidden="true"
                        className="absolute inset-0 rounded-[7px] bg-surface shadow-xs"
                        transition={
                          reduceMotion
                            ? { duration: 0 }
                            : { type: "spring", stiffness: 480, damping: 36 }
                        }
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="mb-5">
              <h1 className="text-[22px] font-semibold tracking-tight text-foreground">
                {isRegister ? "创建 ParseDock 账户" : "欢迎回到 ParseDock"}
              </h1>
              <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
                {isRegister
                  ? "注册后自动获得普通用户权限，可管理文档、发起解析并复核结果。"
                  : "输入账户凭据进入文档解析与复核工作台。"}
              </p>
            </div>

            {expired && !isRegister && (
              <Alert className="mb-4 border-warning/20 bg-warning-bg text-warning" role="status">
                <TriangleAlertIcon />
                <AlertDescription className="text-warning">会话已失效，请重新登录。</AlertDescription>
              </Alert>
            )}
            {localError && (
              <Alert variant="destructive" className="mb-4 border-destructive/20 bg-destructive-bg" role="alert">
                <CircleAlertIcon />
                <AlertDescription className="text-destructive">{localError}</AlertDescription>
              </Alert>
            )}
            {error !== null && <InlineError error={error} />}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <Label className="flex flex-col items-stretch gap-1.5">
                用户名
                <div className="relative">
                  <UserIcon
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    name="username"
                    autoComplete="username"
                    spellCheck={false}
                    placeholder="请输入用户名"
                    className="h-10 pl-9"
                    value={username}
                    maxLength={64}
                    onChange={(event) => {
                      setUsername(event.target.value);
                      setLocalError(null);
                    }}
                    disabled={pending}
                  />
                </div>
              </Label>

              <Label className="flex flex-col items-stretch gap-1.5">
                密码
                <div className="relative">
                  <LockKeyholeIcon
                    className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <Input
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={isRegister ? "new-password" : "current-password"}
                    placeholder={isRegister ? "请设置至少 6 位密码" : "请输入密码"}
                    className="h-10 pl-9 pr-10"
                    value={password}
                    onChange={(event) => {
                      setPassword(event.target.value);
                      setLocalError(null);
                    }}
                    disabled={pending}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    className="absolute right-1.5 top-1/2 size-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    aria-label={showPassword ? "隐藏密码" : "显示密码"}
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                  </Button>
                </div>
              </Label>

              {isRegister && (
                <>
                  <Label className="flex flex-col items-stretch gap-1.5">
                    确认密码
                    <div className="relative">
                      <LockKeyholeIcon
                        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <Input
                        name="confirmPassword"
                        type={showConfirm ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="请再次输入密码"
                        className="h-10 pl-9 pr-10"
                        value={confirmPassword}
                        onChange={(event) => {
                          setConfirmPassword(event.target.value);
                          setLocalError(null);
                        }}
                        disabled={pending}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="absolute right-1.5 top-1/2 size-7 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        aria-label={showConfirm ? "隐藏确认密码" : "显示确认密码"}
                        onClick={() => setShowConfirm((value) => !value)}
                      >
                        {showConfirm ? <EyeOffIcon /> : <EyeIcon />}
                      </Button>
                    </div>
                  </Label>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className={cn("inline-flex items-center gap-1", passwordLengthOk && "text-success")}>
                      <CheckIcon className="size-3.5" aria-hidden="true" />
                      密码不少于 6 个字符
                    </span>
                    <span className={cn("inline-flex items-center gap-1", passwordMatchOk && "text-success")}>
                      <CheckIcon className="size-3.5" aria-hidden="true" />
                      两次密码输入一致
                    </span>
                  </div>
                </>
              )}

              <Button type="submit" className="mt-2 h-10 w-full text-sm font-medium" loading={pending}>
                {isRegister ? "注册并进入工作台" : "登录工作台"}
              </Button>
            </form>

            <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-border pt-4 text-xs text-muted-foreground">
              <ShieldCheckIcon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              <span>会话受 HttpOnly Cookie 与 CSRF 令牌保护</span>
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>支持 PDF / Office / 表格 / 图片多源解析</span>
            <span aria-hidden="true">·</span>
            <span>桌面端专业工作台</span>
          </div>
        </div>
      </section>
    </div>
  );
}
