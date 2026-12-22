"""Offline documentation checks. Run with Python and jsonschema installed."""
import json
from pathlib import Path

from jsonschema import Draft202012Validator

root = Path(__file__).resolve().parent


def read(name):
    return json.loads((root / name).read_text(encoding="utf-8"))


spec = read("openapi.json")
schema = read("ir.schema.json")
examples = read("examples.json")
Draft202012Validator.check_schema(schema)
Draft202012Validator(schema).validate(examples["ir"])
models = spec["components"]["schemas"]
for name, definition in schema["$defs"].items():
    assert json.loads(json.dumps(models[name]).replace("#/components/schemas/", "#/$defs/")) == definition

for key, name in {
    "create": "Create", "accepted": "Run", "summary": "Run", "restored": "Run",
    "manifest": "Manifest", "internal": "Internal", "ir": "IR", "error": "Error",
    "chart": "Handoff", "table": "Handoff", "restore": "Restore",
}.items():
    Draft202012Validator({"components": spec["components"], "$ref": "#/components/schemas/" + name}).validate(examples[key])
for anchor in examples["other_anchors"]:
    Draft202012Validator({"$defs": schema["$defs"], "$ref": "#/$defs/Anchor"}).validate(anchor)
ir = examples["ir"]
blocks = {b["block_no"]: b for b in ir["blocks"]}
assert len(blocks) == len(ir["blocks"])
assert [b["read_order"] for b in ir["blocks"]] == list(range(1, len(blocks) + 1))
for asset in ir["assets"]:
    block = blocks[asset["block_no"]]
    assert block["text"] == "[[asset:%s]]" % asset["block_no"]
    assert block["type"].upper() == asset["asset_type"]
    handoff = examples[{"IMAGE": "chart", "TABLE": "table"}[asset["asset_type"]]]
    assert handoff["anchors"] == block["anchors"]
    assert all(handoff[k] == v for k, v in asset.items())
for block in blocks.values():
    for anchor in block["anchors"]:
        if anchor["kind"] == "PAGE":
            x1, y1, x2, y2 = anchor["bbox"]
            assert x1 < x2 and y1 < y2
issue = ir["quality"]["issues"][0]
assert blocks[issue["block_no"]]["anchors"][issue["part_no"] - 1]["page_no"] == 2
print("OK: OpenAPI examples, IR, anchors, handoffs and warning location")
