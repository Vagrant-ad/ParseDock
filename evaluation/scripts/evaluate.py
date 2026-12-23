"""ParseDock 评测脚本（E · 验收）。

用法（仓库根目录执行）:
  python evaluation/scripts/evaluate.py --self-test
      用 contracts/examples.json 的 ir 样例合成标注与结果，自测脚本本身
  python evaluation/scripts/evaluate.py --cases evaluation/cases/cases.json \
      --annotations evaluation/annotations --results evaluation/results \
      --out evaluation/report/evaluation.json --parser-ver local --run-id 1 --plan-id 1
      读取按 case_code 对齐的标注与结果，输出 Evaluation 结构 JSON
"""
from __future__ import annotations

import argparse
import difflib
import json
import sys
import unicodedata
from datetime import datetime
from pathlib import Path

from jsonschema import Draft202012Validator

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

from validate_ir import validate as validate_ir  # noqa: E402

EXAMPLES_PATH = ROOT / "contracts" / "examples.json"
OPENAPI_PATH = ROOT / "contracts" / "openapi.json"
ASSET_BY_TYPE = {"image": "IMAGE", "table": "TABLE", "formula": "FORMULA"}
ASSET_CODES = ("IMAGE", "TABLE", "FORMULA")

# (比较方向, 阈值)
THRESHOLDS = {
    "DIGIT_ACC": ("ge", 0.99),
    "CER_OCR": ("le", 0.05),
    "READING_ORDER": ("ge", 0.90),
    "HEADING_TREE": ("ge", 0.85),
    "STRUCT_COMPLETE": ("ge", 1.0),
    "ANCHOR_COMPLETE": ("ge", 1.0),
    "ASSET_IMAGE": ("ge", 0.95),
    "ASSET_TABLE": ("ge", 0.95),
    "ASSET_FORMULA": ("ge", 0.95),
    "ASSET_LINK": ("ge", 1.0),
    "LOWQ_RECALL": ("ge", 0.90),
    "TIME_100P": ("le", 180.0),
}
METRIC_UNITS = {
    "DIGIT_ACC": "RATIO",
    "CER_OCR": "RATIO",
    "READING_ORDER": "RATIO",
    "HEADING_TREE": "RATIO",
    "STRUCT_COMPLETE": "RATIO",
    "ANCHOR_COMPLETE": "RATIO",
    "ASSET_IMAGE": "RATIO",
    "ASSET_TABLE": "RATIO",
    "ASSET_FORMULA": "RATIO",
    "ASSET_LINK": "RATIO",
    "LOWQ_RECALL": "RATIO",
    "TIME_100P": "SECOND",
}
METRIC_ORDER = list(METRIC_UNITS)


def normalize_text(text) -> str:
    text = unicodedata.normalize("NFC", text or "")
    return text.replace("\r\n", "\n").replace("\r", "\n").strip()


def edit_distance(a: str, b: str) -> int:
    """字符级 Levenshtein；超长文本用 SequenceMatcher 近似，避免平方级耗时。"""
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    if max(len(a), len(b)) > 4000:
        ratio = difflib.SequenceMatcher(None, a, b).ratio()
        return int(round((1 - ratio) * max(len(a), len(b))))
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def match_blocks(expected: list, candidate_blocks: list) -> dict:
    """标注块与候选块按文本相似度贪心一对一匹配，返回 {标注下标: 候选 block_no}。"""
    pairs = []
    for i, e in enumerate(expected):
        et = normalize_text(e.get("text", ""))
        for c in candidate_blocks:
            ct = normalize_text(c.get("text", ""))
            if et == ct:
                sim = 1.0
            elif not et or not ct:
                sim = 0.0
            else:
                sim = difflib.SequenceMatcher(None, et, ct).ratio()
            pairs.append((sim, i, c["block_no"]))
    pairs.sort(key=lambda x: (-x[0], x[1], x[2]))
    used_e, used_c, match = set(), set(), {}
    for sim, i, bn in pairs:
        if sim < 0.5:
            break
        if i in used_e or bn in used_c:
            continue
        used_e.add(i)
        used_c.add(bn)
        match[i] = bn
    return match


