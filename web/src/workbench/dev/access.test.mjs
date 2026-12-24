import { test } from "node:test";
import assert from "node:assert/strict";
import { readLocation, readRevision, resolveWorkbenchAccess } from "../access.ts";
import { fixture } from "./fixture.ts";

const route = { taskId: "5", requestNo: "SYN-101", revNo: "2" };
const signal = new AbortController().signal;
const run = {
  request_no: "SYN-101",
  task_id: "5",
  file_id: "17",
  rev_no: 2,
  status: "WARNED",
  progress: 100,
  error_code: null,
};
const page = (items) => ({ items, total: items.length });

test("完整权限读取固定版本并保留锚点和质量标记", async () => {
  const client = { getResult: async () => fixture };
  const result = await readRevision(client, { ...route, revNo: "1" }, "full", signal);
  assert.deepEqual(result, fixture);
  await assert.rejects(readRevision(client, { ...route, revNo: "0" }, "full", signal), /无效/);
});

test("受限权限不会请求正文或预览", async () => {
  for (const access of ["location", "denied", undefined]) {
    const client = new Proxy({}, { get: () => assert.fail("禁止访问") });
    await assert.rejects(readRevision(client, route, access, signal), /权限|定位/);
  }
});

test("固定请求和版本，拒绝错版及取消后迟到的响应", async () => {
  const controller = new AbortController();
  const client = { async getResult(...args) {
    assert.deepEqual(args, ["SYN-101", 2, controller.signal]);
    return { request_no: "SYN-101", rev_no: 1 };
  }};
  const load = () => readRevision(client, route, "full", controller.signal);
  await assert.rejects(load(), /版本/);
  const pending = load();
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});

test("所有者通过 getRun 确认 full，并从自己的文档列表获取文件名", async () => {
  const calls = [];
  const client = {
    async getRun(requestNo, sig) {
      calls.push(["getRun", requestNo, sig]);
      return run;
    },
    async listFiles(params, sig) {
      calls.push(["listFiles", params, sig]);
      return params.archived
        ? page([{ file_id: "17", file_name: "星港记录.pdf" }])
        : page([{ file_id: "18", file_name: "其他.pdf" }]);
    },
  };
  const resolution = await resolveWorkbenchAccess(client, route, "USER", signal);
  assert.deepEqual(resolution, { access: "full", fileId: "17", filename: "星港记录.pdf" });
  assert.deepEqual(calls[0], ["getRun", "SYN-101", signal]);
  assert.equal(calls.length, 3);
});

test("文件名读取失败不阻止所有者查看已确认版本", async () => {
  let listCalls = 0;
  const client = {
    async getRun() {
      return run;
    },
    async listFiles() {
      listCalls += 1;
      throw new Error("列表暂不可用");
    },
  };
  assert.deepEqual(await resolveWorkbenchAccess(client, route, "USER", signal), {
    access: "full",
    fileId: "17",
  });
  assert.equal(listCalls, 2);
});

test("管理员在无权读取正文时降级为仅定位，普通用户降级为拒绝且不读取文件列表", async () => {
  const notFound = {
    async getRun() {
      throw { status: 404 };
    },
    listFiles: () => assert.fail("不应读取文档列表"),
  };
  const locationRes = await resolveWorkbenchAccess(notFound, route, "ADMIN", signal);
  assert.deepEqual(locationRes, { access: "location" });
  assert.equal(locationRes.fileId, undefined);
  const denied = await resolveWorkbenchAccess(notFound, route, "USER", signal);
  assert.equal(denied.access, "denied");
  assert.equal(denied.fileId, undefined);
  assert.match(denied.message, /不存在|没有查看权限/);

  const forbidden = {
    async getRun() {
      throw { status: 403 };
    },
    listFiles: () => assert.fail("不应读取文档列表"),
  };
  assert.equal((await resolveWorkbenchAccess(forbidden, route, "ADMIN", signal)).access, "location");
  assert.equal((await resolveWorkbenchAccess(forbidden, route, "USER", signal)).access, "denied");
});

test("管理员本人仍为 full；任务号不匹配或无法确认权限时一律降级 denied", async () => {
  const owner = {
    async getRun() {
      return run;
    },
    async listFiles() {
      return page([{ file_id: "17", file_name: "记录.pdf" }]);
    },
  };
  assert.equal((await resolveWorkbenchAccess(owner, route, "ADMIN", signal)).access, "full");

  const mismatch = {
    async getRun() {
      return { ...run, task_id: "9" };
    },
    listFiles: () => assert.fail("任务号不匹配时不应读取文档列表"),
  };
  assert.equal((await resolveWorkbenchAccess(mismatch, route, "USER", signal)).access, "denied");

  const network = {
    async getRun() {
      throw { status: 0 };
    },
    listFiles: () => assert.fail("网络失败时不应读取文档列表"),
  };
  const resolution = await resolveWorkbenchAccess(network, route, "ADMIN", signal);
  assert.equal(resolution.access, "denied");
  assert.match(resolution.message, /无法确认访问权限/);

  const forbiddenClient = new Proxy({}, { get: () => assert.fail("非法路由不应访问接口") });
  for (const badRoute of [{ ...route, revNo: "0" }, { ...route, revNo: "abc" }]) {
    const result = await resolveWorkbenchAccess(forbiddenClient, badRoute, "ADMIN", signal);
    assert.equal(result.access, "denied");
  }
});

