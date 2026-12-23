import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

interface LocationState {
  path: string;
  search: string;
  hash: string;
}

interface RouterValue extends LocationState {
  navigate: (to: string, options?: { replace?: boolean }) => void;
}

const RouterContext = createContext<RouterValue | null>(null);

function hasUnsafeNavigationCharacters(value: string): boolean {
  return value.includes("\\") || /[\u0000-\u001f\u007f-\u009f]/.test(value);
}

export function safeNext(
  raw: string | null,
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost",
): string {
  const fallback = "/tasks";
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return fallback;
  if (hasUnsafeNavigationCharacters(raw)) return fallback;

  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  if (hasUnsafeNavigationCharacters(decoded) || decoded.startsWith("//")) return fallback;

  let base: URL;
  let url: URL;
  try {
    base = new URL(origin);
    url = new URL(raw, base);
  } catch {
    return fallback;
  }
  if (url.origin !== base.origin) return fallback;
  if (url.pathname.startsWith("/login") || url.pathname.startsWith("/register")) return fallback;
  return `${url.pathname}${url.search}${url.hash}`;
}

function readLocation(): LocationState {
  return { path: window.location.pathname, search: window.location.search, hash: window.location.hash };
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState<LocationState>(readLocation);

  useEffect(() => {
    const handlePop = () => setLocation(readLocation());
    window.addEventListener("popstate", handlePop);
    return () => window.removeEventListener("popstate", handlePop);
  }, []);

  const navigate = useCallback((to: string, options?: { replace?: boolean }) => {
    const url = new URL(to, window.location.origin);
    if (url.origin !== window.location.origin) return;
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (options?.replace) {
      window.history.replaceState(null, "", next);
    } else {
      window.history.pushState(null, "", next);
    }
    setLocation({ path: url.pathname, search: url.search, hash: url.hash });
    window.scrollTo({ top: 0 });
  }, []);

  const value = useMemo<RouterValue>(() => ({ ...location, navigate }), [location, navigate]);
  return <RouterContext.Provider value={value}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterValue {
  const value = useContext(RouterContext);
  if (!value) throw new Error("useRouter 必须在 RouterProvider 内使用");
  return value;
}

export function useSearchParams(): URLSearchParams {
  const { search } = useRouter();
  return useMemo(() => new URLSearchParams(search), [search]);
}

export function buildQuery(params: Record<string, string | number | boolean | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}