def _case_entry(code: str, request_no: str, rev_no, verdict: str, detail: dict) -> dict:
    return {
        "case_code": code,
        "request_no": request_no or "",
        "rev_no": rev_no,
        "verdict": verdict,
        "detail": detail,
    }


def evaluate_case(cfg: dict, annotation: dict | None, result: dict | None):
    """计算单个 case，返回 (cases 条目, 聚合用 raw 或 None)。"""
    code = cfg["case_code"]
    if result is None:
        return _case_entry(code, "", None, "ERROR", {"reason": "result_missing"}), None
    request_no = str(result.get("request_no", ""))
    rev_no = result.get("rev_no")
    if result.get("status") == "FAILED" or "ir" not in result:
        return _case_entry(
            code, request_no, rev_no, "ERROR",
            {"reason": "parse_failed", "error_code": result.get("error_code")},
        ), None
    if annotation is None:
        return _case_entry(code, request_no, rev_no, "ERROR", {"reason": "annotation_missing"}), None

    ir = result["ir"]
    report = validate_ir(ir)
    errors = report["errors"]
    blocks = sorted(ir.get("blocks", []), key=lambda b: b.get("read_order", 0))
    cand_by_no = {b["block_no"]: b for b in blocks}
    assets = ir.get("assets") or []
    fmt = annotation.get("format") or cfg.get("format")

    # 结构 / 锚点 / 回链
    struct_ok = not errors
    anchor_ok = 0
    for b in blocks:
        anchors = b.get("anchors") or []
        ok = bool(anchors)
        if [a.get("part_no") for a in anchors] != list(range(1, len(anchors) + 1)):
            ok = False
        for a in anchors:
            if a.get("kind") == "PAGE":
                x1, y1, x2, y2 = a.get("bbox", [0, 0, 0, 0])
                if not (0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1):
                    ok = False
        anchor_ok += 1 if ok else 0
    anchor_total = len(blocks)

    linked = 0
    for a in assets:
        b = cand_by_no.get(a.get("block_no"))
        if (b and b.get("text") == f"[[asset:{a['block_no']}]]"
                and ASSET_BY_TYPE.get(b.get("type")) == a.get("asset_type")):
            linked += 1

    # 文本与对齐
    expected = annotation.get("expected_blocks") or []
    match = match_blocks(expected, blocks)
    rank = {b["block_no"]: idx for idx, b in enumerate(blocks)}
    unmatched_cand = [b for b in blocks if b["block_no"] not in set(match.values())]

    ref_len = 0
    dist = 0
    for i, e in enumerate(expected):
        ref_text = normalize_text(e.get("text", ""))
        ref_len += len(ref_text)
        cno = match.get(i)
        cand_text = normalize_text(cand_by_no[cno].get("text", "")) if cno else ""
        dist += edit_distance(ref_text, cand_text)
    for b in unmatched_cand:
        cand_text = normalize_text(b.get("text", ""))
        dist += len(cand_text)

    pairs_total = max(len(expected) - 1, 0)
    pairs_ok = 0
    for i in range(pairs_total):
        a, b_ = match.get(i), match.get(i + 1)
        if a is not None and b_ is not None and rank[a] < rank[b_]:
            pairs_ok += 1

    h_total = 0
    h_ok = 0
    for i, e in enumerate(expected):
        if e.get("type") != "heading":
            continue
        h_total += 1
        cno = match.get(i)
        if cno is None:
            continue
        cb = cand_by_no[cno]
        ok = (
            cb.get("type") == "heading"
            and normalize_text(cb.get("text", "")) == normalize_text(e.get("text", ""))
            and cb.get("heading_level") == e.get("heading_level")
        )
        p = e.get("parent")
        if p is None:
            ok = ok and cb.get("parent_no") is None
        else:
            pno = match.get(p - 1) if isinstance(p, int) and p >= 1 else None
            ok = ok and pno is not None and cb.get("parent_no") == pno
        h_ok += 1 if ok else 0

    # 资产抽取
    req = {t: 0 for t in ASSET_CODES}
    hit = {t: 0 for t in ASSET_CODES}
    missed = {t: 0 for t in ASSET_CODES}
    matched_asset_blocks = set()
    for i, e in enumerate(expected):
        at = ASSET_BY_TYPE.get(e.get("type"))
        if not at:
            continue
        req[at] += 1
        cno = match.get(i)
        asset = next((a for a in assets if a.get("block_no") == cno), None) if cno else None
        if asset and asset.get("asset_type") == at:
            hit[at] += 1
            matched_asset_blocks.add(cno)
        else:
            missed[at] += 1
    extra = sum(1 for a in assets if a.get("block_no") not in matched_asset_blocks)

    # 低质量页预警
    annotated_lq = set(annotation.get("low_quality_pages") or [])
    warn_pages = set()
    for issue in (ir.get("quality", {}).get("issues") or []):
        if issue.get("severity") != "WARN":
            continue
        bn, pn = issue.get("block_no"), issue.get("part_no")
        if bn is None or pn is None:
            continue
        b = cand_by_no.get(bn)
        anchors = (b or {}).get("anchors") or []
        if 1 <= pn <= len(anchors) and anchors[pn - 1].get("kind") == "PAGE":
            warn_pages.add(anchors[pn - 1].get("page_no"))
    lq_annotated = len(annotated_lq)
    lq_hit = len(annotated_lq & warn_pages)
    lq_missed = len(annotated_lq - warn_pages)
    lq_fp = len(warn_pages - annotated_lq)

    # 耗时
    elapsed = result.get("elapsed_seconds")
    if elapsed is None and result.get("accepted_at") and result.get("finished_at"):
        try:
            t0 = datetime.fromisoformat(str(result["accepted_at"]).replace("Z", "+00:00"))
            t1 = datetime.fromisoformat(str(result["finished_at"]).replace("Z", "+00:00"))
            elapsed = round((t1 - t0).total_seconds(), 3)
        except ValueError:
            elapsed = None

    # 单例判定
    failures: list[str] = []
    cer = (dist / ref_len) if ref_len else None
    if not struct_ok:
        failures.append("STRUCT_COMPLETE")
    if anchor_total and anchor_ok != anchor_total:
        failures.append("ANCHOR_COMPLETE")
    if assets and linked != len(assets):
        failures.append("ASSET_LINK")
    if fmt == "pdf_digital" and cer is not None and (1 - cer) < THRESHOLDS["DIGIT_ACC"][1]:
        failures.append("DIGIT_ACC")
    if fmt in ("pdf_scan", "image") and cer is not None and cer > THRESHOLDS["CER_OCR"][1]:
        failures.append("CER_OCR")
    if pairs_total and pairs_ok / pairs_total < THRESHOLDS["READING_ORDER"][1]:
        failures.append("READING_ORDER")
    if h_total and h_ok / h_total < THRESHOLDS["HEADING_TREE"][1]:
        failures.append("HEADING_TREE")
    for t in ASSET_CODES:
        if req[t] and (hit[t] / req[t] < THRESHOLDS[f"ASSET_{t}"][1] or missed[t] > 0):
            failures.append(f"ASSET_{t}")
    if lq_annotated and lq_hit / lq_annotated < THRESHOLDS["LOWQ_RECALL"][1]:
        failures.append("LOWQ_RECALL")
    if (fmt == "pdf_digital" and annotation.get("pages") == 100
            and elapsed is not None and elapsed > THRESHOLDS["TIME_100P"][1]):
        failures.append("TIME_100P")

    verdict = "PASS" if not failures else "FAIL"
    detail = {
        "format": fmt,
        "cer": round(cer, 4) if cer is not None else None,
        "structure_ok": struct_ok,
        "structure_errors": errors[:10],
        "asset_missed": missed,
        "asset_extra": extra,
        "failed_metrics": failures,
    }
    raw = {
        "case_code": code,
        "format": fmt,
        "pages": annotation.get("pages"),
        "struct_ok": struct_ok,
        "anchor_ok": anchor_ok,
        "anchor_total": anchor_total,
        "linked": linked,
        "asset_total": len(assets),
        "ref_len": ref_len,
        "dist": dist,
        "pairs_ok": pairs_ok,
        "pairs_total": pairs_total,
        "h_ok": h_ok,
        "h_total": h_total,
        "req": req,
        "hit": hit,
        "missed": missed,
        "extra": extra,
        "lq_annotated": lq_annotated,
        "lq_hit": lq_hit,
        "lq_missed": lq_missed,
        "lq_fp": lq_fp,
        "elapsed": elapsed,
    }
    return _case_entry(code, request_no, rev_no, verdict, detail), raw


