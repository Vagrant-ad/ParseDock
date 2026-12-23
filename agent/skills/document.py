from __future__ import annotations

import io
import re
from pathlib import Path
from typing import BinaryIO

import pypdfium2 as pdfium
import rapidocr
from PIL import Image
from rapidocr import RapidOCR
from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import (
    LayoutObjectDetectionOptions,
    PdfPipelineOptions,
    RapidOcrOptions,
)
from docling.document_converter import (
    DocumentConverter,
    ImageFormatOption,
    PdfFormatOption,
)

from workflow.skills import Batch, BatchResult, Detection, Document

PDF_MAGIC = b"%PDF-"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
JPEG_MAGIC = b"\xff\xd8\xff"

_SKIP_LABELS = {"page_header", "page_footer"}
_ASSET_LABELS = {
    "table": "table",
    "picture": "image",
    "formula": "formula",
}
_KIND_BY_LABEL = {
    "section_header": "heading",
    "title": "heading",
    "text": "paragraph",
    "caption": "paragraph",
    "list_item": "list",
    "code": "code",
}
_BLOCK_TYPES = {"heading", "paragraph", "list", "code", "image", "table", "formula"}
_ASSET_TYPES = {"image", "table", "formula"}
_ASSET_PATH_RE = re.compile(r"^assets/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$")
_GRID_RE = re.compile(r"^[A-Z]+[1-9][0-9]*(:[A-Z]+[1-9][0-9]*)?$")


def _normalized_bbox(bbox, width: float, height: float) -> list[float]:
    x1 = max(0.0, min(1.0, bbox.l / width))
    x2 = max(0.0, min(1.0, bbox.r / width))
    y1 = max(0.0, min(1.0, (height - bbox.t) / height))
    y2 = max(0.0, min(1.0, (height - bbox.b) / height))
    return [round(x1, 6), round(y1, 6), round(x2, 6), round(y2, 6)]


