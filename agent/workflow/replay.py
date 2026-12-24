import json
from contextlib import ExitStack
from hashlib import file_digest
from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from langsmith import tracing_context

from app.models import Diff
from .candidate import directory
from .decision import coalesce_repairs, repair_options
from .graph import workflow_nodes
from .model import Response, anonymous_options, apply_choices
from .skills import Batch, Detection, Document
from .validation import validate_candidate


class ReplayError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code


def invalid():
    return ReplayError(422, "INVALID_SNAPSHOT", "快照损坏或与历史记录不符")


def open_history(stack, manager, stream, number, version):
    # 先比对执行记录中独立保存的摘要，再打开 ZIP，不解压未核实的上传内容
    is_bundle = stream.read(2) == b"PK"
    stream.seek(0)
    if is_bundle:
        record = manager.history(digest=file_digest(stream, "sha256").hexdigest())
        if record is None:
            raise invalid()
    else:
        data = stream.read(16 * 1024 * 1024 + 1)
        if len(data) > 16 * 1024 * 1024:
            raise ReplayError(413, "SNAPSHOT_TOO_LARGE", "单步快照过大，请使用完整候选包")
        try:
            request_no = json.loads(data)["request_no"]
            if not isinstance(request_no, str):
                raise invalid()
        except (KeyError, TypeError, ValueError, RecursionError):
            raise invalid() from None
        record = manager.history(number=request_no)
        if record is None or record.worker.state != "READY":
            raise ReplayError(404, "RUN_NOT_FOUND", "未找到已完成的运行")
        path = manager.directory(request_no) / "bundle.zip"
        if not path.is_file():
            raise ReplayError(404, "BUNDLE_MISSING", "本地候选包缺失")
        stream = stack.enter_context(path.open("rb"))
        if file_digest(stream, "sha256").hexdigest() != record.bundle_digest:
            raise invalid()
    if not 1 <= number <= len(record.worker.steps):
        raise ReplayError(404, "STEP_NOT_FOUND", "步骤不存在")
    archive = stack.enter_context(ZipFile(stream))
    raw = archive.read(f"snapshots/{number:06}.json")
    if not is_bundle and raw != data:
        raise invalid()
    snapshot = json.loads(raw)
    step = record.worker.steps[number - 1]
    if snapshot["request_no"] != record.meta.request_no or snapshot["step"] != step.model_dump(mode="json"):
        raise invalid()
    if snapshot["snapshot_ver"] != "1" or snapshot["rule_ver"] != version or version != "1":
        raise ReplayError(409, "VERSION_CONFLICT", "快照版本或原规则版本不可用")
    return archive, record, step, snapshot


def candidate(archive, attempt):
    path = f"snapshots/documents/{attempt}/candidate.json"
    if path in archive.namelist():
        return json.loads(archive.read(path))
    return None


def copy_source(manager, record, target):
    source = manager.directory(record.meta.request_no) / "input"
    if not source.is_file() or source.resolve() != source.absolute():
        raise ReplayError(404, "SOURCE_MISSING", "原件不可用")
    copyfile(source, target)
    with target.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != record.digest:
            raise invalid()


def rebuild_batches(nodes, state, previous):
    # 原生片段不做对象反序列化，只按历史批次重建，失败范围沿用当时的缺失标记
    state.update(batches=[], repairs=[], results=[], replacements=[])
    for item in previous:
        if item.step_code not in ("PARSE", "RETRY"):
            continue
        initial = item.step_code == "PARSE"
        state["batches" if initial else "repairs"].append(Batch.model_validate(item.before_value))
        if item.outcome == "OK":
            updates, _ = nodes[item.step_code](state)
            state.update(updates)
        else:
            state["results" if initial else "replacements"].append(None)


def replay_model(archive, record, step, snapshot):
    # 仅根据历史质检和获准动作重建计划，既不读取当前权限也不调用模型
    steps = record.worker.steps
    assess = next(s for s in steps[:step.step_no - 1] if s.step_code == "ASSESS")
    inputs = json.loads(archive.read(f"snapshots/{assess.step_no:06}.json"))["input"]
    doc = candidate(archive, assess.attempt)
    document = Document(blocks=doc["blocks"], assets=doc["assets"], block_units=inputs["block_units"])
    batches = [(b["route"], b["units"] or b["pages"], b["parts"]) for b in inputs["batches"]]
    options = repair_options(record.meta, step.attempt, inputs["actions"], document, batches, doc["quality"]["issues"])
    repairs = [next(iter(group.choices.values())) for group in options]
    conflicts = {i: group for i, group in enumerate(options) if len(group.choices) > 1}
    if anonymous_options(conflicts) != snapshot["input"]["options"]:
        raise invalid()
    if step.outcome == "OK":
        choices = Response(decisions=step.after_value).decisions
        repairs = apply_choices(repairs, conflicts, choices)
    repairs = coalesce_repairs(repairs)
    following = steps[step.step_no]
    actual = following.after_value if following.step_code == "DECIDE" else []
    values = {"outcome": step.outcome, "choices": step.after_value}
    original = {**values, "repairs": actual}
    result = {**values, "repairs": [b.model_dump(mode="json") for b in repairs]}
    return Diff(step_no=step.step_no, original=original, replayed=result, changed=original != result)