def _ratio_metric(code: str, num, den, sample_count: int, excluded: list, extra: dict | None = None,
                  missing_reason: str | None = None) -> dict:
    evidence = {
        "numerator": num,
        "denominator": den,
        "excluded": listed(excluded),
        "missing_reason": missing_reason,
    }
    if extra:
        evidence.update(extra)
    if not den:
        return {
            "metric_code": code,
            "metric_value": None,
            "unit_code": METRIC_UNITS[code],
            "sample_count": 0,
            "evidence": {**evidence, "missing_reason": missing_reason or "zero_denominator"},
            "delta": None,
        }
    return {
        "metric_code": code,
        "metric_value": round(num / den, 4),
        "unit_code": METRIC_UNITS[code],
        "sample_count": sample_count,
        "evidence": evidence,
        "delta": None,
    }


def listed(items: list) -> list:
    return sorted(set(items))


def aggregate(raws: list, excluded: list) -> list:
    """按 README 口径聚合并返回 metrics 列表（delta 后续按基线填）。"""
    metrics = []

    def add(m):
        metrics.append(m)

    def simple(code, rows, get_num, get_den, extra_fn=None):
        rows = [r for r in rows if get_den(r)]
        num = sum(get_num(r) for r in rows)
        den = sum(get_den(r) for r in rows)
        extra = extra_fn(rows) if extra_fn else None
        add(_ratio_metric(code, num, den, len(rows), excluded, extra))

    digital = [r for r in raws if r["format"] == "pdf_digital"]
    scanned = [r for r in raws if r["format"] in ("pdf_scan", "image")]

    simple("DIGIT_ACC", digital, lambda r: r["ref_len"] - r["dist"], lambda r: r["ref_len"])
    simple("CER_OCR", scanned, lambda r: r["dist"], lambda r: r["ref_len"])
    simple("READING_ORDER", raws, lambda r: r["pairs_ok"], lambda r: r["pairs_total"])
    simple("HEADING_TREE", raws, lambda r: r["h_ok"], lambda r: r["h_total"])
    add(_ratio_metric("STRUCT_COMPLETE", sum(1 for r in raws if r["struct_ok"]), len(raws),
                      len(raws), excluded, missing_reason=None if raws else "no_valid_result"))
    simple("ANCHOR_COMPLETE", raws, lambda r: r["anchor_ok"], lambda r: r["anchor_total"])
    for t in ASSET_CODES:
        simple(
            f"ASSET_{t}", raws,
            lambda r, t=t: r["hit"][t], lambda r, t=t: r["req"][t],
            extra_fn=lambda rows, t=t: {
                "missed": sum(r["missed"][t] for r in rows),
                "extra": sum(r["extra"] for r in rows) if t == "IMAGE" else None,
            },
        )
    simple("ASSET_LINK", raws, lambda r: r["linked"], lambda r: r["asset_total"])
    simple(
        "LOWQ_RECALL", raws,
        lambda r: r["lq_hit"], lambda r: r["lq_annotated"],
        extra_fn=lambda rows: {
            "missed_pages": sum(r["lq_missed"] for r in rows),
            "false_positive_pages": sum(r["lq_fp"] for r in rows),
            "precision": _safe_precision(rows),
        },
    )

    # TIME_100P：取百页数字 PDF 样本的最大耗时
    hundred = [r for r in raws if r["format"] == "pdf_digital" and r["pages"] == 100 and r["elapsed"] is not None]
    if hundred:
        worst = max(hundred, key=lambda r: r["elapsed"])
        add({
            "metric_code": "TIME_100P",
            "metric_value": round(float(worst["elapsed"]), 3),
            "unit_code": METRIC_UNITS["TIME_100P"],
            "sample_count": 1,
            "evidence": {
                "numerator": round(float(worst["elapsed"]), 3),
                "denominator": 1,
                "excluded": listed(excluded),
                "missing_reason": None,
                "case_code": worst["case_code"],
                "elapsed_seconds": round(float(worst["elapsed"]), 3),
            },
            "delta": None,
        })
    else:
        add({
            "metric_code": "TIME_100P",
            "metric_value": None,
            "unit_code": METRIC_UNITS["TIME_100P"],
            "sample_count": 0,
            "evidence": {
                "numerator": None,
                "denominator": 0,
                "excluded": listed(excluded),
                "missing_reason": "no_100_page_sample",
            },
            "delta": None,
        })
    return metrics


