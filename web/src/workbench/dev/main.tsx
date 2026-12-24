import { useState } from "react";
import { createRoot } from "react-dom/client";
import { TooltipProvider } from "@/components/ui/tooltip";
import "../../style.css";
import { Workbench } from "../Workbench";
import type { Anchor, Client, IR, LocationResult, Query } from "../types";
import {
  buildWideCsv,
  fixture,
  FORMULA_TEXT,
  formulaFileText,
  longDocumentFixture,
  missingAnchorFixture,
  paragraphs,
  sheetCsv,
  sheetFixture,
  tableCsv,
  wideSheetFixture,
} from "./fixture";
import { calibrationChartBlob, samplePage } from "./page";

// 开发入口只使用合成数据；每个场景的 mock 仅用于验证前端状态、交互与来源对应关系
const modes = [
  "正常",
  "无资产与疑点",
  "仅定位",
  "无权限",
  "网络异常",
  "版本不存在",
  "预览失败",
  "导出失败",
  "慢响应",
  "文本片段",
  "工作表样本",
  "缺失锚点",
  "版本列表失败",
  "长文档",
  "宽表格",
];

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function fixtureFor(mode: string): IR {
  if (mode === "工作表样本") return sheetFixture;
  if (mode === "宽表格") return wideSheetFixture;
  if (mode === "缺失锚点") return missingAnchorFixture();
  if (mode === "长文档") return longDocumentFixture();
  return fixture;
}

function locationFixture(requestNo: string, revNo: number): LocationResult {
  const pagePart1 = fixture.blocks.find((block) => block.block_no === 3)!.anchors[0];
  const nodeAnchor = fixture.blocks.find((block) => block.block_no === 7)!.anchors.find((item) => item.kind === "NODE")!;
  const formulaAnchor = fixture.blocks.find((block) => block.block_no === 12)!.anchors[0];
  const clone = (anchor: Anchor): Anchor => JSON.parse(JSON.stringify(anchor)) as Anchor;
  return {
    request_no: requestNo,
    rev_no: revNo,
    locations: [
      { rule_code: "LOW_OCR", anchors: [clone(pagePart1)] },
      { rule_code: "NODE_MAPPING", anchors: [clone(nodeAnchor)] },
      { rule_code: "FORMULA_OCR", anchors: [clone(formulaAnchor)] },
    ],
  };
}

function filenameFor(mode: string): string {
  if (mode === "工作表样本") return "巡检明细（合成工作表）.xlsx";
  if (mode === "宽表格") return "宽表格巡检数据（合成）.xlsx";
  if (mode === "长文档") return "星港植物园种子保存观察记录_2026年度附录与仪器校准复核汇总（长文件名合成测试）.pdf";
  return "星港植物园种子保存观察记录.pdf";
}

