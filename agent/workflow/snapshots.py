import json
from hashlib import file_digest, sha256
from pathlib import Path

from app.models import Step
from .candidate import directory, summary


def snapshot_input(state, step: Step):
    # 复算用的定位键与批次明细只放私有快照，不展开解析器的原生对象
    if step.step_code == "ASSESS":
        return {
            **step.before_value, "block_units": state["document"].block_units,
            "batches": [
                {**batch.model_dump(mode="json"), "units": result.units, "parts": len(result.parts)}
                for batch, result in zip(state["batches"], state["results"], strict=True)
            ],
            "route": state["meta"].config.route, "max_attempts": state["meta"].max_attempts,
            "actions": sorted(state["detection"].actions),
        }
    if step.step_code == "DECIDE":
        return {**step.before_value, "repairs": [b.model_dump(mode="json") for b in state["repairs"]]}
    if step.step_code == "SELECT":
        return {"first": step.before_value, "second": summary(state["candidate"])}
    return step.before_value


class Snapshots:
    """每次运行独立登记快照，只打包实际记录过的文件"""

    def __init__(self, bundle: Path):
        self.bundle = bundle
        self.root = bundle.parent / "snapshots"
        self.root.mkdir()
        self.files: dict[str, tuple[Path, str]] = {}
        self.current = None
        self.rules = {}

    def save_json(self, path: Path, name: str, value):
        data = json.dumps(value, ensure_ascii=False, allow_nan=False).encode()
        with path.open("xb") as stream:
            stream.write(data)
        self.files[f"snapshots/{name}"] = (path, sha256(data).hexdigest())

    def register_candidate(self, attempt, candidate):
        root = directory(self.bundle, attempt)
        for name in ["candidate.json", *(asset["path"] for asset in candidate["assets"])]:
            source = root / name
            if source.resolve() != source.absolute():
                raise ValueError("快照文件路径越界")
            with source.open("rb") as stream:
                digest = file_digest(stream, "sha256").hexdigest()
            self.files[f"snapshots/documents/{attempt}/{name}"] = (source, digest)
        self.current = attempt
        self.rules[attempt] = candidate["quality"]["rule_ver"]
        # 有效候选已含完整块和资产描述，包内无需重复保存组装件
        self.files.pop(f"snapshots/documents/{attempt}/document.json")

    def record(self, state, step: Step, updates):
        meta = state["meta"]
        before = self.current
        step.can_restore = before is not None
        if "document" in updates:
            path = directory(self.bundle, step.attempt) / "document.json"
            self.save_json(path, f"documents/{step.attempt}/document.json", updates["document"].model_dump())
        if "candidate" in updates:
            if step.step_code == "FALLBACK":
                self.current = 1
            else:
                self.register_candidate(step.attempt, updates["candidate"])
        record = {
            "snapshot_ver": "1", "request_no": meta.request_no, "schema_ver": meta.schema_ver,
            "parser_ver": meta.parser_ver, "template_ver": meta.template_ver,
            "rule_ver": self.rules.get(self.current, "1"), "step": step.model_dump(mode="json"),
            "document_before": before, "document_after": self.current,
            "input": snapshot_input(state, step),
        }
        path = self.root / f"{step.step_no:06}.json"
        self.save_json(path, path.name, record)