def recompute(manager, skills, archive, record, step, snapshot, root):
    code = step.step_code
    inputs = snapshot["input"]
    meta = record.meta
    previous = record.worker.steps[:step.step_no - 1]
    nodes = {fn.__name__.upper(): fn for fn, _, _ in workflow_nodes(skills)}
    source_name = record.source_name if Path(record.source_name).name == record.source_name else "input"
    state = dict(meta=meta, attempt=step.attempt, source=root / source_name, bundle=root / "bundle.zip")
    if step.outcome != "OK" or code not in nodes:
        raise ReplayError(422, "NOT_REPLAYABLE", "缺少当前步骤的复算能力")
    if code in {"PROBE", "PARSE", "RETRY", "ASSEMBLE", "MERGE", "VALIDATE", "ASSESS"} and skills is None:
        raise ReplayError(503, "SERVICE_UNAVAILABLE", "当前解析能力未接入")
    if code in {"PROBE", "PARSE", "RETRY", "ASSEMBLE", "MERGE"}:
        copy_source(manager, record, state["source"])
    if code == "ROUTE":
        state["detection"] = Detection.model_validate(inputs["detection"])
    elif code == "PARSE":
        state.update(batches=[Batch.model_validate(inputs)], results=[])
    elif code == "RETRY":
        state.update(repairs=[Batch.model_validate(inputs)], replacements=[])
    elif code in ("ASSEMBLE", "MERGE"):
        state["first"] = candidate(archive, 1)
        rebuild_batches(nodes, state, previous)
        if code == "ASSEMBLE" and step.attempt == 2:
            updates, _ = nodes["MERGE"](state)
            state.update(updates)
    elif code in ("VALIDATE", "ASSESS"):
        doc = candidate(archive, step.attempt)
        base = f"snapshots/documents/{step.attempt}/"
        if doc is None:
            doc = json.loads(archive.read(base + "document.json"))
        document = Document(blocks=doc["blocks"], assets=doc["assets"], block_units=inputs.get("block_units", {}))
        if code == "ASSESS":
            quality = skills.assess(document)
            if quality["rule_ver"] != snapshot["rule_ver"]:
                raise ReplayError(409, "VERSION_CONFLICT", "质量规则版本已变化")
            validate_candidate({**doc, "quality": quality})
            return quality
        folder = directory(state["bundle"], step.attempt)
        (folder / "assets").mkdir(parents=True)
        for asset in document.assets:
            name = asset["path"]
            if not name.startswith("assets/") or Path(name).name != name[7:]:
                raise invalid()
            (folder / name).write_bytes(archive.read(base + name))
        state.update(document=document, detection=Detection.model_validate(previous[1].before_value["detection"]))
    elif code in ("DIAGNOSE", "DECIDE"):
        state["repairs"] = [Batch.model_validate(b) for b in inputs["repairs"]]
        state["candidate"] = candidate(archive, snapshot["document_before"])
        state["results"] = [None for s in previous if s.step_code == "PARSE" and s.outcome == "FAILED"]
    elif code in ("SELECT", "FALLBACK"):
        state.update(first=candidate(archive, 1), candidate=candidate(archive, 2))
    elif code == "FINALIZE":
        if candidate(archive, snapshot["document_before"]) != json.loads(archive.read("candidate.json")):
            raise invalid()
    return nodes[code](state)[1]


def build_replay(manager, skills):
    if skills is None and not manager.records:
        return None

    def replay(stream, number, version):
        with ExitStack() as stack, tracing_context(enabled=False):
            archive, record, step, snapshot = open_history(stack, manager, stream, number, version)
            if step.step_code == "MODEL":
                return replay_model(archive, record, step, snapshot)
            root = Path(stack.enter_context(TemporaryDirectory()))
            result = recompute(manager, skills, archive, record, step, snapshot, root)
            original = step.after_value
            if step.step_code == "ASSESS":
                # 同分同预警数也可能有不同的异常位置和规则
                original = candidate(archive, step.attempt)["quality"]
            return Diff(step_no=number, original=original, replayed=result, changed=original != result)

    # 复用单工执行队列，避免与在线解析并发操作同一 Skill
    return lambda *args: manager.pool.submit(replay, *args).result()
