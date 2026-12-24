import type { Anchor, Block, IR } from "../types";

// 仅供开发入口与回归测试使用的合成数据，不得进入正式入口或作为真实联调验收证据
export const paragraphs = [
  "星港植物园 · 种子保存观察记录",
  "试验区采用分层采样，每周记录种子含水量和发芽率。样品出库后在室温下静置两小时，再进行称重。",
  "样本批次与储藏温度",
  "观察方法",
  "同一批次分为三组，分别置于低温柜、恒温箱和自然光照区。记录人员在每天上午九时检查封口与标签。",
  "异常记录",
  "第二组标签边缘有轻微磨损，批次末位需与纸质档案交叉复核。",
  "复核流程",
  "从每组随机抽取五份样品，使用独立编号记录称量结果，并保留原始记录。复核完成后归还至原储藏位置。",
  "附录 · 仪器校准",
];

export const PAGE_WIDTH = 1200;
export const PAGE_HEIGHT = 1700;
const CONTENT_LEFT = 96;
const CONTENT_RIGHT = 1104;

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** 页面布局按像素行定义并换算为 IR 归一化 bbox，dev/page.ts 使用同一组 bbox 绘制 */
function pageBox(y1: number, y2: number): [number, number, number, number] {
  return [
    round4(CONTENT_LEFT / PAGE_WIDTH),
    round4(y1 / PAGE_HEIGHT),
    round4(CONTENT_RIGHT / PAGE_WIDTH),
    round4(y2 / PAGE_HEIGHT),
  ];
}

function pageAnchor(partNo: number, pageNo: number, y1: number, y2: number): Anchor {
  return { part_no: partNo, kind: "PAGE", page_no: pageNo, bbox: pageBox(y1, y2) };
}

export const TABLE_CAPTION = paragraphs[2];
export const tableCsv =
  "批次编号,温度,区域\nSG-17,4 °C,低温柜\nSG-1B,20 °C,恒温箱\nSG-2A,22 °C,自然光照区\n";
export const tablePage1Lines = [
  ["批次编号", "温度", "区域"],
  ["SG-17", "4 °C", "低温柜"],
  ["SG-1B", "20 °C", "恒温箱"],
];
export const tablePage2Lines = [
  ["批次编号（续表）", "温度", "区域"],
  ["SG-2A", "22 °C", "自然光照区"],
];

export const FORMULA_TEXT = "R = U / I";
export const FORMULA_CAPTION = "校准公式 R = U / I（合成示例）";
export const formulaFileText = `${FORMULA_TEXT}\n`;

export const sheetCsv =
  "设备编号,出口压力(MPa),运行时长(h)\nP-01,0.42,703\nP-02,0.38,684\nP-03,0.41,698\n";
export const WIDE_COLUMN_COUNT = 24;
export const WIDE_ROW_COUNT = 80;

export function wideColumnName(index: number): string {
  let value = index + 1;
  let name = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    value = Math.floor((value - 1) / 26);
  }
  return name;
}

export function buildWideCsv(): string {
  const columns = Array.from({ length: WIDE_COLUMN_COUNT }, (_, index) => `测点_${String(index + 1).padStart(2, "0")}`);
  const rows = [columns.join(",")];
  for (let row = 1; row < WIDE_ROW_COUNT; row += 1) {
    rows.push(
      Array.from({ length: WIDE_COLUMN_COUNT }, (_, column) => {
        if (column === 0) return `R${String(row).padStart(3, "0")}`;
        return ((row * 7 + column * 13) % 97) / 100 + "";
      }).join(","),
    );
  }
  return `${rows.join("\n")}\n`;
}