function mock(mode: string): Client {
  const restricted = mode === "仅定位" || mode === "无权限";
  const activeFixture = fixtureFor(mode);
  const forbidden = (method: string): never => {
    console.error(`[workbench/dev] 合成场景「${mode}」不应调用 ${method}`);
    throw new Error(`合成场景「${mode}」不应调用 ${method}`);
  };
  const delay = mode === "慢响应" ? 1800 : 120;
  const checkErrors = () => {
    if (mode === "网络异常") throw { status: 0 };
    if (mode === "版本不存在") throw { status: 404 };
  };
  return {
    async getResult(_, rev_no) {
      if (restricted) return forbidden("getResult");
      await wait(mode === "慢响应" ? 3000 : 150);
      if (mode === "网络异常") throw { status: 0 };
      if (mode === "版本不存在") throw { status: 404 };
      if (mode === "无资产与疑点") {
        return {
          ...fixture,
          rev_no,
          assets: [],
          quality: { ...fixture.quality, warned: 0, quality_score: 1, issues: [] },
        };
      }
      return { ...activeFixture, rev_no };
    },
    async getPreview(_, __, query: Query) {
      if (restricted) return forbidden("getPreview");
      await wait(delay);
      checkErrors();
      if (mode === "预览失败") throw { status: 503 };
      if ("node_path" in query) {
        const block = activeFixture.blocks.find((item) =>
          item.anchors.some((anchor) => anchor.kind === "NODE" && anchor.node_path === query.node_path),
        );
        return new Blob([block?.text || `原生节点预览：${query.node_path}`], { type: "text/plain;charset=utf-8" });
      }
      if ("cell_range" in query) {
        const csv = mode === "宽表格" ? buildWideCsv() : sheetCsv;
        return new Blob([csv], { type: "text/csv;charset=utf-8" });
      }
      if (mode === "文本片段") {
        const pageNo = "page_no" in query ? query.page_no : 1;
        return new Blob(
          [`第 ${pageNo} 页（合成文本降级预览）\n\n` + (pageNo === 1 ? paragraphs.slice(0, 5) : paragraphs.slice(5)).join("\n\n")],
          { type: "text/plain;charset=utf-8" },
        );
      }
      if ("page_no" in query) return samplePage(query.page_no);
      throw { status: 400 };
    },
    async downloadAsset(_, __, blockNo) {
      if (restricted) return forbidden("downloadAsset");
      await wait(delay);
      checkErrors();
      if (mode === "预览失败") throw { status: 503 };
      const asset = activeFixture.assets.find((item) => item.block_no === blockNo);
      if (!asset) throw { status: 404 };
      if (asset.path.endsWith(".png")) return calibrationChartBlob();
      if (asset.path === "assets/12.txt") {
        return new Blob([formulaFileText], { type: "text/plain;charset=utf-8" });
      }
      if (mode === "宽表格") return new Blob([buildWideCsv()], { type: "text/csv;charset=utf-8" });
      if (mode === "工作表样本") return new Blob([sheetCsv], { type: "text/csv;charset=utf-8" });
      return new Blob([tableCsv], { type: "text/csv;charset=utf-8" });
    },
    async exportResult(requestNo, revNo, part) {
      if (restricted) return forbidden("exportResult");
      await wait(mode === "慢响应" ? 2200 : 500);
      if (mode === "导出失败") throw { status: 503 };
      checkErrors();
      if (part === "zip" || part === "assets") {
        return new Blob([`合成导出占位：${part} · ${requestNo} · v${revNo}`], { type: "application/zip" });
      }
      if (part === "body") {
        return new Blob([`# 合成样本正文\n\n${paragraphs.join("\n\n")}\n`], { type: "text/markdown;charset=utf-8" });
      }
      return new Blob(
        [JSON.stringify({ synthetic: true, request_no: requestNo, rev_no: revNo, part, formula: FORMULA_TEXT }, null, 2)],
        { type: "application/json" },
      );
    },
    async getLocation(requestNo, revNo) {
      if (mode !== "仅定位") return forbidden("getLocation");
      await wait(180);
      const revision = revNo ?? 1;
      return locationFixture(requestNo, revision);
    },
    async listRevisions() {
      if (restricted) return forbidden("listRevisions");
      await wait(mode === "慢响应" ? 3600 : 80);
      if (mode === "版本不存在") throw { status: 404 };
      if (mode === "版本列表失败") throw { status: 503 };
      if (mode === "工作表样本" || mode === "宽表格") {
        return {
          items: [{ rev_no: 1, published_at: "2026-12-20T10:00:00Z", restored_from: null }],
          total: 1,
        };
      }
      return {
        items: [
          { rev_no: 2, published_at: "2026-12-20T10:00:00Z", restored_from: null },
          { rev_no: 1, published_at: "2026-12-18T10:00:00Z", restored_from: null },
        ],
        total: 2,
      };
    },
  };
}

const clients = modes.map(mock);

function clearQueryAndSetVersion(version: string, setVersion: (value: string) => void) {
  window.history.replaceState(null, "", window.location.pathname);
  setVersion(version);
}

function Development() {
  const [index, setIndex] = useState(0);
  const [version, setVersion] = useState("1");
  const mode = modes[index];
  const activeFixture = fixtureFor(mode);
  return (
    <>
      <div className="flex h-[68px] items-center gap-6 border-b border-slate-200 px-5 text-sm">
        <b>原文对照 · 合成数据</b>
        <label>
          场景　
          <select
            className="rounded border border-input bg-background px-2 py-1"
            value={index}
            onChange={(event) => {
              window.history.replaceState(null, "", window.location.pathname);
              setIndex(Number(event.target.value));
            }}
          >
            {modes.map((name, i) => (
              <option key={name} value={i}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          版本　
          <select
            className="rounded border border-input bg-background px-2 py-1"
            value={version}
            onChange={(event) => clearQueryAndSetVersion(event.target.value, setVersion)}
          >
            <option>1</option>
            <option>2</option>
          </select>
        </label>
      </div>
      <Workbench
        key={mode}
        taskId="5"
        requestNo={activeFixture.request_no}
        revNo={version}
        filename={mode === "仅定位" || mode === "无权限" ? undefined : filenameFor(mode)}
        client={clients[index]}
        access={mode === "仅定位" ? "location" : mode === "无权限" ? "denied" : "full"}
        onOpenRevision={(next) => clearQueryAndSetVersion(String(next), setVersion)}
        onBack={() => window.history.back()}
      />
    </>
  );
}

if (import.meta.env.DEV) {
  createRoot(document.getElementById("root")!).render(
    <TooltipProvider delayDuration={250}>
      <Development />
    </TooltipProvider>,
  );
}
