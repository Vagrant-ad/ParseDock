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
  assert.deepEqual(resolution, { access: "full", filename: "星港记录.pdf" });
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
  assert.deepEqual(await resolveWorkbenchAccess(client, route, "USER", signal), { access: "full" });
  assert.equal(listCalls, 2);
});

test("管理员在无权读取正文时降级为仅定位，普通用户降级为拒绝且不读取文件列表", async () => {
  const notFound = {
    async getRun() {
      throw { status: 404 };
    },
    listFiles: () => assert.fail("不应读取文档列表"),
  };
  assert.deepEqual(await resolveWorkbenchAccess(notFound, route, "ADMIN", signal), { access: "location" });
  const denied = await resolveWorkbenchAccess(notFound, route, "USER", signal);
  assert.equal(denied.access, "denied");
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
