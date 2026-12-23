import { useCallback, useEffect, useMemo, useState } from "react";
import { api, describeError, isAbortError } from "../api/client";
import {
  ConfirmDialog,
  Content,
  ErrorBlock,
  LoadingBlock,
  PageIntro,
  Pagination,
  Tag,
} from "../components/Common";
import { Dialog } from "../components/Dialog";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { useRouter } from "../router";
import type { FileInfo, Page } from "../types/api";
import {
  ROUTE_LABELS,
  fileExtension,
  formatBytes,
  formatCategory,
  saveBlob,
} from "../utils/format";

const PAGE_SIZE = 100;

function extClass(ext: string): string {
  if (ext === "PDF") return "ext pdf";
  if (ext === "CSV") return "ext csv";
  return "ext";
}

export function DocsPage() {
  const { navigate } = useRouter();
  const { toast } = useToast();
  const [archived, setArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [formatFilter, setFormatFilter] = useState("");
  const [data, setData] = useState<Page<FileInfo> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [detail, setDetail] = useState<FileInfo | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<FileInfo | null>(null);
  const [archivePending, setArchivePending] = useState(false);
  const [archiveError, setArchiveError] = useState<unknown>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api
      .listFiles({ archived, page, size: PAGE_SIZE }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setLoading(false);
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setError(err);
        setLoading(false);
      });
    return () => controller.abort();
  }, [archived, page, reloadTick]);

  const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

  const switchTab = (next: boolean) => {
    setArchived(next);
    setPage(1);
    setQuery("");
    setFormatFilter("");
    setData(null);
    setLoading(true);
    setError(null);
  };

  const formatOptions = useMemo(() => {
    const set = new Set<string>();
    data?.items.forEach((item) => set.add(item.format_code));
    return Array.from(set).sort();
  }, [data]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return (data?.items || []).filter((item) => {
      if (formatFilter && item.format_code !== formatFilter) return false;
      if (keyword && !item.file_name.toLowerCase().includes(keyword) && !item.file_id.includes(keyword)) return false;
      return true;
    });
  }, [data, query, formatFilter]);

  const hasFilters = Boolean(query.trim() || formatFilter);

  const handleDownload = async (file: FileInfo) => {
    setDownloadingId(file.file_id);
    try {
      const blob = await api.downloadOriginal(file.file_id);
      saveBlob(blob, file.file_name);
      toast("原件已开始下载。", "ok");
    } catch (err) {
      toast(describeError(err), "fail");
    } finally {
      setDownloadingId(null);
    }
  };

  const handleArchive = async () => {
    if (!archiveTarget) return;
    setArchivePending(true);
    setArchiveError(null);
    try {
      const targetState = !archived;
      await api.archiveFile(archiveTarget.file_id, targetState);
      toast(targetState ? "文档已归档。" : "文档已恢复。", "ok");
      setArchiveTarget(null);
      setDetail(null);
      reload();
    } catch (err) {
      setArchiveError(err);
    } finally {
      setArchivePending(false);
    }
  };

  const renderTable = () => {
    if (loading && !data) return <LoadingBlock text="正在加载文档库…" />;
    if (error) return <ErrorBlock error={error} onRetry={reload} />;
    if (!data) return null;

    if (data.items.length === 0) {
      return (
        <div className="empty muted">
          <p>{archived ? "归档区暂无文档。" : "文档库还没有文档。"}</p>
          {!archived && (
            <button type="button" className="primary" onClick={() => navigate("/new")}>
              <Icon name="plus" />
              新建解析
            </button>
          )}
        </div>
      );
    }

    if (filtered.length === 0) {
      return (
        <div className="empty muted">
          <p>没有符合筛选条件的文档。</p>
          <button
            type="button"
            className="line"
            onClick={() => {
              setQuery("");
              setFormatFilter("");
            }}
          >
            重置筛选
          </button>
        </div>
      );
    }

    return (
      <div className="wrap">
        <table>
          <thead>
            <tr>
              <th>文档名称</th>
              <th>格式</th>
              <th>大小</th>
              <th>定位方式</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((file) => {
              const ext = fileExtension(file.file_name);
              return (
                <tr key={file.file_id}>
                  <td>
                    <span className="file">
                      <span className={extClass(ext)}>{ext.slice(0, 4)}</span>
                      <b title={file.file_name}>{file.file_name}</b>
                    </span>
                  </td>
                  <td>{file.format_code}</td>
                  <td>{formatBytes(file.size_bytes)}</td>
                  <td>{formatCategory(file.format_code)}</td>
                  <td>
                    <div className="rowActions">
                      <button type="button" className="link" onClick={() => setDetail(file)}>
                        详情
                      </button>
                      <button
                        type="button"
                        className="link"
                        disabled={downloadingId === file.file_id}
                        onClick={() => void handleDownload(file)}
                      >
                        {downloadingId === file.file_id ? "下载中…" : "下载原件"}
                      </button>
                      {!archived && (
                        <button type="button" className="link" onClick={() => navigate(`/new?file=${file.file_id}`)}>
                          发起解析
                        </button>
                      )}
                      <button
                        type="button"
                        className="link"
                        onClick={() => {
                          setArchiveError(null);
                          setArchiveTarget(file);
                        }}
                      >
                        {archived ? "恢复" : "归档"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="listFoot">
          <small className="muted">
            当前显示 {filtered.length} 条{hasFilters ? `（已筛选，共 ${data.total} 条）` : `，共 ${data.total} 条`}
          </small>
        </div>
        <Pagination page={page} total={data.total} size={PAGE_SIZE} onChange={setPage} />
      </div>
    );
  };

  return (
    <Content>
      <PageIntro
        title="文档库"
        subtitle="管理已上传原件，查看预检信息，发起解析或归档。"
        actions={
          !archived ? (
            <button type="button" className="primary" onClick={() => navigate("/new")}>
              <Icon name="plus" />
              新建解析
            </button>
          ) : undefined
        }
      />
      <div className="card flat">
        <nav>
          <button type="button" className={!archived ? "on" : ""} onClick={() => switchTab(false)}>
            使用中
          </button>
          <button type="button" className={archived ? "on" : ""} onClick={() => switchTab(true)}>
            已归档
          </button>
        </nav>
        <div className="tools">
          <input
            aria-label="按文件名筛选"
            placeholder="按文件名筛选"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <select
            aria-label="按格式过滤"
            value={formatFilter}
            onChange={(event) => setFormatFilter(event.target.value)}
          >
            <option value="">全部格式</option>
            {formatOptions.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="line"
            disabled={!hasFilters}
            onClick={() => {
              setQuery("");
              setFormatFilter("");
            }}
          >
            重置
          </button>
          <small className="end muted">共 {data ? data.total : "—"} 条</small>
        </div>
        {renderTable()}
      </div>

      <Dialog
        open={detail !== null}
        title="文档详情"
        onClose={() => setDetail(null)}
        footer={
          detail ? (
            <div className="flex">
              <button type="button" className="line" onClick={() => void handleDownload(detail)}>
                <Icon name="download" />
                下载原件
              </button>
              {!archived && (
                <button
                  type="button"
                  className="primary end"
                  onClick={() => {
                    const targetId = detail.file_id;
                    setDetail(null);
                    navigate(`/new?file=${targetId}`);
                  }}
                >
                  发起解析
                </button>
              )}
            </div>
          ) : undefined
        }
      >
        {detail && (
          <>
            <div className="entry flex between">
              <div>
                <b>文件名</b>
                <br />
                <small>{detail.file_name}</small>
              </div>
            </div>
            <div className="entry flex between">
              <div>
                <b>格式</b>
                <br />
                <small>{detail.format_code}</small>
              </div>
            </div>
            <div className="entry flex between">
              <div>
                <b>大小</b>
                <br />
                <small>{formatBytes(detail.size_bytes)}</small>
              </div>
            </div>
            <div className="entry flex between">
              <div>
                <b>推荐解析路线</b>
                <br />
                <small>{ROUTE_LABELS[detail.route_code] || detail.route_code}</small>
              </div>
              <Tag tone="info">{detail.route_code}</Tag>
            </div>
            <div className="entry flex between">
              <div>
                <b>定位方式</b>
                <br />
                <small>{formatCategory(detail.format_code)}</small>
              </div>
            </div>
          </>
        )}
      </Dialog>

      <ConfirmDialog
        open={archiveTarget !== null}
        title={archived ? "恢复文档" : "归档文档"}
        message={
          archived ? (
            <>恢复《{archiveTarget?.file_name}》后，可重新发起解析或查看原件。</>
          ) : (
            <>归档《{archiveTarget?.file_name}》后，该文档将从使用中列表移出；存在运行中任务时需等待完成后再归档。</>
          )
        }
        confirmLabel={archived ? "确认恢复" : "确认归档"}
        pending={archivePending}
        error={archiveError}
        onCancel={() => {
          if (!archivePending) {
            setArchiveTarget(null);
            setArchiveError(null);
          }
        }}
        onConfirm={() => void handleArchive()}
      />
    </Content>
  );
}