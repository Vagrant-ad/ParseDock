import json
from copy import deepcopy
from datetime import datetime, timezone
from itertools import groupby

from langgraph.graph import END, START, StateGraph
from langsmith import tracing_context

from app.config import ModelSettings
from app.models import Step
from app.runs import Executor
from .bundle import write_bundle
from .candidate import better, directory, summary
from .decision import coalesce_repairs, plan_repairs
from .model import ModelCall, anonymous_options, resolve
from .policy import PolicyReader
from .retry import merge_results
from .skills import Batch, ParsingSkills, RepairRequired, TemporaryParseError
from .snapshots import Snapshots
from .state import WorkflowState
from .validation import validate_candidate, validate_document

PAGES_PER_BATCH = 10


def plan_batches(detection, requested):
    route = detection.route_code if requested == "AUTO" else requested
    if not detection.page_routes:
        return [Batch(route=route, pages=())]

    routes = detection.page_routes if route == "MIXED" else [route] * len(detection.page_routes)
    batches = []
    # 仅合并相邻同路线的页面，页号始终沿用原件
    for method, group in groupby(enumerate(routes, 1), key=lambda pair: pair[1]):
        pages = [page for page, _ in group]
        for offset in range(0, len(pages), PAGES_PER_BATCH):
            batches.append(Batch(route=method, pages=pages[offset:offset + PAGES_PER_BATCH]))
    return batches


def validate_batch(batch, result):
    # 首轮和整批补跑允许返回页内片段，局部修复则必须逐项对应原定位键
    if batch.action not in (None, "REPEAT") and result.units != batch.units:
        raise ValueError("修复片段定位不一致")
    keys = result.units or batch.pages
    if keys and (len(keys) != len(result.parts) or len(set(keys)) != len(keys)):
        raise ValueError("解析片段缺失或重复")


def _effective_page_count(detection, document, root=None) -> int:
    count = len(detection.page_routes)
    if count > 0:
        return count
    max_page = 0
    for block in document.blocks:
        for anchor in block.get("anchors") or ():
            if anchor.get("kind") == "PAGE":
                max_page = max(max_page, int(anchor.get("page_no") or 0))
    if root is not None:
        previews_dir = root / "previews"
        if previews_dir.is_dir():
            for png in previews_dir.glob("*.png"):
                if png.stem.isdigit():
                    max_page = max(max_page, int(png.stem))
    return max_page


def workflow_nodes(skills, settings=None, current_policy=None, model_call=None):
    def probe(state):
        with state["source"].open("rb") as stream:
            detection = skills.probe(stream)
        return {"detection": detection}, detection.format_code

    def route(state):
        batches = plan_batches(state["detection"], state["meta"].config.route)
        return {"batches": batches}, {
            "batches": len(batches), "plan": [b.model_dump(mode="json") for b in batches],
        }

    def parse(state):
        batch = state["batches"][len(state["results"])]
        result = skills.parse_once(state["source"], batch)
        validate_batch(batch, result)
        return {"results": [*state["results"], result]}, {"used_ocr": result.used_ocr}

    def assemble(state):
        root = directory(state["bundle"], state["attempt"])
        root.mkdir(parents=True)
        document = skills.assemble(state["results"], root)
        return {"document": document}, {"blocks": len(document.blocks)}

    def validate(state):
        if not skills.validate(state["document"]):
            raise ValueError("硬校验失败")
        root = directory(state["bundle"], state["attempt"])
        page_count = _effective_page_count(state["detection"], state["document"], root)
        validate_document(state["document"], root, page_count)
        return {}, True

    def assess(state):
        root = directory(state["bundle"], state["attempt"])
        page_count = _effective_page_count(state["detection"], state["document"], root) or None
        candidate = {
            "request_no": state["meta"].request_no, "schema_ver": state["meta"].schema_ver,
            "page_count": page_count,
            **state["document"].model_dump(),
        }
        quality = skills.assess(state["document"])
        candidate["quality"] = deepcopy(quality)
        validate_candidate(candidate)
        (root / "candidate.json").write_text(
            json.dumps(candidate, ensure_ascii=False, allow_nan=False), encoding="utf-8"
        )
        options = plan_repairs(state, quality["issues"])
        # 每组首个合法动作保持 P3 的规则优先级
        repairs = [next(iter(group.choices.values())) for group in options]
        conflicts = {i: group for i, group in enumerate(options) if len(group.choices) > 1}
        return {"candidate": candidate, "repairs": repairs, "conflicts": conflicts}, {
            "warned": quality["warned"], "quality_score": quality["quality_score"],
            "rule_ver": quality["rule_ver"],
        }

    def diagnose(state):
        if state.get("candidate"):
            cause = "QUALITY_WARNING"
        elif None in state["results"]:
            cause = "TEMPORARY_PARSE_ERROR"
        else:
            cause = "HARD_CHECK_FAILED"
        return {}, {"cause": cause, "ranges": len(state["repairs"])}

    def model(state):
        result = resolve(state, settings, current_policy, model_call)
        return {"repairs": result.repairs}, result

    def decide(state):
        repairs = coalesce_repairs(state["repairs"])
        return {"attempt": 2, "first": state.get("candidate"), "repairs": repairs}, [
            b.model_dump(mode="json") for b in repairs
        ]

    def retry(state):
        batch = state["repairs"][len(state["replacements"])]
        result = skills.parse_once(state["source"], batch)
        validate_batch(batch, result)
        return {"replacements": [*state["replacements"], result]}, {"used_ocr": result.used_ocr}

    def merge(state):
        repaired = sum(item is not None for item in state["replacements"])
        return {"results": merge_results(state)}, {
            "repaired": repaired, "retained": len(state["repairs"]) - repaired,
        }

    def select(state):
        first = state["first"]
        selected = 2 if first is None or better(state["candidate"], first) else 1
        return {"selected": selected}, {**summary(state["candidate"]), "selected": selected}

    def fallback(state):
        return {"candidate": state["first"], "selected": 1, "failed": False}, {"selected": 1}

    def finalize(state):
        return {}, {"request_no": state["meta"].request_no}

    return [
        (probe, 5, "route"), (route, 10, "parse"), (parse, 60, "assemble"),
        (assemble, 75, "validate"), (validate, 85, "assess"), (assess, 86, "finalize"),
        (diagnose, 87, "decide"), (model, 87, "decide"), (decide, 88, "retry"), (retry, 93, "merge"),
        (merge, 94, "assemble"), (select, 98, "finalize"),
        (fallback, 98, "finalize"), (finalize, 99, END),
    ]


