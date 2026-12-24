import { UploadIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { ApiError, api, describeError, isAbortError } from "../api/client";
import { Content, InlineError, Notice, PageIntro } from "../components/Common";
import { useToast } from "../components/Toast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRouter, useSearchParams } from "../router";
import type { FileInfo, RouteCode } from "../types/api";
import {
  ROUTE_LABELS,
  createIdempotencyKey,
  fileExtTone,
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
  const [existingQuery, setExistingQuery] = useState("");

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
      const tone = fileExtTone(ext);
      return (
        <div
          onDragOver={
            !isReparse
              ? (event) => {
                  event.preventDefault();
                  setDragOver(true);
                }
              : undefined
          }
          onDragLeave={!isReparse ? () => setDragOver(false) : undefined}
          onDrop={!isReparse ? handleDrop : undefined}
          className={dragOver ? "rounded-[10px] ring-2 ring-primary/40 ring-offset-2" : undefined}
        >
          <div className="entry flex flex-wrap items-center justify-between gap-2.5">
            <span className="file">
              <span className={`ext ${tone === "pdf" ? "pdf" : tone === "sheet" ? "sheet" : ""}`}>
                {ext.slice(0, 4)}
              </span>
              <span>
                <b title={selected.file_name}>{selected.file_name}</b>
                <small className="block">{formatBytes(selected.size_bytes)}</small>
              </span>
            </span>
            {!isReparse && (
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto px-1.5 py-0.5"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={submitting}
                >
                  更换文件
                </Button>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto px-1.5 py-0.5 text-muted-foreground"
                  onClick={() => {
                    setSelected(null);
                    setRouteChoice("AUTO");
                    resetSubmitState();
                  }}
                  disabled={submitting}
                >
                  清除
                </Button>
              </div>
            )}
          </div>
          <Notice tone="info" className="my-3">
            格式　{selected.format_code}
            <br />
            推荐路线　{ROUTE_LABELS[selected.route_code] || selected.route_code}
            <br />
            定位方式　{formatCategory(selected.format_code)}
          </Notice>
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
        <UploadIcon className="mx-auto mb-2.5 size-9 text-primary" aria-hidden="true" />
        <h3>拖放文件到这里</h3>
        <p>
          <Button type="button" variant="outline" onClick={() => fileInputRef.current?.click()}>
            选择本地文件
          </Button>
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
      <div className="grid grid-cols-[minmax(0,1.45fr)_minmax(260px,1fr)] items-start gap-5 max-[1140px]:grid-cols-1">
        <Card>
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
            <Notice tone="fail" role="alert" className="my-3">
              <b>{isReparse ? "无法重新解析" : "已拒收"}</b>
              <p>{refusal}</p>
              <small>{isReparse ? "未创建解析请求，请返回任务列表。" : "未创建解析请求，请重新选择文件。"}</small>
            </Notice>
          )}
          {isReparse && existingError !== null && !existingLoading && (
            <Notice tone="fail" className="my-3">
              <p>{describeError(existingError)}</p>
              <Button type="button" variant="outline" size="sm" className="mt-2 bg-background" onClick={retryExisting}>
                重新加载
              </Button>
            </Notice>
          )}
          {renderPicker()}

          {!isReparse && (
            <>
              <h3 style={{ marginTop: 22 }}>使用已有文档</h3>
              {existingLoading && <p className="muted">正在加载已有文档…</p>}
              {existingError !== null && !existingLoading && (
                <Notice tone="fail" className="my-3">
                  <p>{describeError(existingError)}</p>
                  <Button type="button" variant="outline" size="sm" className="mt-2 bg-background" onClick={retryExisting}>
                    重新加载
                  </Button>
                </Notice>
              )}
              {!existingLoading && existingError === null && existing && existing.length === 0 && (
                <p className="muted">还没有已上传文档，可从上方选择本地文件。</p>
              )}
              {existing && existing.length > 0 && (
                <>
                  {existing.length > 5 && (
                    <Input
                      aria-label="筛选已有文档"
                      placeholder="按文件名筛选已有文档…"
                      className="mt-2.5 h-8 text-[13px]"
                      value={existingQuery}
                      onChange={(event) => setExistingQuery(event.target.value)}
                    />
                  )}
                  <div className="existingList">
                    {existing
                      .filter((file) => {
                        const kw = existingQuery.trim().toLowerCase();
                        return !kw || file.file_name.toLowerCase().includes(kw);
                      })
                      .map((file) => (
                        <div className="entry flex flex-wrap items-center justify-between gap-2.5" key={file.file_id}>
                          <div className="min-w-0 flex-1">
                            <b className="block truncate" title={file.file_name}>{file.file_name}</b>
                            <small>
                              {file.format_code} · {formatBytes(file.size_bytes)} · {formatCategory(file.format_code)}
                            </small>
                          </div>
                          <Button
                            type="button"
                            variant="link"
                            size="sm"
                            className="h-auto shrink-0 px-1.5 py-0.5"
                            disabled={uploading || submitting || selected?.file_id === file.file_id}
                            onClick={() => chooseExisting(file)}
                          >
                            {selected?.file_id === file.file_id ? "已选择" : "选择"}
                          </Button>
                        </div>
                      ))}
                  </div>
                </>
              )}
            </>
          )}
        </Card>

        <Card>
          <h2>解析配置</h2>
          <Label className="my-4 flex flex-col items-stretch gap-1.5">
            解析策略
            <Select
              value={routeChoice}
              disabled={!selected || uploading || submitting}
              onValueChange={(value) => {
                setRouteChoice(value as RouteCode);
                setSubmitError(null);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="请选择解析策略" />
              </SelectTrigger>
              <SelectContent>
                {availableRoutes.map((route) => (
                  <SelectItem key={route} value={route}>
                    {route === "AUTO" ? "自动选择" : ROUTE_LABELS[route]}
                    {selected && route === selected.route_code ? "（推荐）" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Label>
          <div className="entry flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <b>输出版本</b>
              <br />
              <small>IR 1.0 · 资产 · 质量报告</small>
            </div>
          </div>
          <div className="entry flex flex-wrap items-center justify-between gap-2.5">
            <div>
              <b>模型策略</b>
              <br />
              <small>按当前生效策略执行</small>
            </div>
          </div>
          <Notice tone="info">启用来源定位与完整性校验。遇到异常时最多自动重试一次。</Notice>
          {submitError !== null && <InlineError error={submitError} />}
          <Button
            type="button"
            className="w-full"
            loading={submitting}
            disabled={!selected || uploading || submitting || (isReparse && !reparseTaskId)}
            onClick={() => void handleSubmit()}
          >
            {isReparse ? "确认重新解析" : "提交解析"}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="mt-2.5 w-full"
            disabled={submitting}
            onClick={() => navigate("/tasks")}
          >
            取消
          </Button>
          <p className="mt-3 muted">
            {isReparse
              ? "确认后生成新的请求编号，可在任务详情查看进度与加工记录。"
              : "提交后生成请求编号，可在任务详情查看进度与加工记录。"}
          </p>
        </Card>
      </div>
    </Content>
  );
}