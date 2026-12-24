import json
import re
from pathlib import Path

from jsonschema import Draft202012Validator

from .skills import Document

_PLACEHOLDER_RE = re.compile(r"^\[\[asset:\d+\]\]$")

_schema = json.loads(
    (Path(__file__).resolve().parents[2] / "contracts/ir.schema.json").read_text("utf-8")
)
_candidate = Draft202012Validator({**_schema, "$ref": "#/$defs/Candidate"})
_properties = _schema["$defs"]["Candidate"]["properties"]
# 组装阶段尚未生成质量报告，复用契约的块和资产约束
_document = Draft202012Validator({
    "$defs": _schema["$defs"], "type": "object",
    "properties": {key: _properties[key] for key in ("blocks", "assets")},
})


def validate_document(document: Document, root: Path, page_count: int):
    _document.validate(document.model_dump())
    assets = {item["block_no"]: item for item in document.assets}
    paths = {item["path"].casefold() for item in document.assets}
    if len(assets) != len(document.assets) or len(paths) != len(document.assets):
        raise ValueError("资产编号或路径重复")

    seen = set()
    headings = set()
    for order, block in enumerate(document.blocks, 1):
        number = block["block_no"]
        if block["read_order"] != order or number in seen:
            raise ValueError("阅读顺序或块编号异常")
        seen.add(number)
        if block["parent_no"] is not None and block["parent_no"] not in headings:
            raise ValueError("父标题引用异常")
        if block["type"] == "heading":
            if block["heading_level"] is None:
                raise ValueError("标题层级缺失")
            headings.add(number)
        for part, anchor in enumerate(block["anchors"], 1):
            if anchor["part_no"] != part:
                raise ValueError("锚点片段不连续")
            if anchor["kind"] == "PAGE":
                x1, y1, x2, y2 = anchor["bbox"]
                if anchor["page_no"] > page_count or x1 >= x2 or y1 >= y2:
                    raise ValueError("页码或定位框异常")

        if block["type"] in {"image", "table", "formula"}:
            asset = assets.pop(number, None)
            if not asset or asset["asset_type"] != block["type"].upper():
                raise ValueError("外置资产不匹配")
            if block["text"] != f"[[asset:{number}]]":
                raise ValueError("资产占位符异常")
            path = root / asset["path"]
            if not path.is_file() or path.resolve() != root.resolve() / asset["path"]:
                raise ValueError("资产缺失或路径越界")
        elif _PLACEHOLDER_RE.fullmatch(block["text"].strip()):
            raise ValueError("非资产块含占位符")
    if assets:
        raise ValueError("存在孤立资产")


def validate_candidate(candidate: dict):
    _candidate.validate(candidate)
    quality = candidate["quality"]
    if not all(quality["checks"].values()) or quality["warned"] > quality["checked"]:
        raise ValueError("质量报告与硬校验不一致")
    parts = {b["block_no"]: len(b["anchors"]) for b in candidate["blocks"]}
    for issue in quality["issues"]:
        block, part = issue["block_no"], issue["part_no"]
        if block is not None and block not in parts:
            raise ValueError("疑点引用不存在的块")
        if part is not None and part > parts.get(block, 0):
            raise ValueError("疑点引用不存在的锚点")