def _safe_precision(rows: list):
    tp = sum(r["lq_hit"] for r in rows)
    fp = sum(r["lq_fp"] for r in rows)
    return round(tp / (tp + fp), 4) if (tp + fp) else None


def apply_baseline(metrics: list, baseline: dict | None) -> None:
    if not baseline:
        return
    base_map = {m["metric_code"]: m.get("metric_value") for m in baseline.get("metrics", [])}
    for m in metrics:
        base = base_map.get(m["metric_code"])
        cur = m["metric_value"]
        if base is None or cur is None:
            m["delta"] = None
        elif m["unit_code"] == "RATIO":
            m["delta"] = round((cur - base) * 100, 4)
        else:
            m["delta"] = round(cur - base, 3)


def build_evaluation(cases_cfg: list, annotations_dir: Path, results_dir: Path,
                     parser_ver: str, run_id: str, plan_id: str,
                     baseline: dict | None = None) -> dict:
    case_entries = []
    raws = []
    excluded = []
    for cfg in cases_cfg:
        code = cfg["case_code"]
        ann_path = annotations_dir / f"{code}.json"
        res_path = results_dir / f"{code}.json"
        annotation = json.loads(ann_path.read_text(encoding="utf-8")) if ann_path.is_file() else None
        result = json.loads(res_path.read_text(encoding="utf-8")) if res_path.is_file() else None
        try:
            entry, raw = evaluate_case(cfg, annotation, result)
        except Exception as exc:  # noqa: BLE001
            entry = _case_entry(code, "", None, "ERROR", {"reason": "script_error", "message": str(exc)})
            raw = None
        case_entries.append(entry)
        if raw is None:
            excluded.append(code)
        else:
            raws.append(raw)
    metrics = aggregate(raws, excluded)
    apply_baseline(metrics, baseline)
    return {
        "run_id": str(run_id),
        "plan_id": str(plan_id),
        "parser_ver": parser_ver,
        "baseline_id": str(baseline.get("run_id")) if baseline and baseline.get("run_id") else None,
        "status": "DONE",
        "failure_reason": None,
        "metrics": metrics,
        "cases": case_entries,
    }