def build_executor(
    skills: ParsingSkills, current_policy: PolicyReader | None = None, model_call: ModelCall | None = None,
) -> Executor:
    graph = StateGraph(WorkflowState)
    for action, percent, following in workflow_nodes(skills, ModelSettings.load(), current_policy, model_call):
        name = action.__name__
        graph.add_node(name, tracked(action, percent))
        graph.add_conditional_edges(name, next_node(name, following))
    graph.add_edge(START, "probe")
    compiled = graph.compile()

    def execute(meta, source, bundle, report):
        initial = {
            "meta": meta, "source": source, "bundle": bundle, "report": report,
            "snapshots": Snapshots(bundle),
            "attempt": 1, "progress": 0, "steps": [], "results": [], "failed": False,
            "selected": 1, "first": None, "repairs": [], "replacements": [],
        }
        # 图状态包含原件引用和正文，禁止继承环境中的外部追踪配置
        with tracing_context(enabled=False):
            result = compiled.invoke(initial, config={"recursion_limit": 10000})
        if result["failed"]:
            raise ValueError("工作流执行失败")

    return execute


def next_node(name, following):
    def choose(state: WorkflowState):
        if state["failed"]:
            if state["first"] is not None and name != "fallback":
                if name != "finalize" or state["selected"] == 2:
                    return "fallback"
            return END
        if name == "select" and state["selected"] == 1:
            return "fallback"
        if name == "diagnose" and state.get("conflicts"):
            return "model"
        if name == "model" and not state["repairs"]:
            return "finalize"
        if name == "parse":
            if len(state["results"]) < len(state["batches"]):
                return "parse"
            if state["repairs"]:
                return "diagnose"
        if name == "assess" and state["attempt"] == 2:
            return "select"
        if name in ("validate", "assess") and state["attempt"] == 1 and state["repairs"]:
            return "diagnose"
        if name == "retry":
            if len(state["replacements"]) < len(state["repairs"]):
                return "retry"
            if not any(state["replacements"]) and state["first"] is not None:
                return "fallback"
        return following

    return choose


