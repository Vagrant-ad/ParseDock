import { describe, expect, it } from "vitest";
import {
  errorCodeShortLabel,
  fileExtTone,
  formatDurationMs,
  formatMetricDelta,
  metricCodeLabel,
  metricDeltaDirection,
} from "./format";

describe("formatMetricDelta", () => {
  it("将 RATIO 的 delta 直接按百分点展示，不再乘以 100", () => {
    expect(formatMetricDelta(0.5, "RATIO")).toBe("+0.50 个百分点");
    expect(formatMetricDelta(1.25, "RATIO")).toBe("+1.25 个百分点");
    expect(formatMetricDelta(-0.5, "RATIO")).toBe("-0.50 个百分点");
  });

  it("处理零值和缺测值", () => {
    expect(formatMetricDelta(0, "RATIO")).toBe("0.00 个百分点");
    expect(formatMetricDelta(null, "RATIO")).toBe("—");
    expect(formatMetricDelta(Number.NaN, "RATIO")).toBe("—");
  });

  it("保持 SECOND 的秒数格式", () => {
    expect(formatMetricDelta(2.5, "SECOND")).toBe("+2.500 秒");
    expect(formatMetricDelta(-0.125, "SECOND")).toBe("-0.125 秒");
  });
});

describe("评测指标文案、方向与辅助格式化", () => {
  it("识别已知指标中文名，未知指标回退原始编码", () => {
    expect(metricCodeLabel("DIGITAL_CHAR_ACC")).toBe("数字字符准确率");
    expect(metricCodeLabel("SCAN_CER")).toBe("扫描字符错误率 (CER)");
    expect(metricCodeLabel("CUSTOM_METRIC")).toBe("CUSTOM_METRIC");
  });

  it("区分越高越好与越低越好指标的改善方向", () => {
    expect(metricDeltaDirection("DIGITAL_CHAR_ACC", 0.15, "RATIO")).toBe("better");
    expect(metricDeltaDirection("DIGITAL_CHAR_ACC", -0.2, "RATIO")).toBe("worse");
    expect(metricDeltaDirection("SCAN_CER", -0.45, "RATIO")).toBe("better");
    expect(metricDeltaDirection("SCAN_CER", 0.3, "RATIO")).toBe("worse");
    expect(metricDeltaDirection("TIME_100P", -12.4, "SECOND")).toBe("better");
    expect(metricDeltaDirection("TIME_100P", 0, "SECOND")).toBe("neutral");
  });

  it("格式化步骤耗时与文件扩展名语义色", () => {
    expect(formatDurationMs("2026-12-23T05:50:00Z", "2026-12-23T05:50:00.450Z")).toBe("450 ms");
    expect(formatDurationMs("2026-12-23T05:50:01Z", "2026-12-23T05:50:08Z")).toBe("7.0 秒");
    expect(formatDurationMs("2026-12-23T05:50:00Z", "2026-12-23T05:52:05Z")).toBe("2 分 5 秒");
    expect(formatDurationMs(null, "2026-12-23T05:50:01Z")).toBeNull();
    expect(fileExtTone("pdf")).toBe("pdf");
    expect(fileExtTone("XLSX")).toBe("sheet");
    expect(fileExtTone("docx")).toBe("default");
    expect(errorCodeShortLabel("PAGE_DAMAGED")).toBe("页面损坏");
  });
});