def validate_evaluation(doc: dict) -> list[str]:
    spec = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))
    validator = Draft202012Validator({"components": spec["components"], "$ref": "#/components/schemas/Evaluation"})
    return [f"{'/'.join(str(p) for p in e.absolute_path) or '(root)'}: {e.message}"
            for e in validator.iter_errors(doc)]


def self_test() -> int:
    examples = json.loads(EXAMPLES_PATH.read_text(encoding="utf-8"))
    ir = examples["ir"]
    blocks = sorted(ir["blocks"], key=lambda b: b["read_order"])
    order_index = {b["block_no"]: idx + 1 for idx, b in enumerate(blocks)}
    expected_blocks = [
        {
            "type": b["type"],
            "heading_level": b["heading_level"],
            "text": b["text"],
            "parent": order_index[b["parent_no"]] if b["parent_no"] is not None else None,
        }
        for b in blocks
    ]
    annotation = {
        "case_code": "SYN-001",
        "format": "pdf_digital",
        "route": "TEXT",
        "pages": 2,
        "expected_blocks": expected_blocks,
        "low_quality_pages": [2],
    }
    result = {
        "case_code": "SYN-001",
        "request_no": ir["request_no"],
        "rev_no": ir["rev_no"],
        "status": "WARNED",
        "elapsed_seconds": 2.5,
        "ir": ir,
    }
    cfg = {"case_code": "SYN-001", "format": "pdf_digital"}
    entry, raw = evaluate_case(cfg, annotation, result)
    assert entry["verdict"] == "PASS", entry
    doc = {
        "run_id": "1",
        "plan_id": "1",
        "parser_ver": "fixture-1",
        "baseline_id": None,
        "status": "DONE",
        "failure_reason": None,
        "metrics": aggregate([raw], []),
        "cases": [entry],
    }
    problems = validate_evaluation(doc)
    assert not problems, problems
    values = {m["metric_code"]: m["metric_value"] for m in doc["metrics"]}
    assert values["DIGIT_ACC"] == 1.0 and values["READING_ORDER"] == 1.0 and values["HEADING_TREE"] == 1.0
    assert values["STRUCT_COMPLETE"] == 1.0 and values["ANCHOR_COMPLETE"] == 1.0
    assert values["ASSET_IMAGE"] == 1.0 and values["ASSET_TABLE"] == 1.0 and values["ASSET_LINK"] == 1.0
    assert values["LOWQ_RECALL"] == 1.0
    assert values["CER_OCR"] is None and values["TIME_100P"] is None

    # 反例：删掉占位符与资产，结构校验应失败并判 FAIL
    broken = json.loads(json.dumps(ir))
    broken["blocks"][2]["text"] = "跨页压力表"
    broken["assets"] = [a for a in broken["assets"] if a["block_no"] != 3]
    broken_entry, broken_raw = evaluate_case(cfg, annotation, {**result, "ir": broken})
    assert broken_entry["verdict"] == "FAIL", broken_entry
    assert broken_raw

    print("OK: evaluate.py 自测通过（样例 IR 9 项指标达标，破坏样例判 FAIL，输出符合 Evaluation 契约）")
    print("  metrics:", json.dumps({m["metric_code"]: m["metric_value"] for m in doc["metrics"]}, ensure_ascii=False))
    return 0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description="ParseDock 评测脚本（E · 验收）")
    ap.add_argument("--cases", help="样本清单 evaluation/cases/cases.json")
    ap.add_argument("--annotations", help="标注目录 evaluation/annotations")
    ap.add_argument("--results", help="结果目录 evaluation/results")
    ap.add_argument("--out", help="输出 Evaluation JSON 路径")
    ap.add_argument("--parser-ver", default="local")
    ap.add_argument("--run-id", default="1")
    ap.add_argument("--plan-id", default="1")
    ap.add_argument("--baseline", help="可选：上一轮 Evaluation JSON，用于计算 delta")
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args(argv[1:])

    if args.self_test:
        return self_test()
    if not (args.cases and args.annotations and args.results and args.out):
        ap.error("真实评测需同时提供 --cases --annotations --results --out")

    manifest = json.loads(Path(args.cases).read_text(encoding="utf-8"))
    baseline = json.loads(Path(args.baseline).read_text(encoding="utf-8")) if args.baseline else None
    doc = build_evaluation(
        manifest["cases"], Path(args.annotations), Path(args.results),
        args.parser_ver, args.run_id, args.plan_id, baseline,
    )
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    problems = validate_evaluation(doc)
    verdicts = {}
    for c in doc["cases"]:
        verdicts[c["verdict"]] = verdicts.get(c["verdict"], 0) + 1
    print(f"OK: 已输出 {out_path}（{len(doc['cases'])} 例: {verdicts}）")
    for p in problems:
        print("  WARN 契约校验:", p)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))