const blocks: Block[] = [
  {
    block_no: 1,
    read_order: 1,
    type: "heading",
    parent_no: null,
    heading_level: 1,
    text: paragraphs[0],
    confidence: 1,
    anchors: [pageAnchor(1, 1, 56, 130)],
  },
  {
    block_no: 2,
    read_order: 2,
    type: "paragraph",
    parent_no: 1,
    heading_level: null,
    text: paragraphs[1],
    confidence: 0.98,
    anchors: [pageAnchor(1, 1, 168, 330)],
  },
  {
    block_no: 3,
    read_order: 3,
    type: "table",
    parent_no: 1,
    heading_level: null,
    text: "[[asset:3]]",
    confidence: 0.76,
    anchors: [pageAnchor(1, 1, 366, 656), pageAnchor(2, 2, 1072, 1318)],
  },
  {
    block_no: 4,
    read_order: 4,
    type: "heading",
    parent_no: 1,
    heading_level: 2,
    text: paragraphs[3],
    confidence: 1,
    anchors: [pageAnchor(1, 1, 700, 770)],
  },
  {
    block_no: 5,
    read_order: 5,
    type: "paragraph",
    parent_no: 4,
    heading_level: null,
    text: paragraphs[4],
    confidence: 0.97,
    anchors: [pageAnchor(1, 1, 806, 1010)],
  },
  {
    block_no: 6,
    read_order: 6,
    type: "heading",
    parent_no: 1,
    heading_level: 2,
    text: paragraphs[5],
    confidence: 1,
    anchors: [pageAnchor(1, 2, 56, 126)],
  },
  {
    block_no: 7,
    read_order: 7,
    type: "paragraph",
    parent_no: 6,
    heading_level: null,
    text: paragraphs[6],
    confidence: 0.72,
    anchors: [
      pageAnchor(1, 2, 160, 330),
      { part_no: 2, kind: "NODE", node_path: "/document/section[2]/p[1]" },
    ],
  },
  {
    block_no: 8,
    read_order: 8,
    type: "heading",
    parent_no: 1,
    heading_level: 2,
    text: paragraphs[7],
    confidence: 1,
    anchors: [pageAnchor(1, 2, 366, 436)],
  },
  {
    block_no: 9,
    read_order: 9,
    type: "paragraph",
    parent_no: 8,
    heading_level: null,
    text: paragraphs[8],
    confidence: 0.95,
    anchors: [pageAnchor(1, 2, 472, 656)],
  },
  {
    block_no: 10,
    read_order: 10,
    type: "heading",
    parent_no: 1,
    heading_level: 2,
    text: paragraphs[9],
    confidence: 1,
    anchors: [pageAnchor(1, 2, 690, 760)],
  },
  {
    block_no: 11,
    read_order: 11,
    type: "image",
    parent_no: 10,
    heading_level: null,
    text: "[[asset:11]]",
    confidence: 0.94,
    anchors: [pageAnchor(1, 2, 792, 1042)],
  },
  {
    block_no: 12,
    read_order: 12,
    type: "formula",
    parent_no: 10,
    heading_level: null,
    text: "[[asset:12]]",
    confidence: 0.69,
    anchors: [pageAnchor(1, 2, 1348, 1512)],
  },
];

export const fixture: IR = {
  schema_ver: "1.0",
  request_no: "SYN-101",
  rev_no: 1,
  blocks,
  assets: [
    {
      block_no: 3,
      asset_type: "TABLE",
      path: "assets/3.csv",
      mime_type: "text/csv",
      caption: TABLE_CAPTION,
      confidence: 0.76,
    },
    {
      block_no: 11,
      asset_type: "IMAGE",
      path: "assets/11.png",
      mime_type: "image/png",
      caption: "仪器校准曲线（合成图）",
      confidence: 0.94,
    },
    {
      block_no: 12,
      asset_type: "FORMULA",
      path: "assets/12.txt",
      mime_type: "text/plain",
      caption: FORMULA_CAPTION,
      confidence: 0.69,
    },
  ],
  quality: {
    quality_score: 0.82,
    unit: "page",
    checked: 2,
    warned: 1,
    rule_ver: "1",
    checks: { schema: true, anchors: true, links: true },
    issues: [
      {
        issue_no: 1,
        block_no: 3,
        part_no: 1,
        severity: "WARN",
        rule_code: "LOW_OCR",
        reason: "表格批次编号识别置信度为 76%，请核对 SG-17 与 SG-1B 的标签。",
      },
      {
        issue_no: 2,
        block_no: 7,
        part_no: 2,
        severity: "INFO",
        rule_code: "NODE_MAPPING",
        reason: "该段落同时保留原生节点锚点，可交叉核对 DOCX 节点来源。",
      },
      {
        issue_no: 3,
        block_no: 8,
        part_no: 1,
        severity: "INFO",
        rule_code: "HEADING_MERGE",
        reason: "标题层级由版式推断，请确认“复核流程”是否与上一节合并。",
      },
      {
        issue_no: 4,
        block_no: 12,
        part_no: 1,
        severity: "WARN",
        rule_code: "FORMULA_OCR",
        reason: "公式符号识别置信度为 69%，请核对 R = U / I。",
      },
      {
        issue_no: 5,
        block_no: null,
        part_no: null,
        severity: "INFO",
        rule_code: "PAGE_QUALITY",
        reason: "整页质量提示未关联具体内容块，无法定位。",
      },
    ],
  },
};