class DocumentParsingSkills:
    """D 侧解析能力的当前版本。

    支持数字 PDF、扫描 PDF、图片、表格/图片/公式资产、OCR 置信度，
    以及 block 组装、硬校验和基础质量自评。
    """

    def __init__(self) -> None:
        self._converters: dict[bool, DocumentConverter] = {}
        self._rapidocr: RapidOCR | None = None

    def _get_converter(self, ocr: bool) -> DocumentConverter:
        if ocr not in self._converters:
            options = PdfPipelineOptions(
                do_ocr=ocr,
                do_table_structure=True,
                generate_page_images=True,
            )
            options.layout_options = LayoutObjectDetectionOptions.from_preset(
                "layout_heron_default"
            )

            if ocr:
                model_dir = Path(rapidocr.__file__).resolve().parent / "models"
                options.ocr_options = RapidOcrOptions(
                    backend="onnxruntime",
                    lang=["ch"],
                    det_model_path=str(model_dir / "PP-OCRv6_det_small.onnx"),
                    rec_model_path=str(model_dir / "PP-OCRv6_rec_small.onnx"),
                    cls_model_path=str(
                        model_dir / "ch_ppocr_mobile_v2.0_cls_mobile.onnx"
                    ),
                )

            format_options = {
                InputFormat.PDF: PdfFormatOption(pipeline_options=options),
            }
            if ocr:
                format_options[InputFormat.IMAGE] = ImageFormatOption(
                    pipeline_options=options
                )

            self._converters[ocr] = DocumentConverter(
                format_options=format_options
            )
        return self._converters[ocr]

    def _get_rapidocr(self) -> RapidOCR:
        if self._rapidocr is None:
            self._rapidocr = RapidOCR()
        return self._rapidocr

    def _page_confidences(self, source: Path, pages: list[int]) -> dict[int, float]:
        try:
            with source.open("rb") as stream:
                head = stream.read(8)

            engine = self._get_rapidocr()
            scores_by_page: dict[int, float] = {}

            if head.startswith(PNG_MAGIC) or head.startswith(JPEG_MAGIC):
                with Image.open(source) as image:
                    result = engine(image.convert("RGB"))
                scores = getattr(result, "scores", None) or ()
                if scores:
                    scores_by_page[1] = sum(float(score) for score in scores) / len(scores)
                return scores_by_page

            pdf = pdfium.PdfDocument(str(source))
            try:
                for page_no in pages:
                    if page_no < 1 or page_no > len(pdf):
                        continue
                    page = pdf[page_no - 1]
                    image = page.render(scale=2).to_pil()
                    result = engine(image)
                    scores = getattr(result, "scores", None) or ()
                    if scores:
                        scores_by_page[page_no] = sum(
                            float(score) for score in scores
                        ) / len(scores)
            finally:
                pdf.close()

            return scores_by_page
        except Exception:
            return {}

    def probe(self, stream: BinaryIO) -> Detection:
        data = stream.read()

        if data.startswith(PDF_MAGIC):
            pdf = pdfium.PdfDocument(data)
            try:
                page_count = len(pdf)
                if page_count == 0:
                    raise ValueError("empty PDF")

                routes: list[str] = []
                for index in range(page_count):
                    page = pdf[index]
                    textpage = page.get_textpage()
                    text = textpage.get_text_range().strip()
                    routes.append("TEXT" if text else "OCR")

                if all(route == "TEXT" for route in routes):
                    route = "TEXT"
                elif all(route == "OCR" for route in routes):
                    route = "OCR"
                else:
                    route = "MIXED"

                return Detection(
                    format_code="PDF",
                    route_code=route,
                    page_routes=routes,
                    actions=set(),
                )
            finally:
                pdf.close()

        if data.startswith(PNG_MAGIC) or data.startswith(JPEG_MAGIC):
            return Detection(
                format_code="IMAGE",
                route_code="OCR",
                page_routes=["OCR"],
                actions=set(),
            )

        raise ValueError("unsupported format")

    def parse_once(self, source: Path, batch: Batch) -> BatchResult:
        if batch.route not in {"TEXT", "OCR"}:
            raise NotImplementedError(
                f"parse_once supports TEXT and OCR, got {batch.route}"
            )

        ocr = batch.route == "OCR"
        pages = list(batch.pages)
        if not pages:
            raise ValueError("parse_once requires a non-empty page list")

        result = self._get_converter(ocr).convert(
            source,
            page_range=(min(pages), max(pages)),
        )
        document = result.document
        page_confidences = self._page_confidences(source, pages) if ocr else {}

        parts_by_page: dict[int, dict] = {}
        for page_no in pages:
            page = document.pages.get(page_no)
            if page is None:
                raise ValueError(f"page {page_no} is missing from conversion")
            parts_by_page[page_no] = {
                "page_no": page_no,
                "width": float(page.size.width),
                "height": float(page.size.height),
                "items": [],
            }

        for item, _level in document.iterate_items():
            label = str(getattr(item, "label", "")).lower()
            if label in _SKIP_LABELS:
                continue

            anchors = []
            for part_no, provenance in enumerate(
                getattr(item, "prov", None) or [], start=1
            ):
                page_no = int(provenance.page_no)
                page_part = parts_by_page.get(page_no)
                if page_part is None:
                    continue
                anchors.append(
                    {
                        "part_no": part_no,
                        "kind": "PAGE",
                        "page_no": page_no,
                        "bbox": _normalized_bbox(
                            provenance.bbox,
                            page_part["width"],
                            page_part["height"],
                        ),
                    }
                )

            if not anchors:
                continue

            asset_payload = None
            if label in _ASSET_LABELS:
                kind = _ASSET_LABELS[label]
                asset_type_cn = {
                    "table": "表格",
                    "image": "图片",
                    "formula": "公式",
                }[kind]
                caption = f"第 {anchors[0]['page_no']} 页{asset_type_cn}"
                extension = "png"
                mime_type = "image/png"

                if kind == "table":
                    try:
                        frame = item.export_to_dataframe(document)
                        if frame.empty or frame.shape[0] == 0 or frame.shape[1] == 0:
                            raise ValueError("empty table structure")
                        data = frame.to_csv(index=False).encode("utf-8")
                        extension = "csv"
                        mime_type = "text/csv"
                    except Exception:
                        image = item.get_image(document)
                        if image is None:
                            continue
                        buffer = io.BytesIO()
                        image.save(buffer, format="PNG")
                        data = buffer.getvalue()
                else:
                    image = item.get_image(document)
                    if image is None:
                        continue
                    buffer = io.BytesIO()
                    image.save(buffer, format="PNG")
                    data = buffer.getvalue()

                asset_payload = {
                    "data": data,
                    "mime_type": mime_type,
                    "extension": extension,
                    "caption": caption,
                    "confidence": 0.9,
                }
                text = ""
                confidence = 0.9
                heading_level = None
            else:
                kind = _KIND_BY_LABEL.get(label)
                if kind is None:
                    continue
                text = str(getattr(item, "text", "")).strip()
                if not text:
                    continue
                heading_level = None
                if kind == "heading":
                    heading_level = int(getattr(item, "level", 1) or 1)
                confidence = (
                    page_confidences.get(anchors[0]["page_no"]) if ocr else 1.0
                )

            page_part = parts_by_page[anchors[0]["page_no"]]
            record = {
                "kind": kind,
                "text": text,
                "level": heading_level,
                "confidence": confidence,
                "anchors": [dict(anchor) for anchor in anchors],
            }
            if asset_payload is not None:
                record["asset"] = asset_payload
            page_part["items"].append(record)

        parts = [
            {
                **parts_by_page[page_no],
                "items": [
                    {
                        **item,
                        "anchors": [
                            dict(anchor, part_no=part_no)
                            for part_no, anchor in enumerate(
                                item["anchors"], start=1
                            )
                        ],
                    }
                    for item in parts_by_page[page_no]["items"]
                ],
            }
            for page_no in pages
        ]

        return BatchResult(
            parts=parts,
            units=tuple(str(page_no) for page_no in pages),
            used_ocr=ocr,
        )

    def assemble(self, results: list[BatchResult], directory: Path) -> Document:
        blocks: list[dict] = []
        assets: list[dict] = []
        block_units: dict[int, tuple[str, ...]] = {}
        heading_stack: list[tuple[int, int]] = []
        (directory / "assets").mkdir(parents=True, exist_ok=True)

        for result in results:
            for part in result.parts:
                page_no = int(part["page_no"])
                for item in part.get("items", []):
                    block_no = len(blocks) + 1
                    kind = item["kind"]

                    parent_no = None
                    heading_level = None
                    if kind == "heading":
                        heading_level = max(1, int(item.get("level") or 1))
                        while heading_stack and heading_stack[-1][0] >= heading_level:
                            heading_stack.pop()
                        if heading_stack:
                            parent_no = heading_stack[-1][1]
                        heading_stack.append((heading_level, block_no))
                    elif heading_stack:
                        parent_no = heading_stack[-1][1]

                    text = item["text"]
                    if kind in _ASSET_TYPES:
                        payload = item.get("asset")
                        if not payload or not payload.get("data"):
                            raise ValueError(f"asset payload missing for block {block_no}")
                        extension = payload.get("extension", "png")
                        relative_path = f"assets/{block_no}.{extension}"
                        (directory / relative_path).write_bytes(payload["data"])
                        assets.append(
                            {
                                "block_no": block_no,
                                "asset_type": kind.upper(),
                                "path": relative_path,
                                "mime_type": payload.get("mime_type", "image/png"),
                                "caption": payload.get("caption", f"第 {page_no} 页资产"),
                                "confidence": payload.get("confidence", 0.9),
                            }
                        )
                        text = f"[[asset:{block_no}]]"

                    anchors = [dict(anchor) for anchor in item.get("anchors", [])]
                    unit_pages = sorted(
                        {
                            str(anchor["page_no"])
                            for anchor in anchors
                            if anchor.get("kind") == "PAGE"
                        }
                    )
                    block_units[block_no] = tuple(unit_pages) or (str(page_no),)
                    blocks.append(
                        {
                            "block_no": block_no,
                            "read_order": block_no,
                            "type": kind,
                            "parent_no": parent_no,
                            "heading_level": heading_level,
                            "text": text,
                            "confidence": item.get("confidence"),
                            "anchors": anchors,
                        }
                    )

        if not blocks:
            raise ValueError("no blocks assembled")

        return Document(blocks=blocks, assets=assets, block_units=block_units)

    def validate(self, document: Document) -> bool:
        try:
            blocks = document.blocks
            if not blocks:
                return False

            headings: dict[int, int] = {}
            seen_blocks: set[int] = set()

            for order, block in enumerate(blocks, start=1):
                block_no = block.get("block_no")
                if (
                    not isinstance(block_no, int)
                    or block_no < 1
                    or block_no in seen_blocks
                ):
                    return False
                if block.get("read_order") != order:
                    return False

                block_type = block.get("type")
                if block_type not in _BLOCK_TYPES:
                    return False
                if not isinstance(block.get("text"), str):
                    return False

                confidence = block.get("confidence")
                if confidence is not None:
                    if not isinstance(confidence, (int, float)):
                        return False
                    if not 0 <= float(confidence) <= 1:
                        return False

                heading_level = block.get("heading_level")
                if block_type == "heading":
                    if not isinstance(heading_level, int):
                        return False
                    if not 1 <= heading_level <= 6:
                        return False
                elif heading_level is not None:
                    return False

                parent_no = block.get("parent_no")
                if parent_no is not None:
                    if not isinstance(parent_no, int) or parent_no not in headings:
                        return False
                    if block_type == "heading" and headings[parent_no] >= heading_level:
                        return False

                anchors = block.get("anchors")
                if not isinstance(anchors, list) or not anchors:
                    return False
                for part_no, anchor in enumerate(anchors, start=1):
                    if not isinstance(anchor, dict):
                        return False
                    if anchor.get("part_no") != part_no:
                        return False
                    kind = anchor.get("kind")
                    if kind == "PAGE":
                        page_no = anchor.get("page_no")
                        bbox = anchor.get("bbox")
                        if not isinstance(page_no, int) or page_no < 1:
                            return False
                        if not isinstance(bbox, list) or len(bbox) != 4:
                            return False
                        try:
                            x1, y1, x2, y2 = (float(value) for value in bbox)
                        except (TypeError, ValueError):
                            return False
                        if not (0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1):
                            return False
                    elif kind == "GRID":
                        cell_range = anchor.get("cell_range")
                        if not isinstance(cell_range, str):
                            return False
                        if not _GRID_RE.fullmatch(cell_range):
                            return False
                    elif kind == "NODE":
                        node_path = anchor.get("node_path")
                        if not isinstance(node_path, str) or not node_path:
                            return False
                    else:
                        return False

                if block_type == "heading":
                    headings[block_no] = heading_level
                seen_blocks.add(block_no)

            assets = document.assets
            asset_by_block: dict[int, dict] = {}
            asset_paths: set[str] = set()

            for asset in assets:
                block_no = asset.get("block_no")
                if (
                    not isinstance(block_no, int)
                    or block_no not in seen_blocks
                    or block_no in asset_by_block
                ):
                    return False
                if asset.get("asset_type") not in {"IMAGE", "TABLE", "FORMULA"}:
                    return False

                path = asset.get("path")
                if not isinstance(path, str) or not _ASSET_PATH_RE.fullmatch(path):
                    return False
                if path in asset_paths:
                    return False
                asset_paths.add(path)

                if not isinstance(asset.get("mime_type"), str):
                    return False
                if not isinstance(asset.get("caption"), str):
                    return False
                confidence = asset.get("confidence")
                if not isinstance(confidence, (int, float)):
                    return False
                if not 0 <= float(confidence) <= 1:
                    return False

                asset_by_block[block_no] = asset

            asset_blocks: set[int] = set()
            for block in blocks:
                block_no = block["block_no"]
                block_type = block["type"]
                if block_type in _ASSET_TYPES:
                    asset = asset_by_block.get(block_no)
                    if asset is None:
                        return False
                    if asset["asset_type"] != block_type.upper():
                        return False
                    if block["text"] != f"[[asset:{block_no}]]":
                        return False
                    asset_blocks.add(block_no)
                elif "[[asset:" in block["text"]:
                    return False

            if set(asset_by_block) != asset_blocks:
                return False

            return True
        except (KeyError, TypeError, ValueError):
            return False

    def assess(self, document: Document) -> dict:
        valid = self.validate(document)
        checked = len(document.blocks)
        warned_blocks: set[int] = set()
        issues: list[dict] = []

        for block in document.blocks:
            confidence = block.get("confidence")
            if confidence is None:
                continue
            try:
                value = float(confidence)
            except (TypeError, ValueError):
                continue
            if value < 0.80 and block.get("anchors"):
                block_no = block["block_no"]
                warned_blocks.add(block_no)
                issues.append(
                    {
                        "issue_no": len(issues) + 1,
                        "block_no": block_no,
                        "part_no": 1,
                        "rule_code": "LOW_OCR",
                        "severity": "WARN",
                        "reason": f"块置信度 {value:.2f}，低于 0.80",
                    }
                )

        warned = len(warned_blocks)
        quality_score = (
            0.0
            if checked == 0
            else max(0.0, min(1.0, (checked - warned) / checked))
        )

        return {
            "quality_score": round(quality_score, 4),
            "unit": "block",
            "checked": checked,
            "warned": warned,
            "rule_ver": "1",
            "checks": {
                "schema": valid,
                "anchors": valid,
                "links": valid,
            },
            "issues": issues,
        }