test("授权探测支持取消，迟到响应不会继续读取文件名", async () => {
  const controller = new AbortController();
  const client = {
    async getRun() {
      return run;
    },
    listFiles: () => assert.fail("取消后不应读取文档列表"),
  };
  const pending = resolveWorkbenchAccess(client, route, "USER", controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
});

test("仅定位权限只调用 getLocation，并校验固定版本", async () => {
  const controller = new AbortController();
  let received;
  const client = new Proxy(
    {
      async getLocation(...args) {
        received = args;
        return {
          request_no: "SYN-101",
          rev_no: 2,
          locations: [{ rule_code: "LOW_OCR", anchors: [] }],
        };
      },
    },
    { get: (target, key) => (key in target ? target[key] : assert.fail(`禁止调用 ${String(key)}`)) },
  );
  const data = await readLocation(client, route, "location", controller.signal);
  assert.deepEqual(received, ["SYN-101", 2, controller.signal]);
  assert.deepEqual(data.locations, [{ rule_code: "LOW_OCR", anchors: [] }]);

  const mismatch = { getLocation: async () => ({ request_no: "SYN-101", rev_no: 1, locations: [] }) };
  await assert.rejects(readLocation(mismatch, route, "location", signal), /不匹配/);

  for (const access of ["full", "denied", undefined]) {
    const forbidden = new Proxy({}, { get: () => assert.fail("非仅定位权限不应请求定位") });
    await assert.rejects(readLocation(forbidden, route, access, signal), /权限/);
  }
});

test("UI-V04: 管理员访问他人结果且 getRun 返回 access_level=location 时进入仅定位视图，不请求文件列表或正文", async () => {
  const client = {
    async getRun() {
      return { ...run, access_level: "location" };
    },
    listFiles: () => assert.fail("仅定位权限不应读取文档列表"),
    getResult: () => assert.fail("仅定位权限不应请求受限 revision 正文"),
    async getLocation(requestNo, revNo) {
      return { request_no: requestNo, rev_no: revNo, locations: [] };
    },
  };
  const resolution = await resolveWorkbenchAccess(client, route, "ADMIN", signal);
  assert.deepEqual(resolution, { access: "location" });
  assert.equal(resolution.fileId, undefined);
  assert.equal(resolution.filename, undefined);
  assert.equal(resolution.formatCode, undefined);

  await assert.rejects(readRevision(client, route, resolution.access, signal), /仅可查看脱敏定位/);
  const location = await readLocation(client, route, resolution.access, signal);
  assert.deepEqual(location, { request_no: "SYN-101", rev_no: 2, locations: [] });
});

test("显式 access_level 为 full、denied 或未知值时的边界行为", async () => {
  const fullClient = {
    async getRun() {
      return { ...run, access_level: "full" };
    },
    async listFiles(params) {
      return params.archived
        ? page([])
        : page([{ file_id: "17", file_name: "报告.pdf", format_code: "PDF" }]);
    },
  };
  assert.deepEqual(await resolveWorkbenchAccess(fullClient, route, "ADMIN", signal), {
    access: "full",
    fileId: "17",
    filename: "报告.pdf",
    formatCode: "PDF",
  });

  const deniedClient = {
    async getRun() {
      return { ...run, access_level: "denied" };
    },
    listFiles: () => assert.fail("denied 时不应读取文档列表"),
  };
  const denied = await resolveWorkbenchAccess(deniedClient, route, "ADMIN", signal);
  assert.equal(denied.access, "denied");
  assert.match(denied.message, /没有查看权限|不存在/);

  const unknownClient = {
    async getRun() {
      return { ...run, access_level: "unexpected" };
    },
    listFiles: () => assert.fail("未知 access_level 时不应读取文档列表"),
  };
  const unknown = await resolveWorkbenchAccess(unknownClient, route, "ADMIN", signal);
  assert.equal(unknown.access, "denied");
  assert.match(unknown.message, /无法确认访问权限/);

  const mismatchLocation = {
    async getRun() {
      return { ...run, task_id: "999", access_level: "location" };
    },
    listFiles: () => assert.fail("任务号不匹配时不应读取文档列表"),
  };
  assert.equal((await resolveWorkbenchAccess(mismatchLocation, route, "ADMIN", signal)).access, "denied");
});