export const sheetFixture: IR = {
  schema_ver: "1.0",
  request_no: "SYN-201",
  rev_no: 1,
  blocks: [
    {
      block_no: 1,
      read_order: 1,
      type: "table",
      parent_no: null,
      heading_level: null,
      text: "[[asset:1]]",
      confidence: 1,
      anchors: [{ part_no: 1, kind: "GRID", sheet_name: "巡检数据", cell_range: "A1:C3" }],
    },
  ],
  assets: [
    {
      block_no: 1,
      asset_type: "TABLE",
      path: "assets/1.csv",
      mime_type: "text/csv",
      caption: "设备巡检数据（合成工作表）",
      confidence: 1,
    },
  ],
  quality: {
    quality_score: 1,
    unit: "block",
    checked: 1,
    warned: 0,
    rule_ver: "1",
    checks: { schema: true, anchors: true, links: true },
    issues: [],
  },
};

export const wideSheetFixture: IR = {
  schema_ver: "1.0",
  request_no: "SYN-202",
  rev_no: 1,
  blocks: [
    {
      block_no: 1,
      read_order: 1,
      type: "table",
      parent_no: null,
      heading_level: null,
      text: "[[asset:1]]",
      confidence: 1,
      anchors: [
        {
          part_no: 1,
          kind: "GRID",
          sheet_name: "宽表数据",
          cell_range: `A1:${wideColumnName(WIDE_COLUMN_COUNT - 1)}${WIDE_ROW_COUNT}`,
        },
      ],
    },
  ],
  assets: [
    {
      block_no: 1,
      asset_type: "TABLE",
      path: "assets/1.csv",
      mime_type: "text/csv",
      caption: `宽表格巡检数据（合成 ${WIDE_COLUMN_COUNT} 列 × ${WIDE_ROW_COUNT} 行）`,
      confidence: 1,
    },
  ],
  quality: {
    quality_score: 1,
    unit: "block",
    checked: 1,
    warned: 0,
    rule_ver: "1",
    checks: { schema: true, anchors: true, links: true },
    issues: [],
  },
};

/** 缺失来源锚点场景：保留资产与正文，用于验证允许预览下载但限制定位 */
export function missingAnchorFixture(): IR {
  return {
    ...fixture,
    blocks: fixture.blocks.map((block) =>
      block.block_no === 3 || block.block_no === 11 ? { ...block, anchors: [] } : block,
    ),
  };
}

/** 长文档场景：在基础结果后追加 48 个带真实 NODE 锚点的段落，用于验证长列表滚动、搜索与复制 */
export function longDocumentFixture(): IR {
  const extras: Block[] = Array.from({ length: 48 }, (_, index) => {
    const blockNo = 13 + index;
    return {
      block_no: blockNo,
      read_order: blockNo,
      type: "paragraph",
      parent_no: 10,
      heading_level: null,
      text: `附录补充记录 #${blockNo}：第 ${index + 1} 条校准复核说明，用于验证长文档列表滚动、搜索与复制；原文来源为原生节点 /document/appendix/p[${index + 1}]。`,
      confidence: 0.96,
      anchors: [{ part_no: 1, kind: "NODE", node_path: `/document/appendix/p[${index + 1}]` }],
    };
  });
  return { ...fixture, blocks: [...fixture.blocks, ...extras] };
}
