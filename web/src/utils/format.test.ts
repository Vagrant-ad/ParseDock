import { describe, expect, it } from "vitest";
import { formatMetricDelta } from "./format";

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
