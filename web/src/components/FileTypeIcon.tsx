import { cn } from "@/lib/utils";
import { fileExtension } from "@/utils/format";

export type FileIconKind =
  | "pdf"
  | "word"
  | "ppt"
  | "excel"
  | "csv"
  | "markdown"
  | "html"
  | "image"
  | "text";

export interface FileIconMeta {
  kind: FileIconKind;
  badge: string;
  accent: string;
  paper: string;
  fold: string;
  stroke: string;
  detail: string;
}

const ICON_META: Record<FileIconKind, FileIconMeta> = {
  pdf: {
    kind: "pdf",
    badge: "PDF",
    accent: "#DC2626",
    paper: "#FFF7F7",
    fold: "#FECACA",
    stroke: "#F5B5B5",
    detail: "#F87171",
  },
  word: {
    kind: "word",
    badge: "DOC",
    accent: "#2563EB",
    paper: "#F5F9FF",
    fold: "#BFDBFE",
    stroke: "#B4CFFA",
    detail: "#60A5FA",
  },
  ppt: {
    kind: "ppt",
    badge: "PPT",
    accent: "#EA580C",
    paper: "#FFF8F3",
    fold: "#FED7AA",
    stroke: "#FDBA8C",
    detail: "#FB923C",
  },
  excel: {
    kind: "excel",
    badge: "XLS",
    accent: "#15803D",
    paper: "#F3FCF6",
    fold: "#BBF7D0",
    stroke: "#A7E6BD",
    detail: "#4ADE80",
  },
  csv: {
    kind: "csv",
    badge: "CSV",
    accent: "#0D9488",
    paper: "#F2FCFB",
    fold: "#99F6E4",
    stroke: "#8BE5D5",
    detail: "#2DD4BF",
  },
  markdown: {
    kind: "markdown",
    badge: "MD",
    accent: "#4338CA",
    paper: "#F5F6FF",
    fold: "#C7D2FE",
    stroke: "#B8C4F9",
    detail: "#818CF8",
  },
  html: {
    kind: "html",
    badge: "HTML",
    accent: "#D94626",
    paper: "#FFF7F5",
    fold: "#FDBA9A",
    stroke: "#F8B497",
    detail: "#F97316",
  },
  image: {
    kind: "image",
    badge: "IMG",
    accent: "#7C3AED",
    paper: "#F8F5FF",
    fold: "#DDD6FE",
    stroke: "#CBBDFC",
    detail: "#A78BFA",
  },
  text: {
    kind: "text",
    badge: "TXT",
    accent: "#475569",
    paper: "#F8FAFC",
    fold: "#CBD5E1",
    stroke: "#CBD5E1",
    detail: "#94A3B8",
  },
};

export function resolveFileIconKind(filename?: string, formatCode?: string): { kind: FileIconKind; ext: string } {
  const rawExt = filename ? fileExtension(filename).toUpperCase() : "";
  const rawCode = (formatCode ?? "").trim().toUpperCase().replace(/^\./, "");
  const token = rawExt && rawExt !== "FILE" ? rawExt : rawCode;

  if (token === "PDF" || rawCode.includes("PDF")) return { kind: "pdf", ext: "PDF" };
  if (token === "DOC" || token === "DOCX" || rawCode.includes("DOC")) return { kind: "word", ext: token || "DOCX" };
  if (token === "PPT" || token === "PPTX" || rawCode.includes("PPT")) return { kind: "ppt", ext: token || "PPTX" };
  if (token === "XLS" || token === "XLSX" || rawCode.includes("XLS")) return { kind: "excel", ext: token || "XLSX" };
  if (token === "CSV" || token === "TSV" || rawCode === "CSV" || rawCode === "TSV") {
    return { kind: "csv", ext: token || "CSV" };
  }
  if (token === "MD" || token === "MARKDOWN" || rawCode === "MD" || rawCode === "MARKDOWN") {
    return { kind: "markdown", ext: "MD" };
  }
  if (token === "HTML" || token === "HTM" || rawCode === "HTML") return { kind: "html", ext: "HTML" };
  if (
    ["PNG", "JPG", "JPEG", "WEBP", "GIF", "BMP", "TIF", "TIFF", "SVG", "IMAGE"].includes(token) ||
    rawCode === "IMAGE"
  ) {
    return { kind: "image", ext: token === "JPEG" ? "JPG" : token || "IMG" };
  }
  return { kind: "text", ext: (token || "TXT").slice(0, 4) };
}

