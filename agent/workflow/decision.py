from .skills import Batch, Options
from .state import WorkflowState


def action_for(rule, route):
    if rule == "MISSING_TEXT" and route in ("TEXT", "MIXED"):
        return "SWITCH_OCR", "OCR"
    if rule == "LOW_OCR" and route in ("OCR", "MIXED"):
        return "ENHANCE_OCR", "OCR"
    if rule == "GARBLED" and route in ("TEXT", "OCR"):
        return ("SWITCH_TEXT", "TEXT") if route == "OCR" else ("SWITCH_OCR", "OCR")
    if rule in ("INCOMPLETE_STRUCTURE", "READ_ORDER", "INVALID_ANCHOR", "BROKEN_ASSET"):
        return "ALTERNATE_ADAPTER", route
    return None


def related_units(blocks, mapping):
    # 同一跨页结构的片段和共享片段的其他结构必须一起处理
    groups = {}
    scopes = {}
    for block in blocks:
        number = block["block_no"]
        keys = mapping.get(number) or tuple(
            a["page_no"] for a in block["anchors"] if a["kind"] == "PAGE"
        )
        if not keys:
            continue
        scopes[number] = keys[0]
        group = set(keys)
        for key in keys:
            if key in groups:
                group.update(groups[key])
        for key in group:
            groups[key] = group
    return {number: groups[key] for number, key in scopes.items()}


def plan_repairs(state: WorkflowState, issues: list[dict]) -> list[Options]:
    batches = (
        (batch.route, result.units or batch.pages, len(result.parts))
        for batch, result in zip(state["batches"], state["results"], strict=True)
    )
    return repair_options(state["meta"], state["attempt"], state["detection"].actions,
                          state["document"], batches, issues)


def repair_options(meta, attempt, actions, document, batches, issues) -> list[Options]:
    if not issues or attempt >= meta.max_attempts or not actions:
        return []
    routes = {}
    for route, keys, count in batches:
        if len(keys) != count or len(set(keys)) != len(keys) or routes.keys() & set(keys):
            return []
        routes.update(dict.fromkeys(keys, route))

    scopes = related_units(document.blocks, document.block_units)
    by_block = {b["block_no"]: b["anchors"] for b in document.blocks}
    requested = meta.config.route
    groups = {}
    for issue in issues:
        keys = scopes.get(issue["block_no"])
        if issue["severity"] != "WARN" or not keys or not keys <= routes.keys():
            continue
        anchors = by_block[issue["block_no"]]
        if document.block_units.get(issue["block_no"]):
            units = tuple(key for key in routes if key in keys)
            pages = tuple(sorted({a["page_no"] for a in anchors if a["kind"] == "PAGE"}))
            route = routes[units[0]]
        else:
            units = ()
            pages = tuple(sorted(keys))
            anchor = anchors[(issue["part_no"] or 1) - 1]
            route = routes[anchor.get("page_no", pages[0])]
        choice = action_for(issue["rule_code"], route)
        if not choice:
            continue
        action, target = choice
        if action not in actions or requested not in ("AUTO", "MIXED", target):
            continue
        group = groups.setdefault(frozenset(keys), Options(route, [], {}))
        if issue["rule_code"] not in group.rules:
            group.rules.append(issue["rule_code"])
        group.choices.setdefault(action, Batch(route=target, pages=pages, units=units, action=action))
    return list(groups.values())


def coalesce_repairs(repairs: list[Batch], max_pages: int = 8) -> list[Batch]:
    """大规模连续同策略单页重试合并为批次，避免上百页整本扫描件触发上百次单页 RETRY"""
    single_page_count = sum(1 for b in repairs if not b.units and len(b.pages) == 1)
    if single_page_count <= max_pages:
        return repairs

    merged: list[Batch] = []
    for batch in repairs:
        if (
            merged
            and not batch.units
            and len(batch.pages) == 1
            and not merged[-1].units
            and merged[-1].route == batch.route
            and merged[-1].action == batch.action
            and len(merged[-1].pages) < max_pages
            and batch.pages[0] == merged[-1].pages[-1] + 1
        ):
            prev = merged[-1]
            merged[-1] = prev.model_copy(update={"pages": (*prev.pages, batch.pages[0])})
        else:
            merged.append(batch)
    return merged
