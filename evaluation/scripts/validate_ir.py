"""ParseDock IR / Candidate 离线校验。

用法（仓库根目录执行）:
  python evaluation/scripts/validate_ir.py
      用 contracts/examples.json 的 ir 样例自测
  python evaluation/scripts/validate_ir.py path/to/ir.json [more.json ...]
      校验真实发布版本 IR（含 rev_no）或候选包（无 rev_no 按 Candidate）
退出码: 0 通过，1 失败。
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = ROOT / "contracts" / "ir.schema.json"
EXAMPLES_PATH = ROOT / "contracts" / "examples.json"
ASSET_TYPES = {"image": "IMAGE", "table": "TABLE", "formula": "FORMULA"}
PLACEHOLDER = re.compile(r"^\[\[asset:(\d+)\]\]$")


def load_schema() -> dict:
    return json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))


def validate(data: dict, schema: dict | None = None) -> dict:
    """返回 {"kind", "errors", "warnings"}；errors 为空即结构、锚点、回链全部通过。"""
    schema = schema or load_schema()
    errors: list[str] = []
    warnings: list[str] = []
    kind = "IR" if isinstance(data, dict) and "rev_no" in data else "Candidate"
    validator = Draft202012Validator({"$defs": schema["$defs"], "$ref": f"#/$defs/{kind}"})
    for err in validator.iter_errors(data):
        path = "/".join(str(p) for p in err.absolute_path) or "(root)"
        errors.append(f"schema {path}: {err.message}")
    if errors:
        # Schema 不通过时后续规则校验容易崩溃，直接返回
        return {"kind": kind, "errors": errors, "warnings": warnings}

    blocks = data["blocks"]
    by_no = {}
    for b in blocks:
        if b["block_no"] in by_no:
            errors.append(f"block_no 重复: {b['block_no']}")
        by_no[b["block_no"]] = b

    orders = sorted(b["read_order"] for b in blocks)
    if orders != list(range(1, len(blocks) + 1)):
        errors.append("read_order 必须从 1 连续")

    for b in blocks:
        no = b["block_no"]
        if b["type"] == "heading":
            if b["heading_level"] is None or b["heading_level"] < 1:
                errors.append(f"块 {no} 是标题但缺少正层级 heading_level")
        elif b["heading_level"] is not None:
            errors.append(f"块 {no} 非标题但 heading_level 非空")
        parent_no = b["parent_no"]
        if parent_no is not None:
            parent = by_no.get(parent_no)
            if parent is None:
                errors.append(f"块 {no} 的父块 {parent_no} 不存在")
            else:
                if parent["type"] != "heading":
                    errors.append(f"块 {no} 的父块 {parent_no} 不是 heading")
                if parent["read_order"] >= b["read_order"]:
                    errors.append(f"块 {no} 的父标题 {parent_no} 未先于子块")

    # 锚点：part_no 连续、PAGE 框合法
    for b in blocks:
        anchors = b["anchors"]
        parts = [a["part_no"] for a in anchors]
        if parts != list(range(1, len(anchors) + 1)):
            errors.append(f"块 {b['block_no']} 的 part_no 必须从 1 连续")
        for a in anchors:
            if a["kind"] == "PAGE":
                x1, y1, x2, y2 = a["bbox"]
                if not (0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1):
                    errors.append(f"块 {b['block_no']} 的 PAGE bbox 非法: {a['bbox']}")

    # 资产与占位符一一对应
    asset_by_block = {}
    for a in data["assets"]:
        bn = a["block_no"]
        if bn in asset_by_block:
            errors.append(f"块 {bn} 存在多份资产")
            continue
        asset_by_block[bn] = a
        b = by_no.get(bn)
        if b is None:
            errors.append(f"孤儿资产: block_no={bn} 无对应内容块")
            continue
        expect = ASSET_TYPES.get(b["type"])
        if expect is None:
            errors.append(f"资产挂在非资产块 {bn}（type={b['type']}）")
        elif a["asset_type"] != expect:
            errors.append(f"块 {bn} 的资产类型 {a['asset_type']} 与块类型 {b['type']} 不一致")
        if b["text"] != f"[[asset:{bn}]]":
            errors.append(f"块 {bn} 的占位文本应为 [[asset:{bn}]]，实际为 {b['text']!r}")

    for b in blocks:
        no = b["block_no"]
        m = PLACEHOLDER.match(b["text"])
        if b["type"] in ASSET_TYPES:
            if no not in asset_by_block:
                errors.append(f"块 {no}（{b['type']}）缺少对应资产")
        elif m:
            errors.append(f"块 {no}（{b['type']}）不应是资产占位块（引用块 {m.group(1)}）")

    # 质量自评：检查项、计分、疑点引用
    q = data["quality"]
    for key in ("schema", "anchors", "links"):
        if not q["checks"][key]:
            errors.append(f"quality.checks.{key} 为 false（硬校验未通过）")
    if q["warned"] > q["checked"]:
        errors.append("quality.warned 大于 quality.checked")
    elif q["checked"] > 0:
        expected_score = (q["checked"] - q["warned"]) / q["checked"]
        if abs(q["quality_score"] - expected_score) > 1e-6:
            warnings.append(
                f"quality_score={q['quality_score']} 与 (checked-warned)/checked={expected_score:.4f} 不一致"
            )
    for issue in q["issues"]:
        bn = issue["block_no"]
        if bn is None:
            continue
        b = by_no.get(bn)
        if b is None:
            errors.append(f"疑点 {issue['issue_no']} 引用不存在的块 {bn}")
            continue
        pn = issue["part_no"]
        if pn is not None and not (1 <= pn <= len(b["anchors"])):
            errors.append(f"疑点 {issue['issue_no']} 的 part_no={pn} 超出块 {bn} 的锚点范围")
    return {"kind": kind, "errors": errors, "warnings": warnings}


def main(argv: list[str]) -> int:
    schema = load_schema()
    paths = argv[1:]
    if not paths:
        data = json.loads(EXAMPLES_PATH.read_text(encoding="utf-8"))["ir"]
        report = validate(data, schema)
        if report["errors"]:
            print("FAIL: contracts/examples.json ir")
            for item in report["errors"]:
                print("  -", item)
            return 1
        print(f"OK: contracts/examples.json ir（{report['kind']}，结构/锚点/回链校验通过）")
        for item in report["warnings"]:
            print("  WARN:", item)
        return 0

    failed = False
    for raw in paths:
        path = Path(raw)
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:  # noqa: BLE001
            print(f"ERROR {path}: {exc}")
            failed = True
            continue
        report = validate(data, schema)
        if report["errors"]:
            failed = True
            print(f"FAIL: {path}（{report['kind']}）")
            for item in report["errors"]:
                print("  -", item)
        else:
            print(f"OK: {path}（{report['kind']}）")
        for item in report["warnings"]:
            print("  WARN:", item)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))