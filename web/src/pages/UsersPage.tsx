import { useCallback, useEffect, useState } from "react";
import { api, isAbortError } from "../api/client";
import {
  ConfirmDialog,
  Content,
  ErrorBlock,
  LoadingBlock,
  PageIntro,
  Pagination,
  Tag,
} from "../components/Common";
import { useToast } from "../components/Toast";
import { useAuth } from "../auth/AuthContext";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Account } from "../types/api";
import { ROLE_LABELS } from "../utils/format";

const PAGE_SIZE = 20;
const FILTER_PAGE_SIZE = 100;

function matchesUserFilter(account: Account, keyword: string, statusFilter: string): boolean {
  if (statusFilter === "enabled" && !account.enabled) return false;
  if (statusFilter === "disabled" && account.enabled) return false;
  if (!keyword) return true;
  return (
    account.username.toLowerCase().includes(keyword) ||
    ROLE_LABELS[account.role].toLowerCase().includes(keyword) ||
    account.role.toLowerCase().includes(keyword)
  );
}

export function UsersPage() {
  const { user: currentUser } = useAuth();
  const { toast } = useToast();
  const [view, setView] = useState<{ items: Account[]; total: number; filtered: boolean } | null>(null);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [query, setQuery] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");

  const [target, setTarget] = useState<Account | null>(null);
  const [pending, setPending] = useState(false);
  const [actionError, setActionError] = useState<unknown>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAppliedQuery(query.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const filtersActive = Boolean(appliedQuery || statusFilter);

  const load = useCallback(
    async (signal: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        if (!filtersActive) {
          const pageData = await api.listUsers({ page, size: PAGE_SIZE }, signal);
          if (signal.aborted) return;
          setView({ items: pageData.items, total: pageData.total, filtered: false });
        } else {
          const all: Account[] = [];
          let total = 0;
          let currentPage = 1;
          for (;;) {
            const pageData = await api.listUsers({ page: currentPage, size: FILTER_PAGE_SIZE }, signal);
            if (signal.aborted) return;
            total = pageData.total;
            all.push(...pageData.items);
            if (all.length >= total || pageData.items.length === 0) break;
            currentPage += 1;
          }
          const keyword = appliedQuery.toLowerCase();
          const items = all.filter((account) => matchesUserFilter(account, keyword, statusFilter));
          setView({ items, total, filtered: true });
        }
      } catch (err) {
        if (signal.aborted || isAbortError(err)) return;
        setError(err);
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    },
    [page, filtersActive, appliedQuery, statusFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load, reloadTick]);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  const hasFilters = Boolean(query.trim() || statusFilter);

  const resetFilters = () => {
    setQuery("");
    setAppliedQuery("");
    setStatusFilter("");
    setPage(1);
  };

  const handleToggle = async () => {
    if (!target) return;
    setPending(true);
    setActionError(null);
    try {
      const nextEnabled = !target.enabled;
      const updated = await api.setUserEnabled(target.user_id, nextEnabled);
      setView((prev) => {
        if (!prev) return prev;
        const mapped = prev.items.map((item) => (item.user_id === updated.user_id ? updated : item));
        const items = prev.filtered
          ? mapped.filter((account) => matchesUserFilter(account, appliedQuery.toLowerCase(), statusFilter))
          : mapped;
        return { ...prev, items };
      });
      toast(nextEnabled ? "账户已启用。" : "账户已停用。", "ok");
      setTarget(null);
    } catch (err) {
      setActionError(err);
    } finally {
      setPending(false);
    }
  };

  const renderTable = () => {
    if (loading && !view) return <LoadingBlock text="正在加载用户…" />;
    if (error) return <ErrorBlock error={error} onRetry={reload} />;
    if (!view) return null;

    if (view.items.length === 0) {
      if (hasFilters) {
        return (
          <div className="empty muted">
            <p>没有符合筛选条件的账户。</p>
            <Button type="button" variant="outline" onClick={resetFilters}>
              重置筛选
            </Button>
          </div>
        );
      }
      return <p className="empty muted">还没有可管理的账户。</p>;
    }

    return (
      <div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>账户</TableHead>
              <TableHead>角色</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.items.map((account) => {
              const isSelf = currentUser?.user_id === account.user_id;
              return (
                <TableRow key={account.user_id}>
                  <TableCell>
                    <span className="file">
                      <span className="userBadge" aria-hidden="true">
                        {account.username.slice(0, 1).toUpperCase()}
                      </span>
                      <b>{account.username}</b>
                    </span>
                  </TableCell>
                  <TableCell>
                    <Tag tone={account.role === "ADMIN" ? "info" : ""}>{ROLE_LABELS[account.role]}</Tag>
                  </TableCell>
                  <TableCell>
                    <Tag tone={account.enabled ? "ok" : "warn"}>{account.enabled ? "启用" : "停用"}</Tag>
                  </TableCell>
                  <TableCell>
                    {isSelf ? (
                      <small className="muted">当前账户</small>
                    ) : (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        className="h-auto px-1.5 py-0.5"
                        onClick={() => {
                          setActionError(null);
                          setTarget(account);
                        }}
                      >
                        {account.enabled ? "停用" : "启用"}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        <div className="listFoot">
          <small className="muted">
            {view.filtered
              ? `筛选结果 ${view.items.length} 条，共 ${view.total} 个账户`
              : `当前显示 ${view.items.length} 条，共 ${view.total} 个账户`}
          </small>
        </div>
        {!view.filtered && (
          <Pagination page={page} total={view.total} size={PAGE_SIZE} onChange={setPage} />
        )}
      </div>
    );
  };

  return (
    <Content>
      <PageIntro title="用户管理" subtitle="按账户、角色与启用状态管理账户；停用后会话立即失效。" />
      <Card className="gap-0 overflow-hidden p-0">
        <div className="tools">
          <Input
            aria-label="按账户或角色筛选"
            placeholder="按账户或角色筛选"
            className="w-64"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Select
            value={statusFilter || "ALL"}
            onValueChange={(value) => {
              setStatusFilter(value === "ALL" ? "" : value);
              setPage(1);
            }}
          >
            <SelectTrigger aria-label="按启用状态筛选" className="w-[140px]">
              <SelectValue placeholder="全部状态" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">全部状态</SelectItem>
              <SelectItem value="enabled">启用</SelectItem>
              <SelectItem value="disabled">停用</SelectItem>
            </SelectContent>
          </Select>
          <Button type="button" variant="outline" disabled={!hasFilters} onClick={resetFilters}>
            重置
          </Button>
          <small className="end muted">
            {loading && view ? "筛选中… · " : ""}共 {view ? view.total : "—"} 个账户
          </small>
        </div>
        {renderTable()}
      </Card>

      <ConfirmDialog
        open={target !== null}
        title={target?.enabled ? "确认停用账户" : "确认启用账户"}
        message={
          target?.enabled ? (
            <>
              停用账户 <b>{target.username}</b> 后，该账户将无法登录，已有会话立即失效；系统会保护最后一个启用中的管理员。
            </>
          ) : (
            <>
              启用账户 <b>{target?.username}</b> 后，该账户可以再次登录并访问其角色允许的范围。
            </>
          )
        }
        confirmLabel={target?.enabled ? "确认停用" : "确认启用"}
        pending={pending}
        error={actionError}
        tone={target?.enabled ? "danger" : "primary"}
        onCancel={() => {
          if (!pending) {
            setTarget(null);
            setActionError(null);
          }
        }}
        onConfirm={() => void handleToggle()}
      />
    </Content>
  );
}