import { LoaderCircleIcon, MapPinIcon, RefreshCwIcon } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { anchorDetailLabel, bboxRect } from "./model";
import type { Anchor, LocationResult } from "./types";

interface Props {
  data?: LocationResult;
  loading: boolean;
  error: string;
  requestNo: string;
  revNo: string;
  onRetry: () => void;
  onBack?: () => void;
}

function AnchorPosition({ anchor, index }: { anchor: Anchor; index: number }) {
  const rect = anchor.kind === "PAGE" ? bboxRect(anchor.bbox) : undefined;
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-[6px] border border-border bg-background px-3 py-2">
      <span className="flex min-w-0 items-center gap-2 text-[13px] text-foreground">
        <span className="shrink-0 tabular-nums text-muted-foreground">位置 {index + 1}</span>
        <span className="break-all font-medium">{anchorDetailLabel(anchor)}</span>
      </span>
      {anchor.kind === "PAGE" && rect && (
        <span
          className="shrink-0 font-mono text-[11px] text-muted-foreground"
          title="bbox 为页面归一化坐标 [x1, y1, x2, y2]，原点位于页面左上角"
        >
          归一化 [{anchor.bbox.map((value) => value.toFixed(2)).join(", ")}]
        </span>
      )}
    </li>
  );
}

export function LocationView({ data, loading, error, requestNo, revNo, onRetry, onBack }: Props) {
  return (
    <div className="min-h-0 overflow-auto bg-background px-6 py-5">
      <div className="mx-auto flex max-w-4xl flex-col gap-4">
        <Alert className="border-border bg-card">
          <MapPinIcon aria-hidden="true" />
          <AlertTitle>仅定位视图</AlertTitle>
          <AlertDescription>
            当前账户只能查看脱敏规则码与允许位置，不能读取正文、原文预览、资产或导出。可将规则码与位置提供给授权人员处理。
          </AlertDescription>
        </Alert>

        {loading && (
          <div role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircleIcon className="size-4 animate-spin" aria-hidden="true" />
            正在加载请求 {requestNo} · 版本 v{revNo} 的脱敏定位…
          </div>
        )}

        {!loading && error && (
          <Alert variant="destructive" className="border-destructive/30 bg-card">
            <AlertTitle>请求 {requestNo} · 版本 v{revNo} 的脱敏定位加载失败</AlertTitle>
            <AlertDescription>
              <span>{error}</span>
              <div className="mt-1 flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                  <RefreshCwIcon aria-hidden="true" />
                  重试
                </Button>
                {onBack && (
                  <Button type="button" variant="ghost" size="sm" onClick={onBack}>
                    返回任务列表
                  </Button>
                )}
              </div>
            </AlertDescription>
          </Alert>
        )}

        {!loading && !error && data && (
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
              <span>请求 {data.request_no}</span>
              <span aria-hidden="true">·</span>
              <span>版本 v{data.rev_no}</span>
              <span aria-hidden="true">·</span>
              <span>{data.locations.length} 条脱敏规则</span>
              <span aria-hidden="true">·</span>
              <span>{data.locations.reduce((total, item) => total + item.anchors.length, 0)} 处允许位置</span>
            </div>

            {!data.locations.length ? (
              <div className="flex flex-col items-center gap-3 rounded-[8px] border border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                <span>当前版本没有可展示的脱敏定位。</span>
                {onBack && (
                  <Button type="button" variant="outline" size="sm" onClick={onBack}>
                    返回任务列表
                  </Button>
                )}
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-2.5">
                  {data.locations.map((location, index) => (
                    <section
                      key={`${location.rule_code}-${index}`}
                      aria-label={`脱敏规则 ${location.rule_code}`}
                      className="rounded-[8px] border border-border bg-card px-4 py-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[12px] font-medium text-muted-foreground">脱敏规则码</span>
                        <Badge variant="outline" className="font-mono text-[12.5px]">
                          {location.rule_code}
                        </Badge>
                        <span className="ml-auto text-xs text-muted-foreground">
                          {location.anchors.length} 处允许位置
                        </span>
                      </div>
                      {location.anchors.length ? (
                        <ul className="mt-2.5 flex flex-col gap-1.5">
                          {location.anchors.map((anchor, anchorIndex) => (
                            <AnchorPosition key={anchorIndex} anchor={anchor} index={anchorIndex} />
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-2 text-[13px] text-muted-foreground">该规则未包含允许展示的位置。</p>
                      )}
                    </section>
                  ))}
                </div>
                <p className="text-[12px] leading-relaxed text-muted-foreground">
                  页面区域使用归一化坐标 [x1, y1, x2, y2]（取值 0–1，原点位于页面左上角），百分比仅作换算展示，不代表文档总页数或正文内容。
                </p>
              </>
            )}
          </>
        )}

        {!loading && !error && onBack && data && data.locations.length > 0 && (
          <div>
            <Button type="button" variant="outline" size="sm" onClick={onBack}>
              返回任务列表
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