def tracked(action, percent):
    code = action.__name__.upper()

    def run(state: WorkflowState):
        progress = percent
        if state["attempt"] == 2:
            progress = {"ASSEMBLE": 95, "VALIDATE": 96, "ASSESS": 97}.get(code, percent)
        before = None
        if code == "PROBE":
            before = {"size": state["source"].stat().st_size}
        if code == "ROUTE":
            detection = state["detection"].model_dump(mode="json")
            detection["actions"].sort()
            before = {"route": state["meta"].config.route, "detection": detection}
        if code == "ASSEMBLE":
            before = {"batches": len(state["results"]), "attempt": state["attempt"]}
        if code in ("VALIDATE", "ASSESS"):
            root = directory(state["bundle"], state["attempt"])
            before = {
                "assembled_attempt": state["attempt"],
                "pages": _effective_page_count(state["detection"], state["document"], root),
            }
        if code in ("DIAGNOSE", "MERGE"):
            before = {"repairs": [batch.model_dump(mode="json") for batch in state["repairs"]]}
            if code == "MERGE":
                before["succeeded"] = [result is not None for result in state["replacements"]]
        if code == "FALLBACK":
            before = {"first": summary(state["first"])}
        if code == "FINALIZE":
            before = {"selected": state["selected"], **summary(state["candidate"])}
        if code == "DECIDE":
            meta = state["meta"]
            before = {"route": meta.config.route, "max_attempts": meta.max_attempts}
        if code == "SELECT" and state["first"] is not None:
            before = summary(state["first"])
        if code == "PARSE":
            index = len(state["results"])
            before = state["batches"][index].model_dump(mode="json")
            progress = 10 + 50 * (index + 1) // len(state["batches"])
        if code == "RETRY":
            index = len(state["replacements"])
            before = state["repairs"][index].model_dump(mode="json")
            progress = 88 + 5 * (index + 1) // len(state["repairs"])
        started = datetime.now(timezone.utc)
        step = Step(
            step_no=len(state["steps"]) + 1, attempt=state["attempt"], step_code=code,
            before_value=before, after_value=None, outcome="OK", reason="执行完成",
            started_at=started, ended_at=started, can_restore=False,
        )
        steps = [*state["steps"], step]
        try:
            updates, step.after_value = action(state)
            if code == "MODEL":
                decision = step.after_value
                step.reason = decision.reason
                step.outcome = decision.outcome
                step.call_kind = decision.call_kind
                step.before_value = {
                    "ranges": len(state["conflicts"]), "options": anonymous_options(state["conflicts"]),
                }
                if decision.outcome != "BLOCKED":
                    step.before_value["model_ver"] = state["meta"].model_ver
                step.after_value = decision.choices
            if code == "DECIDE":
                step.reason = "按指定路线和可用修复能力合并范围，共用最后一次重试"
            if code == "SELECT":
                step.reason = "完整候选按质量得分、预警数择优，同等条件保留首次"
            if code == "FALLBACK":
                step.reason = "第二轮未获得更优的有效候选，保留首次结果"
            if code in ("PARSE", "RETRY") and step.after_value["used_ocr"]:
                step.call_kind = "OCR_LOCAL"
            step.ended_at = datetime.now(timezone.utc)
        except Exception as exc:
            step.outcome = "FAILED"
            step.reason = f"{code} 执行失败（{type(exc).__name__}）"
            step.after_value = None
            step.ended_at = datetime.now(timezone.utc)
            updates = {"failed": True}
            if code == "VALIDATE" and isinstance(exc, RepairRequired):
                issue = {"severity": "WARN", "rule_code": exc.rule_code,
                         "block_no": exc.block_no, "part_no": None}
                step.after_value = {"issue": issue}
                options = plan_repairs(state, [issue])
                if options:
                    updates = {"repairs": [next(iter(options[0].choices.values()))]}
            if code == "PARSE" and isinstance(exc, TemporaryParseError):
                batch = state["batches"][index].model_copy(update={"action": "REPEAT"})
                updates = {
                    "results": [*state["results"], None],
                    "repairs": [*state["repairs"], batch],
                }
            if code == "RETRY":
                # 独立修复单元失败只回退该单元，跨页片段作为整体保留
                updates = {"replacements": [*state["replacements"], None]}
                if state["first"] is not None:
                    step.reason += "，保留首轮片段"
            progress = state["progress"]
        # 快照缺失时不能以解析降级掩盖审计链不完整
        try:
            snapshots = state["snapshots"]
            snapshots.record(state, step, updates)
            if code == "FINALIZE":
                root = directory(state["bundle"], state["selected"])
                write_bundle(state["bundle"], root, state["candidate"], steps, snapshots.files)
        except Exception as exc:
            step.outcome = "FAILED"
            step.reason = f"快照或候选包写入失败（{type(exc).__name__}）"
            step.can_restore = False
            state["report"](state["progress"], step)
            raise
        state["report"](progress, step)
        return {**updates, "steps": steps, "progress": progress}

    return run
