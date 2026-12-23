from .skills import BatchResult
from .state import WorkflowState


def merge_results(state: WorkflowState) -> list[BatchResult]:
    if None in state["results"]:
        # 首轮缺批时必须全部补齐，不允许跳过未解析的内容
        if None in state["replacements"]:
            raise ValueError("仍有批次未完成")
        replacements = iter(state["replacements"])
        return [result if result is not None else next(replacements) for result in state["results"]]

    if state["first"] is None and None in state["replacements"]:
        raise ValueError("无有效片段可供回退")
    updates = {}
    ocr = set()
    for batch, replacement in zip(state["repairs"], state["replacements"], strict=True):
        if replacement is not None:
            keys = batch.units or batch.pages
            updates.update(zip(keys, replacement.parts, strict=True))
            if replacement.used_ocr:
                ocr.update(keys)

    merged = []
    for batch, original in zip(state["batches"], state["results"], strict=True):
        keys = original.units or batch.pages
        parts = [updates.get(key, part) for key, part in zip(keys, original.parts, strict=True)]
        merged.append(BatchResult(
            parts=parts, units=original.units, used_ocr=original.used_ocr or bool(ocr.intersection(keys)),
        ))
    return merged
