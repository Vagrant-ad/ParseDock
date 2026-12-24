from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO, Literal, Protocol

from pydantic import BaseModel, Field

from app.models import ProbeResult

Route = Literal["TEXT", "OCR", "MIXED", "NATIVE"]
Action = Literal["SWITCH_OCR", "SWITCH_TEXT", "ENHANCE_OCR", "ALTERNATE_ADAPTER", "REPEAT"]


class Detection(ProbeResult):
    route_code: Route
    # 非分页文档没有页路线，避免生成虚构页号
    page_routes: list[Route] = Field(default_factory=list)
    actions: set[Action] = Field(default_factory=set)


class Batch(BaseModel):
    route: Route
    pages: tuple[int, ...]
    action: Action | None = None
    units: tuple[str, ...] = ()


@dataclass
class Options:
    route: str
    rules: list[str]
    choices: dict[str, Batch]


class TemporaryParseError(Exception):
    """当前批次可在相同路线上再执行一次"""


class UnsupportedFormatError(ValueError):
    """输入文件为空、损坏或格式不受支持"""


class RepairRequired(Exception):
    """硬校验失败且 Skill 能定位到需要修复的块"""

    def __init__(self, rule_code: str, block_no: int):
        super().__init__(rule_code)
        self.rule_code = rule_code
        self.block_no = block_no


class BatchResult(BaseModel):
    # 分页结果每页一项，原生结果按 units 中的稳定定位键逐项对应
    parts: list[object]
    units: tuple[str, ...] = ()
    used_ocr: bool = False


class Document(BaseModel):
    blocks: list[dict]
    assets: list[dict]
    # 块与原生片段或页内区域的映射只用于重试，不写入 IR
    block_units: dict[int, tuple[str, ...]] = Field(default_factory=dict, exclude=True)
    # 图像退化页（噪点/模糊/倾斜）的质检提示，仅用于评估阶段，不写入 IR
    low_quality_pages: dict[int, str] = Field(default_factory=dict, exclude=True)


class ParsingSkills(Protocol):
    def probe(self, stream: BinaryIO) -> Detection: ...

    def parse_once(self, source: Path, batch: Batch) -> BatchResult: ...

    def assemble(self, results: list[BatchResult], directory: Path) -> Document: ...

    def validate(self, document: Document) -> bool: ...

    def assess(self, document: Document) -> dict: ...
