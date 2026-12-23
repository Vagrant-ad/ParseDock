import { describe, expect, it } from "vitest";
import { safeNext } from "./router";

const origin = "https://app.example";

describe("safeNext", () => {
  it("保留站内路径、查询参数和 hash", () => {
    expect(safeNext("/tasks", origin)).toBe("/tasks");
    expect(safeNext("/tasks/42?tab=blocks#block-3", origin)).toBe("/tasks/42?tab=blocks#block-3");
    expect(safeNext("/tasks?q=%E4%B8%AD%E6%96%87", origin)).toBe("/tasks?q=%E4%B8%AD%E6%96%87");
  });

  it("空值、登录页和注册页回退到任务页", () => {
    expect(safeNext(null, origin)).toBe("/tasks");
    expect(safeNext("", origin)).toBe("/tasks");
    expect(safeNext("/login", origin)).toBe("/tasks");
    expect(safeNext("/login?next=/tasks", origin)).toBe("/tasks");
    expect(safeNext("/register", origin)).toBe("/tasks");
  });

  it.each([
    ["协议相对地址", "//evil.example"],
    ["反斜杠路径", "/\\evil.example"],
    ["反斜杠查询串", "/tasks?next=\\evil.example"],
    ["编码反斜杠", "/%5Cevil.example"],
    ["编码双斜杠", "/%2F%2Fevil.example"],
    ["外部绝对地址", "https://evil.example/tasks"],
    ["异协议同主机地址", "http://app.example/tasks"],
    ["非根相对路径", "tasks"],
    ["javascript 协议", "javascript:alert(1)"],
  ])("拒绝%s", (_name, value) => {
    expect(safeNext(value, origin)).toBe("/tasks");
  });

  it.each([
    ["换行", "/tasks\n"],
    ["回车", "/tasks\r"],
    ["空字符", "/tasks\u0000"],
    ["DEL", "/tasks\u007f"],
    ["编码换行", "/tasks%0A"],
    ["编码空字符", "/tasks%00"],
    ["编码制表符", "/%09tasks"],
  ])("拒绝控制字符：%s", (_name, value) => {
    expect(safeNext(value, origin)).toBe("/tasks");
  });
});
