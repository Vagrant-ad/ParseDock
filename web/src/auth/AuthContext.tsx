import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, isAbortError, resetCsrf } from "../api/client";
import { useRouter } from "../router";
import type { Credentials, User } from "../types/api";
import { useToast } from "../components/Toast";

interface AuthContextValue {
  user: User | null;
  ready: boolean;
  login: (credentials: Credentials) => Promise<User>;
  register: (credentials: Credentials) => Promise<User>;
  logout: () => Promise<void>;
  refreshMe: () => Promise<User | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const userRef = useRef<User | null>(null);
  const { navigate } = useRouter();
  const { toast } = useToast();

  const updateUser = useCallback((next: User | null) => {
    userRef.current = next;
    setUser(next);
  }, []);

  useEffect(() => {
    let alive = true;
    const bootstrap = async () => {
      try {
        await api.ensureCsrf();
      } catch {
        // 登录页会在提交时展示服务连接错误
      }
      try {
        const current = await api.me();
        if (alive) updateUser(current);
      } catch (error) {
        if (alive && !isAbortError(error)) updateUser(null);
      } finally {
        if (alive) setReady(true);
      }
    };
    void bootstrap();
    return () => {
      alive = false;
    };
  }, [updateUser]);

  useEffect(() => {
    const handleUnauthorized = () => {
      if (!userRef.current) return;
      updateUser(null);
      resetCsrf();
      toast("登录已失效，请重新登录。", "warn");
      const current = `${window.location.pathname}${window.location.search}`;
      const next = current.startsWith("/login") || current.startsWith("/register") ? undefined : current;
      const query = new URLSearchParams();
      if (next) query.set("next", next);
      query.set("expired", "1");
      navigate(`/login?${query.toString()}`, { replace: true });
    };
    const handleForbidden = () => {
      void api
        .me()
        .then((current) => {
          updateUser(current);
          toast("访问权限已变化，已清理受限数据。", "warn");
          navigate("/tasks", { replace: true });
        })
        .catch((error) => {
          if (isAbortError(error)) return;
          updateUser(null);
          resetCsrf();
          toast("登录已失效，请重新登录。", "warn");
          navigate("/login?expired=1", { replace: true });
        });
    };
    window.addEventListener("parsedock:unauthorized", handleUnauthorized);
    window.addEventListener("parsedock:forbidden", handleForbidden);
    return () => {
      window.removeEventListener("parsedock:unauthorized", handleUnauthorized);
      window.removeEventListener("parsedock:forbidden", handleForbidden);
    };
  }, [navigate, toast, updateUser]);

  const login = useCallback(
    async (credentials: Credentials) => {
      const current = await api.login(credentials);
      await api.refreshCsrf();
      updateUser(current);
      return current;
    },
    [updateUser],
  );

  const register = useCallback(
    async (credentials: Credentials) => {
      await api.register(credentials);
      return login(credentials);
    },
    [login],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // 会话已失效时同样清理本地状态
    }
    resetCsrf();
    updateUser(null);
    try {
      await api.ensureCsrf();
    } catch {
      // 登录页会再次获取
    }
    navigate("/login", { replace: true });
  }, [navigate, updateUser]);

  const refreshMe = useCallback(async () => {
    try {
      const current = await api.me();
      updateUser(current);
      return current;
    } catch (error) {
      if (!isAbortError(error)) updateUser(null);
      return null;
    }
  }, [updateUser]);

  const value = useMemo<AuthContextValue>(
    () => ({ user, ready, login, register, logout, refreshMe }),
    [user, ready, login, register, logout, refreshMe],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth 必须在 AuthProvider 内使用");
  return value;
}