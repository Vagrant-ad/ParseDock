import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { ApiError, api, describeError, isAbortError } from "../api/client";
import { Content, InlineError, PageIntro } from "../components/Common";
import { Icon } from "../components/Icon";
import { useToast } from "../components/Toast";
import { useRouter, useSearchParams } from "../router";
import type { FileInfo, RouteCode } from "../types/api";
import {
  ROUTE_LABELS,
  createIdempotencyKey,
  fileExtension,
  formatBytes,
  formatCategory,
} from "../utils/format";

const ACCEPT_EXTENSIONS =
  ".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.html,.htm,.txt,.md,.png,.jpg,.jpeg,.tif,.tiff,.bmp,.webp";

const ROUTE_ORDER: RouteCode[] = ["AUTO", "TEXT", "OCR", "MIXED", "NATIVE"];

function isPdfFile(file: FileInfo): boolean {
  return file.format_code.toUpperCase().includes("PDF") || fileExtension(file.file_name).toUpperCase() === "PDF";
}

export function routesFor(file: FileInfo): RouteCode[] {
  if (isPdfFile(file)) {
    return ["AUTO", "TEXT", "OCR", "MIXED"];
  }
  const available = new Set<RouteCode>(["AUTO"]);
  if (file.route_code) available.add(file.route_code);
  return ROUTE_ORDER.filter((route) => available.has(route));
}