const SIZE_CLASS: Record<"sm" | "md" | "lg", string> = {
  sm: "size-[22px]",
  md: "size-[32px]",
  lg: "size-[40px]",
};

interface FileTypeIconProps {
  filename?: string;
  formatCode?: string;
  size?: "sm" | "md" | "lg";
  className?: string;
}

/** 方案 A：现代折角文档徽章，按 9 类文档格式区分专属色相、内部图形特征与底部格式条 */
export function FileTypeIcon({ filename, formatCode, size = "md", className }: FileTypeIconProps) {
  const { kind, ext } = resolveFileIconKind(filename, formatCode);
  const meta = ICON_META[kind];
  const badgeText =
    kind === "image"
      ? ext.slice(0, 3)
      : kind === "word"
        ? ext === "DOC"
          ? "DOC"
          : "DOCX"
        : kind === "ppt"
          ? ext === "PPT"
            ? "PPT"
            : "PPTX"
          : kind === "excel"
            ? ext === "XLS"
              ? "XLS"
              : "XLSX"
            : meta.badge;
  const badgeFontSize = badgeText.length >= 4 ? 6.1 : 7.0;

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 select-none items-center justify-center drop-shadow-[0_1px_1.5px_rgba(15,23,42,0.07)]",
        SIZE_CLASS[size],
        className,
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" fill="none" className="size-full overflow-visible">
        {/* 折角文档纸底 */}
        <path
          d="M6.5 2.75H20.2L26.5 9.05V27.25C26.5 28.49 25.49 29.5 24.25 29.5H6.5C5.26 29.5 4.25 28.49 4.25 27.25V5C4.25 3.76 5.26 2.75 6.5 2.75Z"
          fill={meta.paper}
          stroke={meta.stroke}
          strokeWidth="1.25"
          strokeLinejoin="round"
        />
        {/* 右上角折页 */}
        <path
          d="M20.2 2.75V7.55C20.2 8.38 20.87 9.05 21.7 9.05H26.5L20.2 2.75Z"
          fill={meta.fold}
          stroke={meta.stroke}
          strokeWidth="1.15"
          strokeLinejoin="round"
        />

        {/* 纸面专属语义图形 */}
        {kind === "pdf" && (
          <g>
            <path
              d="M9.4 14.7C11.4 11.4 13.7 8.4 15.1 8.4C16.3 8.4 16.0 10.6 14.3 12.6C12.8 14.3 10.7 15.1 9.4 14.7Z"
              stroke={meta.accent}
              strokeWidth="1.45"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity="0.88"
            />
            <path
              d="M11.6 13.8C14.3 13.1 17.8 12.6 20.8 13.3C21.8 13.55 21.8 14.8 20.4 14.95C18.5 15.15 15.6 13.2 14.4 10.8"
              stroke={meta.accent}
              strokeWidth="1.35"
              strokeLinecap="round"
              opacity="0.85"
            />
          </g>
        )}

        {kind === "word" && (
          <g stroke={meta.accent} strokeLinecap="round" opacity="0.78">
            <line x1="8.2" y1="9.2" x2="17.2" y2="9.2" strokeWidth="1.6" />
            <line x1="8.2" y1="12.4" x2="22.4" y2="12.4" strokeWidth="1.5" stroke={meta.detail} />
            <line x1="8.2" y1="15.4" x2="19.6" y2="15.4" strokeWidth="1.5" stroke={meta.detail} />
          </g>
        )}

        {kind === "ppt" && (
          <g>
            {/* 演示饼图 + 要点线 */}
            <circle cx="12.2" cy="12.2" r="3.6" fill={meta.fold} stroke={meta.accent} strokeWidth="1.25" />
            <path d="M12.2 12.2V8.6A3.6 3.6 0 0 1 15.8 12.2H12.2Z" fill={meta.accent} />
            <line x1="17.8" y1="10.8" x2="22.5" y2="10.8" stroke={meta.detail} strokeWidth="1.5" strokeLinecap="round" />
            <line x1="17.8" y1="13.8" x2="21.4" y2="13.8" stroke={meta.detail} strokeWidth="1.5" strokeLinecap="round" />
          </g>
        )}

        {kind === "excel" && (
          <g stroke={meta.accent} strokeWidth="1.15" opacity="0.82">
            <rect x="8.2" y="8.6" width="14.2" height="7.4" rx="1.2" fill="#FFFFFF" />
            <line x1="8.2" y1="11.2" x2="22.4" y2="11.2" />
            <line x1="8.2" y1="13.6" x2="22.4" y2="13.6" strokeOpacity="0.55" />
            <line x1="13.0" y1="8.6" x2="13.0" y2="16.0" />
            <line x1="17.8" y1="8.6" x2="17.8" y2="16.0" strokeOpacity="0.55" />
          </g>
        )}

        {kind === "csv" && (
          <g>
            <rect x="8.2" y="8.8" width="14.2" height="2.4" rx="1" fill={meta.accent} opacity="0.78" />
            <circle cx="9.8" cy="13.8" r="1.15" fill={meta.accent} />
            <line x1="12.4" y1="13.8" x2="16.2" y2="13.8" stroke={meta.detail} strokeWidth="1.4" strokeLinecap="round" />
            <line x1="18.2" y1="13.8" x2="21.8" y2="13.8" stroke={meta.detail} strokeWidth="1.4" strokeLinecap="round" />
          </g>
        )}

        {kind === "markdown" && (
          <g stroke={meta.accent} strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
            {/* 标志性 M↓ */}
            <path d="M8.5 15.1V9.5L11.3 12.6L14.1 9.5V15.1" />
            <path d="M19.4 9.5V14.8" />
            <path d="M17.3 12.9L19.4 15.1L21.5 12.9" />
          </g>
        )}

        {kind === "html" && (
          <g stroke={meta.accent} strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
            {/* </> 代码符号 */}
            <path d="M11.4 9.7L8.4 12.4L11.4 15.1" />
            <path d="M19.2 9.7L22.2 12.4L19.2 15.1" />
            <path d="M16.4 9.1L14.2 15.7" stroke={meta.detail} />
          </g>
        )}

        {kind === "image" && (
          <g>
            {/* 风景画框 */}
            <rect x="8.2" y="8.3" width="14.4" height="8.2" rx="1.6" fill="#FFFFFF" stroke={meta.detail} strokeWidth="1.15" />
            <circle cx="11.6" cy="11.1" r="1.25" fill="#F59E0B" />
            <path d="M9.1 15.9L12.6 12.4L15.1 14.6L17.9 11.4L21.7 15.9H9.1Z" fill={meta.accent} opacity="0.82" />
          </g>
        )}

        {kind === "text" && (
          <g stroke={meta.detail} strokeWidth="1.5" strokeLinecap="round">
            <line x1="8.4" y1="9.4" x2="17.4" y2="9.4" stroke={meta.accent} />
            <line x1="8.4" y1="12.5" x2="22.2" y2="12.5" />
            <line x1="8.4" y1="15.5" x2="18.6" y2="15.5" />
          </g>
        )}

        {/* 底部高对比彩色格式徽标条 */}
        <rect x="2.6" y="18.2" width="25.8" height="9.4" rx="2.6" fill={meta.accent} />
        <text
          x="15.5"
          y="24.9"
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize={badgeFontSize}
          fontWeight="700"
          fontFamily='"Segoe UI", "Microsoft YaHei", sans-serif'
          letterSpacing={badgeText.length >= 4 ? "0.1" : "0.45"}
        >
          {badgeText}
        </text>
      </svg>
    </span>
  );
}
