from pathlib import Path
from typing import TypedDict

from app.models import Internal, Step
from app.runs import Report
from .skills import Batch, BatchResult, Detection, Document, Options
from .snapshots import Snapshots


class WorkflowState(TypedDict, total=False):
    meta: Internal
    source: Path
    bundle: Path
    snapshots: Snapshots
    report: Report
    attempt: int
    progress: int
    steps: list[Step]
    detection: Detection
    batches: list[Batch]
    results: list[BatchResult | None]
    repairs: list[Batch]
    conflicts: dict[int, Options]
    replacements: list[BatchResult | None]
    first: dict | None
    selected: int
    document: Document
    candidate: dict
    failed: bool