export function NewParsePage() {
  const { navigate } = useRouter();
  const searchParams = useSearchParams();
  const requestedFileId = searchParams.get("file");
  const reparseTaskId = searchParams.get("task");
  const isReparse = Boolean(reparseTaskId);
  const { toast } = useToast();

  const [existing, setExisting] = useState<FileInfo[] | null>(null);
  const [existingLoading, setExistingLoading] = useState(true);
  const [existingError, setExistingError] = useState<unknown>(null);
  const [existingTick, setExistingTick] = useState(0);

  const [selected, setSelected] = useState<FileInfo | null>(null);
  const [routeChoice, setRouteChoice] = useState<RouteCode>("AUTO");
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingName, setUploadingName] = useState("");
  const [refusal, setRefusal] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<unknown>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadControllerRef = useRef<AbortController | null>(null);
  const idemRef = useRef<{ fingerprint: string; key: string } | null>(null);
  const autoPickedRef = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setExistingLoading(true);
    setExistingError(null);
    api
      .listFiles({ archived: false, page: 1, size: 100 }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setExisting(result.items);
        setExistingLoading(false);
        const autoKey = `${requestedFileId || ""}:${reparseTaskId || ""}`;
        if (requestedFileId && autoPickedRef.current !== autoKey) {
          autoPickedRef.current = autoKey;
          const found = result.items.find((item) => item.file_id === requestedFileId && !item.archived);
          if (found) {
            setSelected(found);
            setRouteChoice("AUTO");
            setRefusal(null);
          } else {
            setSelected(null);
            setRefusal(
              isReparse
                ? "原任务对应的原件不存在或已归档，无法重新解析。"
                : "指定的文档不存在或已归档，请重新选择文件。",
            );
          }
        } else if (isReparse && !requestedFileId && autoPickedRef.current !== autoKey) {
          autoPickedRef.current = autoKey;
          setSelected(null);
          setRefusal("缺少原任务对应的原件信息，无法重新解析。");
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        setExistingError(err);
        setExistingLoading(false);
      });
    return () => controller.abort();
  }, [existingTick, requestedFileId, reparseTaskId, isReparse]);

  useEffect(() => {
    return () => uploadControllerRef.current?.abort();
  }, []);

  const retryExisting = useCallback(() => setExistingTick((tick) => tick + 1), []);

  const resetSubmitState = () => {
    idemRef.current = null;
    setSubmitError(null);
    setSubmitting(false);
  };

  const pickLocalFile = async (file: File | undefined) => {
    if (!file) return;
    if (uploading || submitting) return;
    uploadControllerRef.current?.abort();
    const controller = new AbortController();
    uploadControllerRef.current = controller;
    setRefusal(null);
    setSelected(null);
    setRouteChoice("AUTO");
    resetSubmitState();
    if (file.size <= 0) {
      setRefusal("文件为空，请选择有效的原件。");
      return;
    }
    setUploading(true);
    setUploadingName(file.name);
    try {
      const info = await api.uploadFile(file, controller.signal);
      if (controller.signal.aborted) return;
      setSelected(info);
      setRouteChoice("AUTO");
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) return;
      const code = err instanceof ApiError ? `（${err.code}）` : "";
      setRefusal(`${describeError(err)}${code}`);
    } finally {
      if (!controller.signal.aborted) setUploading(false);
    }
  };

  const chooseExisting = (file: FileInfo) => {
    if (uploading || submitting) return;
    uploadControllerRef.current?.abort();
    setUploading(false);
    setRefusal(null);
    setSelected(file);
    setRouteChoice("AUTO");
    resetSubmitState();
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const files = event.dataTransfer.files;
    if (files.length > 1) {
      setRefusal("一次只能选择一个文件，请重新选择。");
      return;
    }
    void pickLocalFile(files[0]);
  };

  const availableRoutes = useMemo(() => (selected ? routesFor(selected) : ROUTE_ORDER), [selected]);

  const handleSubmit = async () => {
    if (!selected || submitting || uploading) return;
    if (isReparse && !reparseTaskId) return;
    const fingerprint = isReparse
      ? `rerun:${reparseTaskId}:${selected.file_id}:${routeChoice}`
      : `create:${selected.file_id}:${routeChoice}`;
    if (!idemRef.current || idemRef.current.fingerprint !== fingerprint) {
      idemRef.current = { fingerprint, key: createIdempotencyKey() };
    }
    const idempotencyKey = idemRef.current.key;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const run =
        isReparse && reparseTaskId
          ? await api.rerunTask(
              reparseTaskId,
              { schema_ver: "1.0", config: { route: routeChoice } },
              idempotencyKey,
            )
          : await api.createTask(
              { file_id: selected.file_id, schema_ver: "1.0", config: { route: routeChoice } },
              idempotencyKey,
            );
      idemRef.current = null;
      toast(isReparse ? "已创建新的解析运行。" : "解析请求已提交。", "ok");
      navigate(`/tasks/${run.task_id}/runs/${encodeURIComponent(run.request_no)}`);
    } catch (err) {
      setSubmitError(err);
      if (err instanceof ApiError && err.status === 409) {
        idemRef.current = null;
      }
    } finally {
      setSubmitting(false);
    }
  };

  const renderPicker = () => {
    if (uploading) {
      return (
        <div className="drop">
          <span className="spinner" aria-hidden="true" />
          <h3>正在上传并预检</h3>
          <p className="muted">{uploadingName}</p>
        </div>
      );
    }
    if (selected) {
      const ext = fileExtension(selected.file_name);
      return (
        <div>
          <div className="entry flex between">
            <span className="file">
              <span className={`ext ${ext === "PDF" ? "pdf" : ext === "CSV" ? "csv" : ""}`}>{ext.slice(0, 4)}</span>
              <span>
                <b>{selected.file_name}</b>
                <br />
                <small>{formatBytes(selected.size_bytes)}</small>
              </span>
            </span>
            {!isReparse && (
              <button
                type="button"
                className="link"
                onClick={() => fileInputRef.current?.click()}
                disabled={submitting}
              >
                更换文件
              </button>
            )}
          </div>
          <div className="note info">
            格式　{selected.format_code}
            <br />
            推荐路线　{ROUTE_LABELS[selected.route_code] || selected.route_code}
            <br />
            定位方式　{formatCategory(selected.format_code)}
          </div>
          <p className="muted">
            {isReparse
              ? `沿用任务 #${reparseTaskId} 的原件，不修改文档库；本次提交会新建一次运行并保留历史版本。`
              : "原件已存入文档库，可在文档库查看、下载或归档。"}
          </p>
        </div>
      );
    }
    if (isReparse) {
      return (
        <p className="muted">
          {existingLoading ? "正在读取原任务原件…" : "未找到可重新解析的原件，请返回任务列表重试。"}
        </p>
      );
    }
    return (
      <div
        className={`drop ${dragOver ? "on" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
      >
        <Icon name="upload" size={35} />
        <h3>拖放文件到这里</h3>
        <p>
          <button type="button" className="line" onClick={() => fileInputRef.current?.click()}>
            选择本地文件
          </button>
        </p>
        <p className="muted">支持 PDF、Office、CSV、HTML、文本、Markdown 和图片，一次选择一个文件。</p>
      </div>
    );
  };

  return (
    <Content>
      <PageIntro
        title={isReparse ? "重新解析" : "新建解析"}
        subtitle={
          isReparse
            ? `沿用任务 #${reparseTaskId} 的原件，另建一次运行并保留历史版本。`
            : "选择一个文件，确认解析方式后提交。"
        }
      />
      <div className="grid">
        <div className="card">
          <h2>选择原件</h2>
          <p className="muted">
            {isReparse
              ? "重新解析沿用原任务的原件，不能更换文件。"
              : "支持 PDF、Office、CSV、HTML、文本、Markdown 和图片。"}
          </p>
          {!isReparse && (
            <input
              ref={fileInputRef}
              type="file"
              hidden
              accept={ACCEPT_EXTENSIONS}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                void pickLocalFile(file);
              }}
            />
          )}
          {refusal && (
            <div className="note fail" role="alert">
              <b>{isReparse ? "无法重新解析" : "已拒收"}</b>
              <p>{refusal}</p>
              <small>{isReparse ? "未创建解析请求，请返回任务列表。" : "未创建解析请求，请重新选择文件。"}</small>
            </div>
          )}
          {isReparse && existingError !== null && !existingLoading && (
            <div className="note fail">
              <p>{describeError(existingError)}</p>
              <button type="button" className="line" onClick={retryExisting}>
                重新加载
              </button>
            </div>
          )}
          {renderPicker()}

          {!isReparse && (
            <>
              <h3 style={{ marginTop: 22 }}>使用已有文档</h3>
              {existingLoading && <p className="muted">正在加载已有文档…</p>}
              {existingError !== null && !existingLoading && (
                <div className="note fail">
                  <p>{describeError(existingError)}</p>
                  <button type="button" className="line" onClick={retryExisting}>
                    重新加载
                  </button>
                </div>
              )}
              {!existingLoading && existingError === null && existing && existing.length === 0 && (
                <p className="muted">还没有已上传文档，可从上方选择本地文件。</p>
              )}
              {existing && existing.length > 0 && (
                <div className="existingList">
                  {existing.map((file) => (
                    <div className="entry flex between" key={file.file_id}>
                      <div>
                        <b>{file.file_name}</b>
                        <br />
                        <small>
                          {file.format_code} · {formatBytes(file.size_bytes)} · {formatCategory(file.format_code)}
                        </small>
                      </div>
                      <button
                        type="button"
                        className="link"
                        disabled={uploading || submitting || selected?.file_id === file.file_id}
                        onClick={() => chooseExisting(file)}
                      >
                        {selected?.file_id === file.file_id ? "已选择" : "选择"}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <div className="card">
          <h2>解析配置</h2>
          <label>
            解析策略
            <select
              value={routeChoice}
              disabled={!selected || uploading || submitting}
              onChange={(event) => {
                setRouteChoice(event.target.value as RouteCode);
                setSubmitError(null);
              }}
            >
              {availableRoutes.map((route) => (
                <option key={route} value={route}>
                  {route === "AUTO" ? "自动选择" : ROUTE_LABELS[route]}
                  {selected && route === selected.route_code ? "（推荐）" : ""}
                </option>
              ))}
            </select>
          </label>
          <div className="entry flex between">
            <div>
              <b>输出版本</b>
              <br />
              <small>IR 1.0 · 资产 · 质量报告</small>
            </div>
          </div>
          <div className="entry flex between">
            <div>
              <b>模型策略</b>
              <br />
              <small>按当前生效策略执行</small>
            </div>
          </div>
          <div className="note info">启用来源定位与完整性校验。遇到异常时最多自动重试一次。</div>
          {submitError !== null && <InlineError error={submitError} />}
          <button
            type="button"
            className="primary full"
            disabled={!selected || uploading || submitting || (isReparse && !reparseTaskId)}
            onClick={() => void handleSubmit()}
          >
            {submitting ? "提交中…" : isReparse ? "确认重新解析" : "提交解析"}
          </button>
          <button
            type="button"
            className="line full"
            style={{ marginTop: 10 }}
            disabled={submitting}
            onClick={() => navigate("/tasks")}
          >
            取消
          </button>
          <p className="muted" style={{ marginTop: 12 }}>
            {isReparse
              ? "确认后生成新的请求编号，可在任务详情查看进度与加工记录。"
              : "提交后生成请求编号，可在任务详情查看进度与加工记录。"}
          </p>
        </div>
      </div>
    </Content>
  );
}