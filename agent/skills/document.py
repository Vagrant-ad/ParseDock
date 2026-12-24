from __future__ import annotations

import atexit
import base64
import csv
import io
import logging
import math
import mimetypes
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unicodedata
import zipfile
from collections import OrderedDict
from pathlib import Path
from typing import Any, BinaryIO

LOGGER = logging.getLogger(__name__)

# 避免 Windows 下 huggingface_hub 的 xet 传输在无代理/弱网环境挂起
os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

import pypdfium2 as pdfium
import rapidocr
from PIL import Image, ImageFilter, ImageOps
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

from skills.docx_pdf_align import align_docx_items_to_pdf
from workflow.skills import Batch, BatchResult, Detection, Document, UnsupportedFormatError

PDF_MAGIC = b"%PDF-"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
JPEG_MAGIC = b"\xff\xd8\xff"
BMP_MAGIC = b"BM"
TIFF_MAGICS = (b"II*\x00", b"MM\x00*")
OLE_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
ZIP_MAGICS = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08")
_IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".bmp", ".tif", ".tiff", ".webp"}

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
_NATIVE_FORMAT_BY_SUFFIX = {
    ".txt": "TXT",
    ".md": "MD",
    ".markdown": "MD",
    ".csv": "CSV",
    ".docx": "DOCX",
    ".html": "HTML",
    ".htm": "HTML",
    ".xlsx": "XLSX",
    ".doc": "DOC",
    ".xls": "XLS",
    ".ppt": "PPT",
}


_CJK_CHAR_CLASS = r"\u4e00-\u9fff，。；：？！、（）《》【】“”‘’"
_CJK_INTER_SPACE_RE = re.compile(
    rf"(?<=[{_CJK_CHAR_CLASS}])\s+(?=[{_CJK_CHAR_CLASS}])"
)
_CJK_PUNCT_SPACE_RE = re.compile(
    r"(?<=[0-9A-Za-z\u4e00-\u9fff])\s+(?=[，。；：？！、）《》】”’])"
)
_SENTENCE_END_CHARS = set("。！？.!?;；:：")
_CONTINUATION_TABLE_RE = re.compile(r"续表|（续）|\(续\)|continued", re.IGNORECASE)
_TXT_SECTION_RE = re.compile(r"^[一二三四五六七八九十百零〇]+、")
_PAGE_BODY_HEADING_RE = re.compile(r"^第\s*\d+\s*页\s*正文$")
_CJK_DOUBLE_QUOTE_RE = re.compile(r'"([^"\n]*[\u4e00-\u9fff][^"\n]*)"')


def _clean_cjk_spacing(text: str) -> str:
    cleaned = _CJK_INTER_SPACE_RE.sub("", text.strip())
    cleaned = _CJK_PUNCT_SPACE_RE.sub("", cleaned)
    return cleaned


def _normalize_pdf_line(text: str) -> str:
    return re.sub(r"\s+", "", text)


def _pdf_text_lines(source: Path, pages: tuple[int, ...]) -> dict[int, list[str]]:
    document = pdfium.PdfDocument(str(source))
    try:
        result: dict[int, list[str]] = {}
        for page_no in pages:
            page = document[page_no - 1]
            result[page_no] = [
                line.strip()
                for line in page.get_textpage().get_text_range().splitlines()
                if line.strip()
            ]
        return result
    finally:
        document.close()


def _find_pdf_line_sequence(
    lines: list[str], target: str
) -> list[str] | None:
    for start in range(len(lines)):
        accumulated = ""
        for end in range(start, len(lines)):
            accumulated += _normalize_pdf_line(lines[end])
            if not accumulated or not target.startswith(accumulated):
                break
            if accumulated == target:
                return lines[start : end + 1]
    return None


def _merge_pdf_fragments(prev: dict, curr: dict) -> dict:
    prev_anchor = prev["anchors"][0]
    curr_anchor = curr["anchors"][0]
    ax1, ay1, ax2, ay2 = prev_anchor["bbox"]
    bx1, by1, bx2, by2 = curr_anchor["bbox"]
    anchor = dict(
        prev_anchor,
        bbox=[
            round(min(ax1, bx1), 6),
            round(min(ay1, by1), 6),
            round(max(ax2, bx2), 6),
            round(max(ay2, by2), 6),
        ],
    )
    prev_conf = prev.get("confidence")
    curr_conf = curr.get("confidence")
    confidence = (
        round((float(prev_conf) + float(curr_conf)) / 2.0, 4)
        if prev_conf is not None and curr_conf is not None
        else (prev_conf if prev_conf is not None else curr_conf)
    )
    return {
        **prev,
        "kind": "paragraph",
        "level": None,
        "text": _join_inline_text(prev["text"], curr["text"]),
        "confidence": confidence,
        "anchors": [anchor],
    }


def _repair_pdf_text_items(items: list[dict], lines: list[str]) -> list[dict]:
    """用 PDF 文本行修正 Docling 的段落合并/拆分偏差。"""
    for index, item in enumerate(items):
        if (
            item.get("kind") not in {"heading", "paragraph"}
            or "asset" in item
            or len(item.get("anchors") or []) != 1
        ):
            continue
        source_text = item["text"].strip()
        if not source_text or len(source_text) > 6:
            continue
        if _PAGE_BODY_HEADING_RE.match(source_text):
            continue
        for line in lines:
            candidate = line.strip()
            if not candidate.startswith(source_text):
                continue
            suffix = candidate[len(source_text) :].strip()
            if not suffix or len(suffix) > 8:
                continue
            items[index] = {
                **item,
                "text": _join_inline_text(source_text, suffix),
                "_pdf_fragment": True,
            }
            break

    merged: list[dict] = []
    index = 0
    while index < len(items):
        current = items[index]
        if (
            index + 1 < len(items)
            and current.get("_pdf_fragment")
            and items[index + 1].get("kind") == "paragraph"
            and "asset" not in items[index + 1]
            and len(items[index + 1].get("anchors") or []) == 1
            and items[index + 1]["text"].startswith(
                tuple("的了是在和与及等中为对把被从到以而或但可能则即")
            )
        ):
            merged.append(_merge_pdf_fragments(current, items[index + 1]))
            index += 2
            continue
        merged.append(current)
        index += 1

    result: list[dict] = []
    for item in merged:
        if (
            item.get("kind") != "paragraph"
            or "asset" in item
            or len(item.get("anchors") or []) != 1
        ):
            result.append(item)
            continue
        target = _normalize_pdf_line(item["text"])
        sequence = _find_pdf_line_sequence(lines, target) if target else None
        if (
            sequence
            and len(sequence) >= 2
            and all(
                line.strip()[-1] in "。！？.!?" and len(_normalize_pdf_line(line)) >= 4
                for line in sequence
                if line.strip()
            )
            and all(line.strip() for line in sequence)
        ):
            anchor = item["anchors"][0]
            for line in sequence:
                result.append(
                    {
                        **item,
                        "kind": "paragraph",
                        "level": None,
                        "text": line.strip(),
                        "anchors": [dict(anchor)],
                    }
                )
            continue
        result.append(item)
    return result


def _prepare_page_items(
    items: list[dict], lines: list[str] | None
) -> list[dict]:
    merged = _merge_page_text_items(items)
    if lines is None:
        return merged
    return _repair_pdf_text_items(merged, lines)


def _restore_cjk_quotes(text: str) -> str:
    return _CJK_DOUBLE_QUOTE_RE.sub(lambda match: f"“{match.group(1)}”", text)


def _clean_ocr_heading(text: str) -> str:
    cleaned = re.sub(
        r"\s*[（(]\s*第\s*([^）)\s]+?)\s*[）)]\s*页\s*[）)]",
        r"（第\1页）",
        text,
    )
    return re.sub(r"[\s:：]+$", "", cleaned)


def _is_cjk(char: str) -> bool:
    code = ord(char)
    return 0x4E00 <= code <= 0x9FFF or char in "，。；：？！、（）《》【】“”‘’"


def _join_inline_text(left: str, right: str) -> str:
    left = left.rstrip()
    right = right.lstrip()
    if not left:
        return _clean_cjk_spacing(right)
    if not right:
        return _clean_cjk_spacing(left)
    last_ch, first_ch = left[-1], right[0]
    if _is_cjk(last_ch) and _is_cjk(first_ch):
        return _clean_cjk_spacing(left + right)
    if first_ch in "，。；：？！、）《》】”’.,;:!?)]":
        return _clean_cjk_spacing(left + right)
    if last_ch in "（《【“‘([":
        return _clean_cjk_spacing(left + right)
    return _clean_cjk_spacing(f"{left} {right}")


def _merge_page_text_items(items: list[dict]) -> list[dict]:
    """合并同一页内被字体切换拆开的同行片段，以及未收尾的折行续段"""
    if len(items) < 2:
        return items

    def is_single_page_text(item: dict) -> bool:
        return (
            item.get("kind") in {"paragraph", "heading"}
            and "asset" not in item
            and len(item.get("anchors") or []) == 1
            and item["anchors"][0].get("kind") == "PAGE"
        )

    def combine(prev: dict, curr: dict) -> dict:
        ax1, ay1, ax2, ay2 = prev["anchors"][0]["bbox"]
        bx1, by1, bx2, by2 = curr["anchors"][0]["bbox"]
        merged_bbox = [
            round(min(ax1, bx1), 6),
            round(min(ay1, by1), 6),
            round(max(ax2, bx2), 6),
            round(max(ay2, by2), 6),
        ]
        prev_conf = prev.get("confidence")
        curr_conf = curr.get("confidence")
        if prev_conf is not None and curr_conf is not None:
            conf = round((float(prev_conf) + float(curr_conf)) / 2.0, 4)
        else:
            conf = prev_conf if prev_conf is not None else curr_conf
        kind = "paragraph" if ("paragraph" in (prev["kind"], curr["kind"])) else prev["kind"]
        level = None if kind == "paragraph" else prev.get("level")
        return {
            **prev,
            "kind": kind,
            "level": level,
            "text": _join_inline_text(prev["text"], curr["text"]),
            "confidence": conf,
            "anchors": [{**prev["anchors"][0], "bbox": merged_bbox}],
        }

    # Pass A: 同行内联片段合并（含“前半行 + 行内数字/英文 + 折行后半段”）
    inline_merged: list[dict] = []
    for curr in items:
        if inline_merged and is_single_page_text(inline_merged[-1]) and is_single_page_text(curr):
            prev = inline_merged[-1]
            pa = prev["anchors"][0]
            ca = curr["anchors"][0]
            if pa["page_no"] == ca["page_no"]:
                ax1, ay1, ax2, ay2 = pa["bbox"]
                bx1, by1, bx2, by2 = ca["bbox"]
                h_a = max(1e-6, ay2 - ay1)
                h_b = max(1e-6, by2 - by1)
                overlap = min(ay2, by2) - max(ay1, by1)
                same_line_right = (
                    overlap / min(h_a, h_b) >= 0.45
                    and bx1 >= ax2 - 0.025
                    and bx1 - ax2 <= 0.06
                )
                justified_inline = (
                    abs(ay1 - by1) <= 0.005
                    and abs(ay2 - by2) <= 0.005
                    and bx1 >= ax2 - 0.025
                    and len(curr["text"]) <= 8
                    and bool(prev["text"])
                    and prev["text"][-1] not in _SENTENCE_END_CHARS
                )
                wrapped_tail = (
                    abs(by1 - ay1) <= 0.015
                    and by2 > ay2 + 0.008
                    and bx1 <= ax1 + 0.03
                    and bool(prev["text"])
                    and prev["text"][-1] not in _SENTENCE_END_CHARS
                )
                if same_line_right or justified_inline or wrapped_tail:
                    inline_merged[-1] = combine(prev, curr)
                    continue
        inline_merged.append(curr)

    # Pass B: 同栏折行续段合并（上段到达行宽且未以句末标点收尾，紧贴下段）
    merged: list[dict] = []
    for curr in inline_merged:
        if (
            merged
            and merged[-1].get("kind") == "paragraph"
            and curr.get("kind") == "paragraph"
            and is_single_page_text(merged[-1])
            and is_single_page_text(curr)
        ):
            prev = merged[-1]
            pa = prev["anchors"][0]
            ca = curr["anchors"][0]
            if pa["page_no"] == ca["page_no"]:
                ax1, ay1, ax2, ay2 = pa["bbox"]
                bx1, by1, bx2, by2 = ca["bbox"]
                v_gap = by1 - ay2
                if (
                    bool(prev["text"])
                    and prev["text"][-1] not in _SENTENCE_END_CHARS
                    and (ax2 - ax1) >= 0.35
                    and -0.005 <= v_gap <= 0.028
                    and abs(bx1 - ax1) <= 0.05
                    and bx1 < ax2
                ):
                    merged[-1] = combine(prev, curr)
                    continue
        merged.append(curr)
    return merged


def _page_image_quality_warning(pil_image: Image.Image) -> str | None:
    """检测扫描页图像退化（噪点背景、严重模糊或明显倾斜）"""
    try:
        import cv2
        import numpy as np

        gray = np.array(pil_image.convert("L"))
        if gray.size == 0:
            return None
        bg = gray[gray >= np.percentile(gray, 50)]
        bg_std = float(bg.std()) if bg.size else 0.0
        lap_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())

        _, bw = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (25, 3))
        closed = cv2.morphologyEx(bw, cv2.MORPH_CLOSE, kernel)
        contours, _ = cv2.findContours(
            closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
        )
        angles: list[float] = []
        for contour in contours:
            if cv2.contourArea(contour) < 300:
                continue
            rect = cv2.minAreaRect(contour)
            (rw, rh), angle = rect[1], rect[2]
            if rw < rh:
                angle -= 90.0
            if angle < -45.0:
                angle += 90.0
            elif angle > 45.0:
                angle -= 90.0
            if abs(angle) < 25.0:
                angles.append(angle)
        skew = abs(float(np.median(angles))) if angles else 0.0

        reasons: list[str] = []
        if bg_std >= 2.5:
            reasons.append(f"背景噪点偏高（std={bg_std:.1f}）")
        if lap_var < 60.0:
            reasons.append(f"页面清晰度偏低（var={lap_var:.1f}）")
        if skew >= 1.5:
            reasons.append(f"页面倾斜明显（{skew:.1f}°）")
        if reasons:
            return "扫描页图像质量偏低：" + "、".join(reasons)
        return None
    except Exception:
        return None


def _normalized_bbox(bbox, width: float, height: float) -> list[float]:
    x1 = max(0.0, min(1.0, bbox.l / width))
    x2 = max(0.0, min(1.0, bbox.r / width))
    y1 = max(0.0, min(1.0, (height - bbox.t) / height))
    y2 = max(0.0, min(1.0, (height - bbox.b) / height))
    return [round(x1, 6), round(y1, 6), round(x2, 6), round(y2, 6)]


def _detect_image_format(data: bytes) -> tuple[str, str] | None:
    if data.startswith(PNG_MAGIC):
        return "PNG", ".png"
    if data.startswith(JPEG_MAGIC):
        return "JPEG", ".jpg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP", ".webp"
    if data.startswith(BMP_MAGIC):
        return "BMP", ".bmp"
    if data.startswith(TIFF_MAGICS):
        return "TIFF", ".tiff"
    return None


def _sniff_ooxml_suffix(data: bytes) -> str | None:
    if not data.startswith(ZIP_MAGICS):
        return None
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = {name.lower() for name in archive.namelist()}
    except zipfile.BadZipFile:
        return None
    if "word/document.xml" in names:
        return ".docx"
    if "xl/workbook.xml" in names:
        return ".xlsx"
    if "ppt/presentation.xml" in names:
        return ".pptx"
    return None


def _sniff_ole_suffix(data: bytes, hint_suffix: str = "") -> str | None:
    if not data.startswith(OLE_MAGIC):
        return None
    if hint_suffix in {".doc", ".xls", ".ppt"}:
        return hint_suffix
    try:
        import olefile

        with olefile.OleFileIO(io.BytesIO(data)) as ole:
            streams = {"/".join(entry) for entry in ole.listdir()}
    except Exception:
        return None
    if "WordDocument" in streams:
        return ".doc"
    if "Workbook" in streams or "Book" in streams:
        return ".xls"
    if "PowerPoint Document" in streams:
        return ".ppt"
    return None


def _sniff_text_suffix(data: bytes) -> str | None:
    if not data or b"\x00" in data[:65536]:
        return None
    text = None
    for encoding in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            text = data[:65536].decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    if text is None:
        return None
    head = text.lstrip()[:1024].lower()
    if head.startswith(("<!doctype html", "<html")) or re.search(
        r"<(html|head|body|table|div|p|h[1-6])\b", head
    ):
        return ".html"
    return ".txt"


def _encode_preview_png(image: Image.Image, max_width: int = 1600) -> bytes:
    preview = image.convert("RGB") if image.mode not in {"RGB", "RGBA"} else image
    if preview.width > max_width:
        ratio = max_width / float(preview.width)
        preview = preview.resize(
            (max_width, max(1, int(round(preview.height * ratio)))),
            Image.Resampling.LANCZOS,
        )
    buffer = io.BytesIO()
    preview.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def _box_overlap(
    anchor_box: list[float],
    span_box: tuple[float, float, float, float],
) -> tuple[float, float, bool]:
    ax1, ay1, ax2, ay2 = anchor_box
    sx1, sy1, sx2, sy2 = span_box
    ix1 = max(ax1, sx1)
    iy1 = max(ay1, sy1)
    ix2 = min(ax2, sx2)
    iy2 = min(ay2, sy2)
    if ix2 <= ix1 or iy2 <= iy1:
        return 0.0, 0.0, False
    inter = (ix2 - ix1) * (iy2 - iy1)
    span_area = max(1e-9, (sx2 - sx1) * (sy2 - sy1))
    anchor_area = max(1e-9, (ax2 - ax1) * (ay2 - ay1))
    iou = inter / max(1e-9, span_area + anchor_area - inter)
    cx = (sx1 + sx2) * 0.5
    cy = (sy1 + sy2) * 0.5
    center_inside = ax1 <= cx <= ax2 and ay1 <= cy <= ay2
    return inter / span_area, iou, center_inside


def _block_ocr_confidence(
    anchors: list[dict],
    page_spans: dict[int, list[tuple[float, float, float, float, float]]],
    page_confidences: dict[int, float],
) -> float | None:
    matched: list[float] = []
    fallback_pages: list[int] = []
    for anchor in anchors:
        if anchor.get("kind") != "PAGE":
            continue
        page_no = anchor.get("page_no")
        bbox = anchor.get("bbox")
        if not isinstance(page_no, int) or not isinstance(bbox, list) or len(bbox) != 4:
            continue
        fallback_pages.append(page_no)
        for sx1, sy1, sx2, sy2, score in page_spans.get(page_no, ()):
            coverage, iou, center_inside = _box_overlap(bbox, (sx1, sy1, sx2, sy2))
            if coverage >= 0.3 or iou >= 0.05 or center_inside:
                matched.append(score)
    if matched:
        value = sum(matched) / len(matched)
        return round(max(0.0, min(1.0, value)), 4)
    fallback_scores = [
        page_confidences[page_no]
        for page_no in fallback_pages
        if page_no in page_confidences
    ]
    if fallback_scores:
        value = sum(fallback_scores) / len(fallback_scores)
        return round(max(0.0, min(1.0, value)), 4)
    return None


# Windows Symbol 字体私用区（U+F020..U+F0FF，Adobe Symbol Encoding + 0xF000）到标准 Unicode 映射
_SYMBOL_PUA_TABLE = str.maketrans(
    {
        0xF022: "\u2200",  # ∀
        0xF024: "\u2203",  # ∃
        0xF027: "\u220b",  # ∋
        0xF02A: "\u2217",  # ∗
        0xF02D: "\u2212",  # −
        0xF040: "\u2245",  # ≅
        0xF041: "\u0391",  # Α
        0xF042: "\u0392",  # Β
        0xF043: "\u03a7",  # Χ
        0xF044: "\u0394",  # Δ
        0xF045: "\u0395",  # Ε
        0xF046: "\u03a6",  # Φ
        0xF047: "\u0393",  # Γ
        0xF048: "\u0397",  # Η
        0xF049: "\u0399",  # Ι
        0xF04A: "\u03d1",  # ϑ
        0xF04B: "\u039a",  # Κ
        0xF04C: "\u039b",  # Λ
        0xF04D: "\u039c",  # Μ
        0xF04E: "\u039d",  # Ν
        0xF04F: "\u039f",  # Ο
        0xF050: "\u03a0",  # Π
        0xF051: "\u0398",  # Θ
        0xF052: "\u03a1",  # Ρ
        0xF053: "\u03a3",  # Σ
        0xF054: "\u03a4",  # Τ
        0xF055: "\u03a5",  # Υ
        0xF056: "\u03c2",  # ς
        0xF057: "\u03a9",  # Ω
        0xF058: "\u039e",  # Ξ
        0xF059: "\u03a8",  # Ψ
        0xF05A: "\u0396",  # Ζ
        0xF05C: "\u2234",  # ∴
        0xF05E: "\u22a5",  # ⊥
        0xF061: "\u03b1",  # α
        0xF062: "\u03b2",  # β
        0xF063: "\u03c7",  # χ
        0xF064: "\u03b4",  # δ
        0xF065: "\u03b5",  # ε
        0xF066: "\u03c6",  # φ
        0xF067: "\u03b3",  # γ
        0xF068: "\u03b7",  # η
        0xF069: "\u03b9",  # ι
        0xF06A: "\u03d5",  # ϕ
        0xF06B: "\u03ba",  # κ
        0xF06C: "\u03bb",  # λ
        0xF06D: "\u03bc",  # μ
        0xF06E: "\u03bd",  # ν
        0xF06F: "\u03bf",  # ο
        0xF070: "\u03c0",  # π
        0xF071: "\u03b8",  # θ
        0xF072: "\u03c1",  # ρ
        0xF073: "\u03c3",  # σ
        0xF074: "\u03c4",  # τ
        0xF075: "\u03c5",  # υ
        0xF076: "\u03d6",  # ϖ
        0xF077: "\u03c9",  # ω
        0xF078: "\u03be",  # ξ
        0xF079: "\u03c8",  # ψ
        0xF07A: "\u03b6",  # ζ
        0xF07E: "\u223c",  # ∼
        0xF0A3: "\u2264",  # ≤
        0xF0A4: "\u2044",  # ⁄
        0xF0A5: "\u221e",  # ∞
        0xF0A6: "\u0192",  # ƒ
        0xF0AB: "\u2194",  # ↔
        0xF0AC: "\u2190",  # ←
        0xF0AD: "\u2191",  # ↑
        0xF0AE: "\u2192",  # →
        0xF0AF: "\u2193",  # ↓
        0xF0B0: "\u00b0",  # °
        0xF0B1: "\u00b1",  # ±
        0xF0B2: "\u2033",  # ″
        0xF0B3: "\u2265",  # ≥
        0xF0B4: "\u00d7",  # ×
        0xF0B5: "\u221d",  # ∝
        0xF0B6: "\u2202",  # ∂
        0xF0B7: "\u2022",  # •
        0xF0B8: "\u00f7",  # ÷
        0xF0B9: "\u2260",  # ≠
        0xF0BA: "\u2261",  # ≡
        0xF0BB: "\u2248",  # ≈
        0xF0BC: "\u2026",  # …
        0xF0C0: "\u2135",  # ℵ
        0xF0C1: "\u2111",  # ℑ
        0xF0C2: "\u211c",  # ℜ
        0xF0C3: "\u2118",  # ℘
        0xF0C4: "\u2297",  # ⊗
        0xF0C5: "\u2295",  # ⊕
        0xF0C6: "\u2205",  # ∅
        0xF0C7: "\u2229",  # ∩
        0xF0C8: "\u222a",  # ∪
        0xF0C9: "\u2283",  # ⊃
        0xF0CA: "\u2287",  # ⊇
        0xF0CB: "\u2284",  # ⊄
        0xF0CC: "\u2282",  # ⊂
        0xF0CD: "\u2286",  # ⊆
        0xF0CE: "\u2208",  # ∈
        0xF0CF: "\u2209",  # ∉
        0xF0D0: "\u2220",  # ∠
        0xF0D1: "\u2207",  # ∇
        0xF0D5: "\u220f",  # ∏
        0xF0D6: "\u221a",  # √
        0xF0D7: "\u22c5",  # ⋅
        0xF0D8: "\u00ac",  # ¬
        0xF0D9: "\u2227",  # ∧
        0xF0DA: "\u2228",  # ∨
        0xF0DB: "\u21d4",  # ⇔
        0xF0DC: "\u21d0",  # ⇐
        0xF0DD: "\u21d1",  # ⇑
        0xF0DE: "\u21d2",  # ⇒
        0xF0DF: "\u21d3",  # ⇓
        0xF0E0: "\u25ca",  # ◊
        0xF0E1: "\u27e8",  # ⟨
        0xF0E5: "\u2211",  # ∑
        0xF0F1: "\u27e9",  # ⟩
        0xF0F2: "\u222b",  # ∫
    }
)


def _normalize_symbol_pua(text: str) -> str:
    """将 Word/WPS 导出 PDF 中的 Windows Symbol 字体私用区码位还原为标准 Unicode 数学符号"""
    if not text:
        return text
    return text.translate(_SYMBOL_PUA_TABLE)


def _garbled_ratio(text: str) -> float:
    characters = [char for char in text if not char.isspace()]
    if not characters:
        return 0.0
    bad = sum(
        1
        for char in characters
        if char == "\ufffd" or unicodedata.category(char) in {"Cc", "Co", "Cn"}
    )
    return bad / len(characters)


def _convert_legacy_office(
    source: Path, target_suffix: str, *, shapes_dir: Path | None = None
) -> tuple[Path, Path]:
    source = source.resolve()
    temp_dir = Path(tempfile.mkdtemp(prefix="parsedock_legacy_"))
    target = temp_dir / f"{source.stem}{target_suffix}"
    agent_dir = Path(__file__).resolve().parents[1]
    environment = os.environ.copy()
    existing_path = environment.get("PYTHONPATH")
    environment["PYTHONPATH"] = (
        str(agent_dir)
        if not existing_path
        else f"{agent_dir}{os.pathsep}{existing_path}"
    )
    command = [
        sys.executable,
        "-m",
        "skills.legacy_office",
        str(source),
        str(target),
    ]
    if shapes_dir is not None:
        command.append(str(shapes_dir))
    result = subprocess.run(
        command,
        capture_output=True,
        text=True,
        timeout=180,
        check=False,
        env=environment,
    )
    if result.returncode != 0 or not target.is_file():
        shutil.rmtree(temp_dir, ignore_errors=True)
        detail = (result.stderr or result.stdout or "").strip()
        raise RuntimeError(
            f"legacy Office conversion failed: {detail[-500:]}"
        )
    return target, temp_dir


def _dom_path(element) -> str:
    parts: list[str] = []
    node = element
    while node is not None and getattr(node, "name", None):
        name = node.name
        parent = node.parent
        if parent is not None and getattr(parent, "name", None):
            siblings = parent.find_all(name, recursive=False)
            index = siblings.index(node) + 1 if node in siblings else 1
            parts.append(f"{name}[{index}]")
        else:
            parts.append(name)
        node = parent
    return "/".join(reversed(parts))


def _shape_bbox(
    shape,
    width: float,
    height: float,
    scale_x: float = 1.0,
    scale_y: float = 1.0,
    offset_x: float = 0.0,
    offset_y: float = 0.0,
    *,
    allow_degenerate: bool = False,
) -> list[float] | None:
    left = shape.left
    top = shape.top
    shape_width = shape.width
    shape_height = shape.height
    if None in (left, top, shape_width, shape_height):
        return None
    left = float(left) * scale_x + offset_x
    top = float(top) * scale_y + offset_y
    shape_width = float(shape_width) * scale_x
    shape_height = float(shape_height) * scale_y
    raw_x1 = left / width
    raw_x2 = (left + shape_width) / width
    raw_y1 = top / height
    raw_y2 = (top + shape_height) / height
    x1 = max(0.0, min(1.0, min(raw_x1, raw_x2)))
    x2 = max(0.0, min(1.0, max(raw_x1, raw_x2)))
    y1 = max(0.0, min(1.0, min(raw_y1, raw_y2)))
    y2 = max(0.0, min(1.0, max(raw_y1, raw_y2)))
    if allow_degenerate:
        if x1 >= x2:
            x1 = max(0.0, x1 - 0.004)
            x2 = min(1.0, x2 + 0.004)
        if y1 >= y2:
            y1 = max(0.0, y1 - 0.004)
            y2 = min(1.0, y2 + 0.004)
    if x1 >= x2 or y1 >= y2:
        return None
    return [round(x1, 6), round(y1, 6), round(x2, 6), round(y2, 6)]


def _crop_png_region(
    png_bytes: bytes | None, bbox: list[float], pad: float = 0.008
) -> bytes | None:
    if not png_bytes or len(bbox) != 4:
        return None
    try:
        with Image.open(io.BytesIO(png_bytes)) as image:
            img_w, img_h = image.size
            if img_w <= 0 or img_h <= 0:
                return None
            x1 = max(0, int(round((bbox[0] - pad) * img_w)))
            y1 = max(0, int(round((bbox[1] - pad) * img_h)))
            x2 = min(img_w, int(round((bbox[2] + pad) * img_w)))
            y2 = min(img_h, int(round((bbox[3] + pad) * img_h)))
            if x2 - x1 < 4 or y2 - y1 < 4:
                return None
            cropped = image.crop((x1, y1, x2, y2))
            buffer = io.BytesIO()
            cropped.save(buffer, format="PNG")
            return buffer.getvalue()
    except Exception:
        return None


_WEB_SAFE_IMAGE_MIMES = {
    "image/png",
    "image/jpeg",
    "image/webp",
    "image/gif",
}


def _extract_ole_blip_png(
    shape,
    slide_part,
    slide_png: bytes | None,
    bbox: list[float],
    exported_png_path: Path | None = None,
) -> bytes | None:
    """
    OLE 公式/对象出图优先级：
    1. PowerPoint COM 单对象隔离导出 PNG（shape.Export，无遮挡、无字距错位、无比例变形）；
    2. 对象自带位图（PNG/JPEG/WEBP/GIF）无损直取；
    3. 非 Office 环境下回退按 bbox 从高清页图裁切。
    """
    if exported_png_path is not None and exported_png_path.is_file():
        try:
            data = exported_png_path.read_bytes()
            if data.startswith(PNG_MAGIC):
                return data
        except OSError:
            pass

    try:
        rel_ids = shape._element.xpath(
            ".//*[local-name()='blip']/@*[local-name()='embed']"
        )
        for rid in rel_ids:
            related = slide_part.related_part(rid)
            blob = getattr(related, "blob", None)
            if not blob:
                continue
            mime = (
                (getattr(related, "content_type", "") or "")
                .split(";", 1)[0]
                .strip()
                .lower()
            )
            ext = Path(str(getattr(related, "partname", ""))).suffix.lower().lstrip(".")
            if mime in _WEB_SAFE_IMAGE_MIMES and ext in {
                "png",
                "jpg",
                "jpeg",
                "webp",
                "gif",
            }:
                if mime == "image/png":
                    return blob
                with Image.open(io.BytesIO(blob)) as im:
                    buf = io.BytesIO()
                    im.convert(
                        "RGBA" if im.mode in {"RGBA", "LA", "P"} else "RGB"
                    ).save(buf, format="PNG")
                    return buf.getvalue()
    except Exception:
        pass

    return _crop_png_region(slide_png, bbox, pad=0.006)


def _omml_to_latex(node) -> str:
    """将原生 OMML (m:oMath) XML 确定性转换为标准 LaTeX 表达式"""
    local = node.tag.split("}", 1)[-1] if isinstance(node.tag, str) else ""

    def child_named(parent, name: str):
        for ch in parent:
            if isinstance(ch.tag, str) and ch.tag.split("}", 1)[-1] == name:
                return ch
        return None

    def children_named(parent, name: str):
        return [
            ch
            for ch in parent
            if isinstance(ch.tag, str) and ch.tag.split("}", 1)[-1] == name
        ]

    def attr_val(el) -> str | None:
        if el is None:
            return None
        for k, v in el.attrib.items():
            if k.split("}", 1)[-1] == "val":
                return v
        return None

    def join_children(parent) -> str:
        return "".join(_omml_to_latex(ch) for ch in parent)

    if local == "t":
        return node.text or ""
    if local in {"rPr", "ctrlPr", "fPr", "dPr", "naryPr", "radPr", "mPr", "eqArrPr"}:
        return ""
    if local == "f":
        num = child_named(node, "num")
        den = child_named(node, "den")
        return f"\\frac{{{join_children(num) if num is not None else ''}}}{{{join_children(den) if den is not None else ''}}}"
    if local == "sSup":
        e = child_named(node, "e")
        sup = child_named(node, "sup")
        return f"{{{join_children(e) if e is not None else ''}}}^{{{join_children(sup) if sup is not None else ''}}}"
    if local == "sSub":
        e = child_named(node, "e")
        sub = child_named(node, "sub")
        return f"{{{join_children(e) if e is not None else ''}}}_{{{join_children(sub) if sub is not None else ''}}}"
    if local == "sSubSup":
        e = child_named(node, "e")
        sub = child_named(node, "sub")
        sup = child_named(node, "sup")
        return (
            f"{{{join_children(e) if e is not None else ''}}}"
            f"_{{{join_children(sub) if sub is not None else ''}}}"
            f"^{{{join_children(sup) if sup is not None else ''}}}"
        )
    if local == "rad":
        deg = child_named(node, "deg")
        e = child_named(node, "e")
        deg_text = join_children(deg).strip() if deg is not None else ""
        inner = join_children(e) if e is not None else ""
        return f"\\sqrt[{deg_text}]{{{inner}}}" if deg_text else f"\\sqrt{{{inner}}}"
    if local == "nary":
        pr = child_named(node, "naryPr")
        chr_val = attr_val(child_named(pr, "chr")) if pr is not None else None
        op_map = {"∑": "\\sum", "∏": "\\prod", "∫": "\\int", "∬": "\\iint", "∮": "\\oint"}
        op = op_map.get(chr_val or "∑", chr_val or "\\sum")
        sub = child_named(node, "sub")
        sup = child_named(node, "sup")
        e = child_named(node, "e")
        sub_s = join_children(sub).strip() if sub is not None else ""
        sup_s = join_children(sup).strip() if sup is not None else ""
        parts = [op]
        if sub_s:
            parts.append(f"_{{{sub_s}}}")
        if sup_s:
            parts.append(f"^{{{sup_s}}}")
        if e is not None:
            parts.append(f" {join_children(e)}")
        return "".join(parts)
    if local == "d":
        pr = child_named(node, "dPr")
        beg = (attr_val(child_named(pr, "begChr")) if pr is not None else None) or "("
        end = (attr_val(child_named(pr, "endChr")) if pr is not None else None) or ")"
        items = [join_children(e) for e in children_named(node, "e")]
        return f"\\left{beg}{', '.join(items)}\\right{end}"
    if local == "m":
        rows = []
        for mr in children_named(node, "mr"):
            cells = [join_children(e).strip() for e in children_named(mr, "e")]
            rows.append(" & ".join(cells))
        return "\\begin{matrix}" + " \\\\ ".join(rows) + "\\end{matrix}"
    return join_children(node)


def _normalize_pptx_picture(
    blob: bytes,
    content_type: str,
    extension: str,
    slide_png: bytes | None,
    bbox: list[float],
) -> tuple[bytes, str, str]:
    mime = (content_type or "").split(";", 1)[0].strip().lower()
    if mime in _WEB_SAFE_IMAGE_MIMES and extension in {"png", "jpg", "jpeg", "webp", "gif"}:
        return blob, mime, extension
    if extension not in {"wmf", "emf"} and "wmf" not in mime and "emf" not in mime:
        try:
            with Image.open(io.BytesIO(blob)) as image:
                buffer = io.BytesIO()
                image.convert(
                    "RGBA" if image.mode in {"RGBA", "LA", "P"} else "RGB"
                ).save(buffer, format="PNG")
                return buffer.getvalue(), "image/png", "png"
        except Exception:
            pass
    cropped = _crop_png_region(slide_png, bbox, pad=0.004)
    if cropped:
        return cropped, "image/png", "png"
    return blob, mime or "image/png", extension or "png"


def _boxes_overlap_with_margin(
    a: list[float], b: list[float], margin: float
) -> bool:
    return (
        a[0] - margin <= b[2]
        and b[0] - margin <= a[2]
        and a[1] - margin <= b[3]
        and b[1] - margin <= a[3]
    )


def _union_bbox(boxes: list[list[float]]) -> list[float]:
    return [
        round(min(box[0] for box in boxes), 6),
        round(min(box[1] for box in boxes), 6),
        round(max(box[2] for box in boxes), 6),
        round(max(box[3] for box in boxes), 6),
    ]


def _cluster_pptx_vector_diagrams(
    primitives: list[list[float]],
    *,
    bridge_nodes: list[list[float]] | None = None,
    margin: float = 0.035,
    min_count: int = 4,
) -> list[list[float]]:
    """
    聚类示意图：将相连的矢量线/曲线/空几何形状（primitives）与图节点（bridge_nodes，如流程图方框、
    有向图圆圈节点 A/B/C/D/E/H）共同构建连通分量；每个有效示意图分量仍要求包含至少 min_count 个矢量原语。
    """
    n_prim = len(primitives)
    if n_prim < min_count:
        return []
    all_boxes = list(primitives) + list(bridge_nodes or [])
    total = len(all_boxes)
    parent = list(range(total))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    for i in range(total):
        for j in range(i + 1, total):
            # 两个纯节点之间仅当至少一方连接过矢量线才合并，避免普通文本形状彼此黏连
            if i >= n_prim and j >= n_prim:
                continue
            if _boxes_overlap_with_margin(all_boxes[i], all_boxes[j], margin):
                union(i, j)

    groups: dict[int, tuple[int, list[list[float]]]] = {}
    for idx, box in enumerate(all_boxes):
        root = find(idx)
        prim_cnt, boxes = groups.get(root, (0, []))
        if idx < n_prim:
            prim_cnt += 1
        boxes.append(box)
        groups[root] = (prim_cnt, boxes)

    clusters: list[list[float]] = []
    for prim_cnt, boxes in groups.values():
        if prim_cnt < min_count:
            continue
        merged = _union_bbox(boxes)
        w = merged[2] - merged[0]
        h = merged[3] - merged[1]
        if w >= 0.12 and h >= 0.12 and w * h >= 0.025:
            clusters.append(merged)
    return clusters


def _is_ole_formula_shape(shape) -> bool:
    try:
        for ole in shape._element.xpath(".//*[local-name()='oleObj']"):
            prog = (ole.get("progId") or "").lower()
            name = (ole.get("name") or "").lower()
            if any(
                token in prog or token in name
                for token in ("equation", "math", "dsmt", "formula")
            ):
                return True
    except Exception:
        pass
    return False


def _center_inside(bbox: list[float], container: list[float], margin: float) -> bool:
    cx = (bbox[0] + bbox[2]) / 2.0
    cy = (bbox[1] + bbox[3]) / 2.0
    return (
        container[0] - margin <= cx <= container[2] + margin
        and container[1] - margin <= cy <= container[3] + margin
    )


def _iter_pptx_shapes(shapes, scale_x=1.0, scale_y=1.0, offset_x=0.0, offset_y=0.0):
    from pptx.enum.shapes import MSO_SHAPE_TYPE

    for shape in shapes:
        if shape.shape_type == MSO_SHAPE_TYPE.GROUP:
            xfrm = shape._element.xfrm
            if xfrm.chExt.cx == 0 or xfrm.chExt.cy == 0:
                continue
            group_scale_x = xfrm.ext.cx / xfrm.chExt.cx
            group_scale_y = xfrm.ext.cy / xfrm.chExt.cy
            group_offset_x = xfrm.off.x - xfrm.chOff.x * group_scale_x
            group_offset_y = xfrm.off.y - xfrm.chOff.y * group_scale_y
            yield from _iter_pptx_shapes(
                shape.shapes,
                scale_x * group_scale_x,
                scale_y * group_scale_y,
                scale_x * group_offset_x + offset_x,
                scale_y * group_offset_y + offset_y,
            )
        else:
            yield shape, scale_x, scale_y, offset_x, offset_y


def _column_label(index: int) -> str:
    label = ""
    while index > 0:
        index, remainder = divmod(index - 1, 26)
        label = chr(ord("A") + remainder) + label
    return label


def _read_text(source: Path) -> str:
    for encoding in ("utf-8-sig", "utf-8", "gb18030"):
        try:
            return source.read_text(encoding=encoding)
        except UnicodeDecodeError:
            continue
    raise ValueError("unable to decode text file")


_MD_TABLE_SEP_RE = re.compile(
    r"^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$"
)
_MD_SINGLE_COL_SEP_RE = re.compile(r"^\s*\|\s*:?-{3,}:?\s*\|\s*$")
_MD_HR_RE = re.compile(r"^\s*(?:[-*_]\s*){3,}$")
_MD_REF_DEF_RE = re.compile(
    r'^\s*\[([^\]]+)\]:\s*<?([^>\s]+)>?(?:\s+(?:"[^"]*"|\'[^\']*\'|\([^)]*\)))?\s*$'
)
_MD_HTML_BLOCK_START_RE = re.compile(
    r"^<(?:p|div|center|details|summary|table|figure|figcaption|blockquote|section|article|header|footer|h[1-6]|ul|ol|hr|img|a)\b[^>]*>",
    re.IGNORECASE,
)
_MD_HTML_COMMENT_RE = re.compile(r"^<!--[\s\S]*?-->$")
_MD_BADGE_LINK_RE = re.compile(
    r'\[!\[([^\]]*)\]\([^)\s]+(?:\s+"[^"]*")?\)\]\([^)\s]+(?:\s+"[^"]*")?\)'
)
_MD_BADGE_ONLY_LINE_RE = re.compile(
    r'^(?:\s*\[!\[[^\]]*\]\([^)\s]+(?:\s+"[^"]*")?\)\]\([^)\s]+(?:\s+"[^"]*")?\)\s*)+$'
)
_MD_INLINE_TOKEN_RE = re.compile(
    r'(`[^`]+`|\[!\[([^\]]*)\]\([^)\s]+(?:\s+"[^"]*")?\)\]\([^)\s]+(?:\s+"[^"]*")?\)|!\[([^\]]*)\]\([^)\s]+(?:\s+"[^"]*")?\)|!\[([^\]]*)\]\[([^\]]*)\]|\[([^\]]+)\]\([^)\s]+(?:\s+"[^"]*")?\)|\[([^\]]+)\]\[([^\]]*)\]|<br\s*/?>)',
    re.IGNORECASE,
)
_ASSET_PLACEHOLDER_RE = re.compile(r"^\[\[asset:\d+\]\]$")


def _collect_md_references(lines: list[str]) -> tuple[dict[str, str], set[int]]:
    refs: dict[str, str] = {}
    ref_lines: set[int] = set()
    fence: str | None = None
    for idx, line in enumerate(lines):
        stripped = line.strip()
        if fence is not None:
            if stripped.startswith(fence) and stripped.strip(fence[0]).strip() == "":
                fence = None
            continue
        fence_match = re.match(r"^(`{3,}|~{3,})", stripped)
        if fence_match:
            fence = fence_match.group(1)
            continue
        match = _MD_REF_DEF_RE.match(line)
        if match:
            key = re.sub(r"\s+", " ", match.group(1).strip()).lower()
            if key and key not in refs:
                refs[key] = match.group(2).strip()
            ref_lines.add(idx)
    return refs, ref_lines


def _clean_md_inline(text: str, ref_defs: dict[str, str]) -> str:
    """清洗 Markdown 行内嵌套徽章、引用链接与内联链接，保留反引号代码段"""
    if not text:
        return text

    def replace_token(match: re.Match[str]) -> str:
        token = match.group(0)
        if token.startswith("`"):
            return token
        if match.group(2) is not None:
            return match.group(2).strip()
        if match.group(3) is not None:
            return match.group(3).strip()
        if match.group(4) is not None:
            return (match.group(4) or match.group(5) or "").strip()
        if match.group(6) is not None:
            return match.group(6).strip()
        if match.group(7) is not None:
            ref_key = re.sub(r"\s+", " ", (match.group(8) or match.group(7)).strip()).lower()
            if ref_key in ref_defs or match.group(8) == "":
                return match.group(7).strip()
            return token
        if token.lower().startswith("<br"):
            return " "
        return token

    return _MD_INLINE_TOKEN_RE.sub(replace_token, text)


def _extract_md_html_text(raw_html: str) -> str:
    """从 Markdown 内嵌 HTML 块中提取干净可读的语义文本或图片说明，剔除纯排版标签"""
    from urllib.parse import unquote
    from bs4 import BeautifulSoup

    soup = BeautifulSoup(raw_html, "html.parser")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    visible = " ".join(soup.get_text(" ", strip=True).split())
    if visible:
        return visible
    alts: list[str] = []
    for img in soup.find_all("img"):
        alt = unquote((img.get("alt") or "").strip())
        if alt and alt not in alts:
            alts.append(alt)
    if alts:
        return " · ".join(alts)
    return ""


def _is_md_table_sep(line: str) -> bool:
    return bool(_MD_TABLE_SEP_RE.match(line) or _MD_SINGLE_COL_SEP_RE.match(line))


def _split_md_table_row(line: str) -> list[str]:
    stripped = line.strip()
    if stripped.startswith("|"):
        stripped = stripped[1:]
    if stripped.endswith("|") and not stripped.endswith(r"\|"):
        stripped = stripped[:-1]
    cells: list[str] = []
    buf: list[str] = []
    escaped = False
    for ch in stripped:
        if escaped:
            buf.append(ch)
            escaped = False
        elif ch == "\\":
            escaped = True
        elif ch == "|":
            cells.append("".join(buf).strip())
            buf = []
        else:
            buf.append(ch)
    if escaped:
        buf.append("\\")
    cells.append("".join(buf).strip())
    return cells


def _blocks_from_text(text: str, markdown: bool) -> list[dict]:
    lines = text.splitlines()
    ref_defs, ref_lines = _collect_md_references(lines) if markdown else ({}, set())
    items: list[dict] = []
    paragraph: list[str] = []
    paragraph_start: int | None = None
    list_items: list[str] = []
    list_start: int | None = None
    quote_lines: list[str] = []
    quote_start: int | None = None
    code_lines: list[str] = []
    code_start: int | None = None
    code_fence: str | None = None
    math_lines: list[str] = []
    math_start: int | None = None
    in_math = False

    def add(
        kind: str,
        value: str,
        level: int | None,
        start: int,
        end: int,
        asset: dict | None = None,
    ) -> None:
        item: dict[str, Any] = {
            "kind": kind,
            "text": value,
            "level": level,
            "confidence": 1.0,
            "anchors": [
                {
                    "part_no": 1,
                    "kind": "NODE",
                    "node_path": f"line:{start}-{end}",
                }
            ],
        }
        if asset is not None:
            item["asset"] = asset
        items.append(item)

    def flush_paragraph(end: int) -> None:
        nonlocal paragraph, paragraph_start
        if paragraph:
            if markdown and all(_MD_BADGE_ONLY_LINE_RE.match(p) for p in paragraph):
                labels = [
                    m.group(1).strip()
                    for p in paragraph
                    for m in _MD_BADGE_LINK_RE.finditer(p)
                    if m.group(1).strip()
                ]
                cleaned = " · ".join(labels) if labels else ""
            else:
                cleaned = (
                    "\n".join(_clean_md_inline(p, ref_defs) for p in paragraph)
                    if markdown
                    else "\n".join(paragraph)
                ).strip()
            if cleaned:
                add("paragraph", cleaned, None, paragraph_start, end)
            paragraph = []
            paragraph_start = None

    def flush_list(end: int) -> None:
        nonlocal list_items, list_start
        if list_items:
            cleaned = (
                "\n".join(_clean_md_inline(item, ref_defs) for item in list_items)
                if markdown
                else "\n".join(list_items)
            ).strip()
            if cleaned:
                add("list", cleaned, None, list_start, end)
            list_items = []
            list_start = None

    def flush_quote(end: int) -> None:
        nonlocal quote_lines, quote_start
        if quote_lines:
            cleaned = (
                "\n".join(_clean_md_inline(q, ref_defs) for q in quote_lines)
                if markdown
                else "\n".join(quote_lines)
            ).strip()
            if cleaned:
                add("paragraph", cleaned, None, quote_start, end)
            quote_lines = []
            quote_start = None

    idx = 0
    total = len(lines)
    while idx < total:
        line_no = idx + 1
        line = lines[idx]
        stripped = line.strip()

        if markdown and code_fence is not None:
            if stripped.startswith(code_fence) and stripped.strip(code_fence[0]).strip() == "":
                if code_lines:
                    add("code", "\n".join(code_lines), None, code_start, line_no - 1)
                code_lines = []
                code_start = None
                code_fence = None
            else:
                code_lines.append(line)
            idx += 1
            continue

        if markdown and in_math:
            if stripped == "$$":
                expr = "\n".join(math_lines).strip()
                if expr:
                    add(
                        "formula",
                        "",
                        None,
                        math_start,
                        line_no,
                        asset={
                            "data": expr.encode("utf-8"),
                            "mime_type": "text/latex",
                            "extension": "tex",
                            "caption": "Markdown 公式",
                            "confidence": 1.0,
                        },
                    )
                math_lines = []
                math_start = None
                in_math = False
            else:
                math_lines.append(line)
            idx += 1
            continue

        if markdown:
            if idx in ref_lines or _MD_HTML_COMMENT_RE.match(stripped):
                flush_paragraph(line_no - 1)
                flush_list(line_no - 1)
                flush_quote(line_no - 1)
                idx += 1
                continue

            fence_match = re.match(r"^(`{3,}|~{3,})", stripped)
            if fence_match:
                flush_paragraph(line_no - 1)
                flush_list(line_no - 1)
                flush_quote(line_no - 1)
                code_fence = fence_match.group(1)
                code_start = line_no + 1
                idx += 1
                continue

            if _MD_HTML_BLOCK_START_RE.match(stripped):
                flush_paragraph(line_no - 1)
                flush_list(line_no - 1)
                flush_quote(line_no - 1)
                html_start = line_no
                html_lines = [line]
                tag_match = re.match(r"^<([a-zA-Z][a-zA-Z0-9]*)\b", stripped)
                root_tag = tag_match.group(1).lower() if tag_match else ""
                self_closing = (
                    root_tag in {"hr", "img"}
                    or stripped.endswith("/>")
                    or (
                        bool(root_tag)
                        and bool(re.search(rf"</{root_tag}\s*>\s*$", stripped, re.IGNORECASE))
                    )
                )
                idx += 1
                if not self_closing:
                    close_re = (
                        re.compile(rf"</{root_tag}\s*>", re.IGNORECASE)
                        if root_tag
                        else None
                    )
                    while idx < total:
                        cur_line = lines[idx]
                        if not cur_line.strip():
                            break
                        html_lines.append(cur_line)
                        idx += 1
                        if close_re and close_re.search(cur_line):
                            break
                extracted = _extract_md_html_text("\n".join(html_lines))
                if extracted:
                    add("paragraph", extracted, None, html_start, idx)
                continue

            if stripped.startswith("$$"):
                flush_paragraph(line_no - 1)
                flush_list(line_no - 1)
                flush_quote(line_no - 1)
                if stripped.endswith("$$") and len(stripped) > 4:
                    expr = stripped[2:-2].strip()
                    if expr:
                        add(
                            "formula",
                            "",
                            None,
                            line_no,
                            line_no,
                            asset={
                                "data": expr.encode("utf-8"),
                                "mime_type": "text/latex",
                                "extension": "tex",
                                "caption": "Markdown 公式",
                                "confidence": 1.0,
                            },
                        )
                else:
                    in_math = True
                    math_start = line_no
                    rest = stripped[2:].strip()
                    if rest:
                        math_lines.append(rest)
                idx += 1
                continue

            # GFM 管道表格：表头行 + 分隔行 + 数据行 -> 转为 IR table 块与 CSV 资产
            if (
                "|" in line
                and idx + 1 < total
                and _is_md_table_sep(lines[idx + 1])
            ):
                flush_paragraph(line_no - 1)
                flush_list(line_no - 1)
                flush_quote(line_no - 1)
                table_start = line_no
                rows = [_split_md_table_row(line)]
                cursor = idx + 2
                while cursor < total:
                    candidate = lines[cursor]
                    if not candidate.strip() or "|" not in candidate:
                        break
                    if re.match(r"^(#{1,6}\s+|`{3,}|~{3,})", candidate.strip()):
                        break
                    rows.append(_split_md_table_row(candidate))
                    cursor += 1
                col_count = max((len(r) for r in rows), default=0)
                if col_count > 0:
                    buffer = io.StringIO(newline="")
                    writer = csv.writer(buffer, lineterminator="\n")
                    for row in rows:
                        padded = [
                            _clean_md_inline(cell, ref_defs) for cell in row
                        ] + [""] * (col_count - len(row))
                        writer.writerow(padded[:col_count])
                    add(
                        "table",
                        "",
                        None,
                        table_start,
                        cursor,
                        asset={
                            "data": buffer.getvalue().encode("utf-8"),
                            "mime_type": "text/csv",
                            "extension": "csv",
                            "caption": "Markdown 表格",
                            "confidence": 1.0,
                        },
                    )
                idx = cursor
                continue

            heading = re.match(r"^(#{1,6})\s+(.*)$", line)
            if heading:
                flush_paragraph(line_no - 1)
                flush_list(line_no - 1)
                flush_quote(line_no - 1)
                add(
                    "heading",
                    _clean_md_inline(heading.group(2).strip(), ref_defs).replace("`", ""),
                    len(heading.group(1)),
                    line_no,
                    line_no,
                )
                idx += 1
                continue

            if _MD_HR_RE.match(line):
                flush_paragraph(line_no - 1)
                flush_list(line_no - 1)
                flush_quote(line_no - 1)
                idx += 1
                continue

            quote_match = re.match(r"^\s*>\s?(.*)$", line)
            if quote_match:
                flush_paragraph(line_no - 1)
                flush_list(line_no - 1)
                if quote_start is None:
                    quote_start = line_no
                quote_lines.append(quote_match.group(1).strip())
                idx += 1
                continue
            flush_quote(line_no - 1)

            if re.match(r"^\s*(?:[-*+]|\d+\.)\s+", line):
                flush_paragraph(line_no - 1)
                flush_quote(line_no - 1)
                item_text = _clean_md_inline(
                    re.sub(r"^\s*(?:[-*+]|\d+\.)\s+", "", stripped), ref_defs
                ).replace("`", "")
                add("list", item_text, None, line_no, line_no)
                idx += 1
                continue
            flush_list(line_no - 1)

        if not markdown and _TXT_SECTION_RE.match(stripped):
            flush_paragraph(line_no - 1)
            flush_list(line_no - 1)
            flush_quote(line_no - 1)
            add("paragraph", stripped, None, line_no, line_no)
            idx += 1
            continue

        if not stripped:
            flush_paragraph(line_no - 1)
            flush_list(line_no - 1)
            flush_quote(line_no - 1)
            idx += 1
            continue

        if paragraph_start is None:
            paragraph_start = line_no
        paragraph.append(stripped.replace("`", "") if markdown else stripped)
        idx += 1

    flush_paragraph(total)
    flush_list(total)
    flush_quote(total)
    if code_fence is not None and code_lines:
        add("code", "\n".join(code_lines), None, code_start, total)
    if in_math and math_lines:
        expr = "\n".join(math_lines).strip()
        if expr:
            add(
                "formula",
                "",
                None,
                math_start,
                total,
                asset={
                    "data": expr.encode("utf-8"),
                    "mime_type": "text/latex",
                    "extension": "tex",
                    "caption": "Markdown 公式",
                    "confidence": 1.0,
                },
            )
    return items


class DocumentParsingSkills:
    """D 侧解析能力的当前版本。

    支持数字 PDF、扫描 PDF、图片、表格/图片/公式资产、OCR 置信度，
    以及 block 组装、硬校验和基础质量自评。
    """

    def __init__(self) -> None:
        self._converters: dict[bool, DocumentConverter] = {}
        self._rapidocr: RapidOCR | None = None
        self._pptx_pdf_lock = threading.Lock()
        self._pptx_pdf_cache: OrderedDict[
            tuple[str, int, int], tuple[Path, Path, Path]
        ] = OrderedDict()
        atexit.register(self._cleanup_pptx_pdf_cache)

    def _cleanup_pptx_pdf_cache(self) -> None:
        with self._pptx_pdf_lock:
            entries = list(self._pptx_pdf_cache.values())
            self._pptx_pdf_cache.clear()
        for _, _, temp_dir in entries:
            shutil.rmtree(temp_dir, ignore_errors=True)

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



    @staticmethod
    def _extract_ocr_spans(
        result, width: int, height: int
    ) -> tuple[float | None, list[tuple[float, float, float, float, float]]]:
        scores = getattr(result, "scores", None) or ()
        boxes = getattr(result, "boxes", None)
        if boxes is None:
            boxes = ()
        page_spans: list[tuple[float, float, float, float, float]] = []
        if width > 0 and height > 0:
            for box, score in zip(boxes, scores):
                try:
                    xs = [float(point[0]) for point in box]
                    ys = [float(point[1]) for point in box]
                    sx1 = max(0.0, min(1.0, min(xs) / width))
                    sy1 = max(0.0, min(1.0, min(ys) / height))
                    sx2 = max(0.0, min(1.0, max(xs) / width))
                    sy2 = max(0.0, min(1.0, max(ys) / height))
                    if sx1 < sx2 and sy1 < sy2:
                        page_spans.append((sx1, sy1, sx2, sy2, float(score)))
                except (TypeError, ValueError, IndexError):
                    continue
        mean_conf = (
            sum(float(score) for score in scores) / len(scores)
            if scores
            else None
        )
        return mean_conf, page_spans

    def _score_orientation(
        self, pil_image: Image.Image
    ) -> tuple[float, float, int, float, object]:
        """用 RapidOCR（禁用 180° 行方向分类器）评估当前方向可读性，避免倒置页被误判为正向"""
        engine = self._get_rapidocr()
        result = engine(pil_image, use_cls=False)
        txts = getattr(result, "txts", None) or ()
        scores = getattr(result, "scores", None) or ()
        boxes = getattr(result, "boxes", None)
        if boxes is None:
            boxes = ()
        if not txts or not scores:
            return 0.0, 0.0, 0, 0.0, result

        total_chars = 0
        horiz_chars = 0
        conf_sum = 0.0
        conf_count = 0
        for txt, score, box in zip(txts, scores, boxes):
            cleaned = re.sub(r"\s+", "", str(txt))
            if not cleaned:
                continue
            chars = len(cleaned)
            total_chars += chars
            conf_sum += float(score) * chars
            conf_count += chars
            try:
                xs = [float(p[0]) for p in box]
                ys = [float(p[1]) for p in box]
                bw = max(xs) - min(xs)
                bh = max(ys) - min(ys)
                if bw >= bh * 0.85 or chars <= 2:
                    horiz_chars += chars
            except (TypeError, ValueError, IndexError):
                horiz_chars += chars

        if total_chars == 0 or conf_count == 0:
            return 0.0, 0.0, 0, 0.0, result
        mean_conf = conf_sum / conf_count
        horiz_ratio = horiz_chars / total_chars
        composite = mean_conf * math.log1p(total_chars) * (0.35 + 0.65 * horiz_ratio)
        return composite, mean_conf, total_chars, horiz_ratio, result

    def _detect_page_rotation_with_ocr(
        self, pil_image: Image.Image, *, hint: int = 0
    ) -> tuple[int, float | None, list[tuple[float, float, float, float, float]]]:
        """四向（0°/90°/180°/270°）方向检测，并复用获胜正向的 RapidOCR 结果供置信度统计"""
        try:
            probe = pil_image.convert("RGB")
            max_side = max(probe.size)
            if max_side > 960:
                scale = 960.0 / max_side
                probe = probe.resize(
                    (max(1, int(probe.width * scale)), max(1, int(probe.height * scale))),
                    Image.Resampling.BILINEAR,
                )

            cached_eval: dict[int, tuple[float, float, int, float, object, tuple[int, int]]] = {}

            # 延续前页旋转提示时优先试探该角度，全册同向旋转文档可省去一半 OCR 试探开销
            if hint in (90, 180, 270):
                rotated_hint = probe.rotate(hint, expand=True)
                h_score, h_conf, h_chars, h_horiz, h_res = self._score_orientation(rotated_hint)
                cached_eval[hint] = (h_score, h_conf, h_chars, h_horiz, h_res, rotated_hint.size)
                if h_chars >= 16 and h_conf >= 0.86 and h_horiz >= 0.78:
                    mean_conf, spans = self._extract_ocr_spans(
                        h_res, rotated_hint.width, rotated_hint.height
                    )
                    return hint, mean_conf, spans

            base_score, base_conf, base_chars, base_horiz, base_res = self._score_orientation(probe)
            # 正常正向页快速放行，不增加额外开销
            if base_chars >= 12 and base_conf >= 0.78 and base_horiz >= 0.70:
                mean_conf, spans = self._extract_ocr_spans(
                    base_res, probe.width, probe.height
                )
                return 0, mean_conf, spans

            candidates = [90, 270, 180]
            if hint in candidates:
                candidates.remove(hint)
                candidates.insert(0, hint)

            best_angle = 0
            best_score = base_score
            best_conf = base_conf
            best_chars = base_chars
            best_horiz = base_horiz
            best_res = base_res
            best_size = probe.size

            for angle in candidates:
                if angle in cached_eval:
                    score, conf, chars, horiz, res, size = cached_eval[angle]
                else:
                    rotated = probe.rotate(angle, expand=True)
                    score, conf, chars, horiz, res = self._score_orientation(rotated)
                    size = rotated.size
                if score > best_score:
                    best_angle = angle
                    best_score = score
                    best_conf = conf
                    best_chars = chars
                    best_horiz = horiz
                    best_res = res
                    best_size = size
                if (
                    best_angle != 0
                    and best_chars >= 16
                    and best_conf >= 0.85
                    and best_horiz >= 0.75
                    and best_score >= base_score * 1.35
                ):
                    break

            if (
                best_angle != 0
                and best_chars >= 6
                and best_conf >= 0.65
                and best_horiz >= 0.55
                and best_score >= max(base_score * 1.25, base_score + 0.35)
            ):
                mean_conf, spans = self._extract_ocr_spans(
                    best_res, best_size[0], best_size[1]
                )
                return best_angle, mean_conf, spans

            mean_conf, spans = self._extract_ocr_spans(
                base_res, probe.width, probe.height
            )
            return 0, mean_conf, spans
        except Exception:
            return 0, None, []

    def _detect_page_rotation(self, pil_image: Image.Image, *, hint: int = 0) -> int:
        """检测 90°/180°/270° 大角度倒置或横向错置页，返回需要逆时针旋转的角度（PIL.rotate）"""
        angle, _, _ = self._detect_page_rotation_with_ocr(pil_image, hint=hint)
        return angle

    def _page_ocr_details(
        self,
        source: Path,
        pages: list[int],
        *,
        enhance: bool = False,
        rotations: dict[int, int] | None = None,
    ) -> tuple[
        dict[int, float],
        dict[int, list[tuple[float, float, float, float, float]]],
        dict[int, str],
    ]:
        try:
            with source.open("rb") as stream:
                head = stream.read(16)

            engine = self._get_rapidocr()
            scores_by_page: dict[int, float] = {}
            spans_by_page: dict[int, list[tuple[float, float, float, float, float]]] = {}
            warnings_by_page: dict[int, str] = {}

            def collect(page_no: int, pil_image: Image.Image) -> None:
                raw_rgb = pil_image.convert("RGB")
                angle = (rotations or {}).get(page_no, 0)
                if angle:
                    raw_rgb = raw_rgb.rotate(angle, expand=True)
                warning = _page_image_quality_warning(raw_rgb)
                if warning:
                    warnings_by_page[page_no] = warning
                image = raw_rgb
                if enhance:
                    image = ImageOps.autocontrast(image, cutoff=1).filter(
                        ImageFilter.SHARPEN
                    )
                result = engine(image)
                scores = getattr(result, "scores", None) or ()
                boxes = getattr(result, "boxes", None)
                if boxes is None:
                    boxes = ()
                width, height = image.size
                page_spans: list[tuple[float, float, float, float, float]] = []
                if width > 0 and height > 0:
                    for box, score in zip(boxes, scores):
                        try:
                            xs = [float(point[0]) for point in box]
                            ys = [float(point[1]) for point in box]
                            sx1 = max(0.0, min(1.0, min(xs) / width))
                            sy1 = max(0.0, min(1.0, min(ys) / height))
                            sx2 = max(0.0, min(1.0, max(xs) / width))
                            sy2 = max(0.0, min(1.0, max(ys) / height))
                            if sx1 < sx2 and sy1 < sy2:
                                page_spans.append(
                                    (sx1, sy1, sx2, sy2, float(score))
                                )
                        except (TypeError, ValueError, IndexError):
                            continue
                if page_spans:
                    spans_by_page[page_no] = page_spans
                if scores:
                    scores_by_page[page_no] = sum(
                        float(score) for score in scores
                    ) / len(scores)

            if _detect_image_format(head) is not None:
                with Image.open(source) as image:
                    collect(1, image)
                return scores_by_page, spans_by_page, warnings_by_page

            pdf = pdfium.PdfDocument(str(source))
            try:
                scale = 2.5 if enhance else 2.0
                for page_no in pages:
                    if page_no < 1 or page_no > len(pdf):
                        continue
                    page = pdf[page_no - 1]
                    image = page.render(scale=scale).to_pil()
                    collect(page_no, image)
            finally:
                pdf.close()

            return scores_by_page, spans_by_page, warnings_by_page
        except Exception:
            return {}, {}, {}

    def _page_confidences(self, source: Path, pages: list[int]) -> dict[int, float]:
        scores_by_page, _, _ = self._page_ocr_details(source, pages)
        return scores_by_page

    def _render_preview_fallback(
        self,
        source: Path,
        pages: list[int],
        *,
        rotations: dict[int, int] | None = None,
    ) -> dict[int, bytes]:
        previews: dict[int, bytes] = {}
        try:
            with source.open("rb") as stream:
                head = stream.read(16)
            if _detect_image_format(head) is not None:
                if 1 in pages:
                    with Image.open(source) as image:
                        pil = image.convert("RGB")
                        angle = (rotations or {}).get(1, 0)
                        if angle:
                            pil = pil.rotate(angle, expand=True)
                        previews[1] = _encode_preview_png(pil)
                return previews
            if head.startswith(PDF_MAGIC):
                pdf = pdfium.PdfDocument(str(source))
                try:
                    for page_no in pages:
                        if 1 <= page_no <= len(pdf):
                            pil = pdf[page_no - 1].render(scale=1.5).to_pil()
                            angle = (rotations or {}).get(page_no, 0)
                            if angle:
                                pil = pil.rotate(angle, expand=True)
                            previews[page_no] = _encode_preview_png(pil)
                finally:
                    pdf.close()
        except Exception:
            return previews
        return previews

    def _prepare_docling_input(
        self, source: Path, pages: list[int], *, ocr: bool = False, enhance: bool
    ) -> tuple[
        Path,
        Path | None,
        tuple[int, int] | None,
        dict[int, int],
        tuple[
            dict[int, float],
            dict[int, list[tuple[float, float, float, float, float]]],
            dict[int, str],
        ],
    ]:
        with source.open("rb") as stream:
            head = stream.read(16)
        image_info = _detect_image_format(head)
        is_pdf = head.startswith(PDF_MAGIC)
        rotations: dict[int, int] = {}
        cached_scores: dict[int, float] = {}
        cached_spans: dict[int, list[tuple[float, float, float, float, float]]] = {}
        cached_warnings: dict[int, str] = {}

        if ocr and image_info is not None:
            with Image.open(source) as image:
                rgb = image.convert("RGB")
                angle, mean_conf, page_spans = self._detect_page_rotation_with_ocr(rgb)
                if angle:
                    rotations[1] = angle
                    rgb = rgb.rotate(angle, expand=True)
                if not enhance:
                    warning = _page_image_quality_warning(rgb)
                    if warning:
                        cached_warnings[1] = warning
                    if page_spans and mean_conf is not None:
                        cached_scores[1] = mean_conf
                        cached_spans[1] = page_spans
                if angle or enhance:
                    temp_dir = Path(tempfile.mkdtemp(prefix="parsedock_ocr_prep_"))
                    target = temp_dir / "prepared.png"
                    if enhance:
                        rgb = ImageOps.autocontrast(rgb, cutoff=1).filter(
                            ImageFilter.SHARPEN
                        )
                    rgb.save(target, format="PNG")
                    return (
                        target,
                        temp_dir,
                        None,
                        rotations,
                        (cached_scores, cached_spans, cached_warnings),
                    )

        if ocr and is_pdf:
            pdf = pdfium.PdfDocument(str(source))
            rendered_pages: dict[int, Image.Image] = {}
            angle_hint = 0
            try:
                scale = 2.5 if enhance else 2.0
                for page_no in pages:
                    if 1 <= page_no <= len(pdf):
                        pil = pdf[page_no - 1].render(scale=scale).to_pil().convert("RGB")
                        angle, mean_conf, page_spans = self._detect_page_rotation_with_ocr(
                            pil, hint=angle_hint
                        )
                        if angle:
                            rotations[page_no] = angle
                            angle_hint = angle
                            pil = pil.rotate(angle, expand=True)
                        if not enhance:
                            warning = _page_image_quality_warning(pil)
                            if warning:
                                cached_warnings[page_no] = warning
                            if page_spans and mean_conf is not None:
                                cached_scores[page_no] = mean_conf
                                cached_spans[page_no] = page_spans
                        rendered_pages[page_no] = pil
            finally:
                pdf.close()

            if enhance or rotations:
                temp_dir = Path(tempfile.mkdtemp(prefix="parsedock_ocr_prep_"))
                images: list[Image.Image] = []
                for page_no in range(1, max(pages) + 1):
                    pil = rendered_pages.get(page_no)
                    if pil is not None:
                        if enhance:
                            pil = ImageOps.autocontrast(pil, cutoff=1).filter(
                                ImageFilter.SHARPEN
                            )
                        images.append(pil)
                    else:
                        images.append(Image.new("RGB", (64, 64), "white"))
                if images:
                    target = temp_dir / "prepared.pdf"
                    images[0].save(
                        target,
                        format="PDF",
                        save_all=True,
                        append_images=images[1:],
                    )
                    return (
                        target,
                        temp_dir,
                        (min(pages), max(pages)),
                        rotations,
                        (cached_scores, cached_spans, cached_warnings),
                    )
                shutil.rmtree(temp_dir, ignore_errors=True)

        suffix = source.suffix.lower()
        if is_pdf and suffix != ".pdf":
            temp_dir = Path(tempfile.mkdtemp(prefix="parsedock_input_"))
            target = temp_dir / "source.pdf"
            shutil.copyfile(source, target)
            return (
                target,
                temp_dir,
                (min(pages), max(pages)),
                rotations,
                (cached_scores, cached_spans, cached_warnings),
            )
        if image_info is not None and suffix not in _IMAGE_SUFFIXES:
            temp_dir = Path(tempfile.mkdtemp(prefix="parsedock_input_"))
            target = temp_dir / f"source{image_info[1]}"
            shutil.copyfile(source, target)
            return (
                target,
                temp_dir,
                (min(pages), max(pages)),
                rotations,
                (cached_scores, cached_spans, cached_warnings),
            )
        return (
            source,
            None,
            (min(pages), max(pages)),
            rotations,
            (cached_scores, cached_spans, cached_warnings),
        )

    def _parse_native(self, source: Path, pages=()) -> BatchResult:
        suffix = source.suffix.lower()
        if suffix not in _NATIVE_FORMAT_BY_SUFFIX and suffix != ".pptx":
            data = source.read_bytes()
            suffix = (
                _sniff_ooxml_suffix(data)
                or _sniff_ole_suffix(data, suffix)
                or _sniff_text_suffix(data)
                or suffix
            )
        if suffix == ".csv":
            return self._parse_csv(source)
        if suffix == ".docx":
            return self._parse_docx(source)
        if suffix in {".html", ".htm"}:
            return self._parse_html(source)
        if suffix == ".xlsx":
            return self._parse_xlsx(source)
        if suffix == ".pptx":
            return self._parse_pptx(source, pages)
        if suffix == ".doc":
            return self._parse_legacy(source, ".docx", self._parse_docx)
        if suffix == ".xls":
            return self._parse_legacy(source, ".xlsx", self._parse_xlsx)
        if suffix == ".ppt":
            return self._parse_legacy(source, ".pptx", self._parse_pptx, pages)
        if suffix in {".txt", ".md", ".markdown"}:
            return self._parse_text(source, markdown=suffix != ".txt")
        raise NotImplementedError(f"unsupported native format: {suffix}")

    def _parse_legacy(self, source: Path, suffix: str, parser, *args):
        target, temp_dir = _convert_legacy_office(source, suffix)
        try:
            return parser(target, *args)
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)

    def _parse_docx(self, source: Path) -> BatchResult:
        from docx import Document as DocxDocument
        from docx.table import Table
        from docx.text.paragraph import Paragraph

        document = DocxDocument(str(source))
        items: list[dict] = []
        paragraph_no = 0
        table_no = 0

        for element in document.iter_inner_content():
            if isinstance(element, Paragraph):
                paragraph_no += 1
                text = element.text.strip()
                node_path = f"paragraph:{paragraph_no}"

                if text:
                    style_name = getattr(element.style, "name", "") or ""
                    style_lower = style_name.lower()
                    kind = "paragraph"
                    level = None
                    heading = re.match(r"Heading\s+(\d+)", style_name, re.IGNORECASE)
                    if heading:
                        kind = "heading"
                        level = max(1, min(6, int(heading.group(1))))
                    elif style_lower == "title":
                        kind = "heading"
                        level = 1
                    elif style_lower == "subtitle":
                        kind = "heading"
                        level = 2
                    elif "list" in style_lower:
                        kind = "list"
                    elif "code" in style_lower:
                        kind = "code"

                    items.append(
                        {
                            "kind": kind,
                            "text": text,
                            "level": level,
                            "confidence": 1.0,
                            "anchors": [
                                {
                                    "part_no": 1,
                                    "kind": "NODE",
                                    "node_path": node_path,
                                }
                            ],
                        }
                    )

                rel_ids = list(element._p.xpath(".//a:blip/@r:embed"))
                # 旧版 .doc 经 Word COM 另存为 .docx 时，图片常位于 VML v:imagedata/@r:id
                for img_node in element._p.xpath(".//*[local-name()='imagedata']"):
                    rel_id = img_node.get(
                        "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
                    )
                    if rel_id and rel_id not in rel_ids:
                        rel_ids.append(rel_id)

                for relationship_id in rel_ids:
                    part = document.part.related_parts.get(relationship_id)
                    if part is None or not getattr(part, "blob", None):
                        continue
                    extension = (
                        Path(str(getattr(part, "partname", ""))).suffix.lower().lstrip(".")
                        or "png"
                    )
                    items.append(
                        {
                            "kind": "image",
                            "text": "",
                            "level": None,
                            "confidence": 1.0,
                            "anchors": [
                                {
                                    "part_no": 1,
                                    "kind": "NODE",
                                    "node_path": node_path,
                                }
                            ],
                            "asset": {
                                "data": part.blob,
                                "mime_type": getattr(
                                    part, "content_type", "image/png"
                                ),
                                "extension": extension,
                                "caption": "DOCX 图片",
                                "confidence": 1.0,
                            },
                        }
                    )

                for formula in element._p.xpath(".//m:oMath"):
                    latex_expr = _omml_to_latex(formula).strip()
                    if latex_expr:
                        formula_asset = {
                            "data": latex_expr.encode("utf-8"),
                            "mime_type": "text/latex",
                            "extension": "tex",
                            "caption": "DOCX 公式",
                            "confidence": 1.0,
                        }
                    else:
                        from lxml import etree

                        formula_asset = {
                            "data": etree.tostring(formula, encoding="utf-8"),
                            "mime_type": "application/xml",
                            "extension": "xml",
                            "caption": "DOCX 公式",
                            "confidence": 1.0,
                        }
                    items.append(
                        {
                            "kind": "formula",
                            "text": "",
                            "level": None,
                            "confidence": 1.0,
                            "anchors": [
                                {
                                    "part_no": 1,
                                    "kind": "NODE",
                                    "node_path": node_path,
                                }
                            ],
                            "asset": formula_asset,
                        }
                    )
            elif isinstance(element, Table):
                table_no += 1
                buffer = io.StringIO(newline="")
                writer = csv.writer(buffer, lineterminator="\n")
                for row in element.rows:
                    writer.writerow([cell.text.strip() for cell in row.cells])
                items.append(
                    {
                        "kind": "table",
                        "text": "",
                        "level": None,
                        "confidence": 1.0,
                        "anchors": [
                            {
                                "part_no": 1,
                                "kind": "NODE",
                                "node_path": f"table:{table_no}",
                            }
                        ],
                        "asset": {
                            "data": buffer.getvalue().encode("utf-8"),
                            "mime_type": "text/csv",
                            "extension": "csv",
                            "caption": "DOCX 表格",
                            "confidence": 1.0,
                        },
                    }
                )

        if not items:
            raise ValueError("no DOCX content")

        # 有 Word COM / LibreOffice 环境时，将原件导出为原版 PDF，生成高保真逐页 PNG 并对齐 PAGE+bbox 锚点
        if os.environ.get("PARSEDOCK_SKIP_OFFICE_PREVIEW") != "1":
            staged_dir: Path | None = None
            pdf_dir: Path | None = None
            try:
                convert_input = source.resolve()
                if convert_input.suffix.lower() not in {".doc", ".docx"}:
                    staged_dir = Path(tempfile.mkdtemp(prefix="parsedock_docx_src_"))
                    staged_file = staged_dir / f"{convert_input.stem}.docx"
                    shutil.copy2(convert_input, staged_file)
                    convert_input = staged_file
                pdf_path, pdf_dir = _convert_legacy_office(convert_input, ".pdf")
                aligned_result = align_docx_items_to_pdf(pdf_path, items)
                if aligned_result is not None:
                    parts, units = aligned_result
                    return BatchResult(parts=parts, units=units, used_ocr=False)
            except Exception as error:
                LOGGER.warning("DOCX 原版 PDF 预览导出失败，回退 NODE 锚点 (%s): %s", source.name, error)
            finally:
                if staged_dir is not None:
                    shutil.rmtree(staged_dir, ignore_errors=True)
                if pdf_dir is not None:
                    shutil.rmtree(pdf_dir, ignore_errors=True)

        return BatchResult(
            parts=[{"unit": "file", "items": items}],
            units=("file",),
            used_ocr=False,
        )

    def _parse_html(self, source: Path) -> BatchResult:
        from bs4 import BeautifulSoup

        soup = BeautifulSoup(_read_text(source), "html.parser")
        root = soup.body or soup
        items: list[dict] = []

        for element in root.find_all(
            ["h1", "h2", "h3", "h4", "h5", "h6", "p", "li", "pre", "table", "img"]
        ):
            name = element.name
            if name != "table" and element.find_parent("table") is not None:
                continue
            if name != "pre" and element.find_parent("pre") is not None:
                continue
            if name == "table" and element.find_parent("table") is not None:
                continue
            if name == "p" and element.find_parent("li") is not None:
                continue

            node_path = _dom_path(element)
            if name == "img":
                src = (element.get("src") or "").strip()
                if not src:
                    continue

                if src.startswith("data:"):
                    header, separator, payload = src.partition(",")
                    if not separator or ";base64" not in header:
                        continue
                    try:
                        data = base64.b64decode(payload)
                    except Exception:
                        continue
                    mime_type = header[5:].split(";", 1)[0] or "image/png"
                    extension = (
                        (mimetypes.guess_extension(mime_type) or ".png")
                        .lower()
                        .lstrip(".")
                    )
                elif src.startswith(("http://", "https://", "//")):
                    continue
                else:
                    candidate = (source.parent / src).resolve()
                    if source.parent.resolve() not in candidate.parents:
                        continue
                    if not candidate.is_file():
                        continue
                    data = candidate.read_bytes()
                    mime_type = (
                        mimetypes.guess_type(str(candidate))[0] or "image/png"
                    )
                    extension = candidate.suffix.lower().lstrip(".") or "png"

                if not data:
                    continue
                caption = (
                    element.get("alt")
                    or element.get("title")
                    or "HTML 图片"
                ).strip()
                items.append(
                    {
                        "kind": "image",
                        "text": "",
                        "level": None,
                        "confidence": 1.0,
                        "anchors": [
                            {
                                "part_no": 1,
                                "kind": "NODE",
                                "node_path": node_path,
                            }
                        ],
                        "asset": {
                            "data": data,
                            "mime_type": mime_type,
                            "extension": extension,
                            "caption": caption,
                            "confidence": 1.0,
                        },
                    }
                )
                continue

            if name == "table":
                buffer = io.StringIO(newline="")
                writer = csv.writer(buffer, lineterminator="\n")
                for row in element.find_all("tr"):
                    if row.find_parent("table") is not element:
                        continue
                    cells = row.find_all(["th", "td"], recursive=False)
                    if cells:
                        writer.writerow(
                            [cell.get_text(" ", strip=True) for cell in cells]
                        )
                data = buffer.getvalue().encode("utf-8")
                if not data.strip():
                    continue
                items.append(
                    {
                        "kind": "table",
                        "text": "",
                        "level": None,
                        "confidence": 1.0,
                        "anchors": [
                            {
                                "part_no": 1,
                                "kind": "NODE",
                                "node_path": node_path,
                            }
                        ],
                        "asset": {
                            "data": data,
                            "mime_type": "text/csv",
                            "extension": "csv",
                            "caption": "HTML 表格",
                            "confidence": 1.0,
                        },
                    }
                )
                continue

            text = element.get_text("\n" if name == "pre" else " ", strip=True)
            if not text:
                continue

            if name in {"h1", "h2", "h3", "h4", "h5", "h6"}:
                kind = "heading"
                level = int(name[1])
            elif name == "li":
                kind = "list"
                level = None
            elif name == "pre":
                kind = "code"
                level = None
            else:
                kind = "paragraph"
                level = None

            items.append(
                {
                    "kind": kind,
                    "text": text,
                    "level": level,
                    "confidence": 1.0,
                    "anchors": [
                        {
                            "part_no": 1,
                            "kind": "NODE",
                            "node_path": node_path,
                        }
                    ],
                }
            )

        if not items:
            raise ValueError("no HTML content")
        return BatchResult(
            parts=[{"unit": "file", "items": items}],
            units=("file",),
            used_ocr=False,
        )

    def _parse_xlsx(self, source: Path) -> BatchResult:
        from openpyxl import load_workbook

        workbook = load_workbook(str(source), read_only=False, data_only=False)
        items: list[dict] = []
        try:
            for sheet in workbook.worksheets:
                max_row = sheet.max_row or 0
                max_column = sheet.max_column or 0
                if max_row == 0 or max_column == 0:
                    continue
                merged = [str(cell_range) for cell_range in sheet.merged_cells.ranges]
                caption = f"工作表 {sheet.title}"
                if merged:
                    caption += "；合并区域: " + ", ".join(merged)

                buffer = io.StringIO(newline="")
                writer = csv.writer(buffer, lineterminator="\n")
                for row in sheet.iter_rows(values_only=True):
                    cleaned_row = []
                    for value in row:
                        if value is None:
                            cleaned_row.append("")
                        elif isinstance(value, str):
                            cleaned_row.append(
                                re.sub(r"_x000D_(?:\r?\n)?", "\n", value).replace("\r", "\n")
                            )
                        else:
                            cleaned_row.append(value)
                    writer.writerow(cleaned_row)
                data = buffer.getvalue().encode("utf-8")

                items.append(
                    {
                        "kind": "table",
                        "text": "",
                        "level": None,
                        "confidence": 1.0,
                        "anchors": [
                            {
                                "part_no": 1,
                                "kind": "GRID",
                                "sheet_name": sheet.title,
                                "cell_range": (
                                    f"A1:{_column_label(max_column)}{max_row}"
                                ),
                            }
                        ],
                        "asset": {
                            "data": data,
                            "mime_type": "text/csv",
                            "extension": "csv",
                            "caption": caption,
                            "confidence": 1.0,
                        },
                    }
                )
        finally:
            workbook.close()

        if not items:
            raise ValueError("no XLSX content")
        return BatchResult(
            parts=[{"unit": "file", "items": items}],
            units=("file",),
            used_ocr=False,
        )

    def _get_pptx_office_bundle(self, source: Path) -> tuple[Path, Path] | None:
        resolved = source.resolve()
        try:
            stat = resolved.stat()
        except OSError:
            return None
        cache_key = (str(resolved), stat.st_mtime_ns, stat.st_size)

        with self._pptx_pdf_lock:
            cached = self._pptx_pdf_cache.get(cache_key)
            if cached is not None and cached[0].is_file():
                self._pptx_pdf_cache.move_to_end(cache_key)
                return cached[0], cached[1]

        staged_dir: Path | None = None
        convert_input = resolved
        shapes_dir = Path(tempfile.mkdtemp(prefix="parsedock_pptx_shapes_"))
        try:
            if resolved.suffix.lower() not in {".ppt", ".pptx"}:
                staged_dir = Path(tempfile.mkdtemp(prefix="parsedock_pptx_src_"))
                convert_input = staged_dir / f"{resolved.stem}.pptx"
                shutil.copy2(resolved, convert_input)
            pdf_path, pdf_dir = _convert_legacy_office(
                convert_input, ".pdf", shapes_dir=shapes_dir
            )
            final_shapes_dir = pdf_dir / "ole_shapes"
            if shapes_dir.is_dir():
                shutil.move(str(shapes_dir), str(final_shapes_dir))
            else:
                final_shapes_dir.mkdir(parents=True, exist_ok=True)
        except Exception as error:
            LOGGER.warning("PPTX 预览导出失败 (%s): %s", source.name, error)
            shutil.rmtree(shapes_dir, ignore_errors=True)
            return None
        finally:
            if staged_dir is not None:
                shutil.rmtree(staged_dir, ignore_errors=True)

        evicted: list[Path] = []
        with self._pptx_pdf_lock:
            old = self._pptx_pdf_cache.pop(cache_key, None)
            if old is not None:
                evicted.append(old[2])
            self._pptx_pdf_cache[cache_key] = (pdf_path, final_shapes_dir, pdf_dir)
            while len(self._pptx_pdf_cache) > 2:
                _, (_, _, old_dir) = self._pptx_pdf_cache.popitem(last=False)
                evicted.append(old_dir)
        for old_dir in evicted:
            shutil.rmtree(old_dir, ignore_errors=True)
        return pdf_path, final_shapes_dir

    def _render_pptx_previews(
        self, source: Path, pages: list[int]
    ) -> tuple[dict[int, bytes], Path | None]:
        if not pages or os.environ.get("PARSEDOCK_SKIP_OFFICE_PREVIEW") == "1":
            return {}, None
        bundle = self._get_pptx_office_bundle(source)
        if bundle is None:
            return {}, None
        pdf_path, shapes_dir = bundle
        return self._render_preview_fallback(pdf_path, pages), shapes_dir

    def _parse_pptx(self, source: Path, pages=()) -> BatchResult:
        from pptx import Presentation
        from pptx.enum.shapes import MSO_SHAPE_TYPE, PP_PLACEHOLDER

        presentation = Presentation(str(source))
        slides = list(presentation.slides)
        target_pages = list(pages) if pages else list(range(1, len(slides) + 1))
        slide_previews, ole_shapes_dir = self._render_pptx_previews(
            source, target_pages
        )
        width = float(presentation.slide_width)
        height = float(presentation.slide_height)
        ignored_placeholders = {
            PP_PLACEHOLDER.DATE,
            PP_PLACEHOLDER.SLIDE_NUMBER,
            PP_PLACEHOLDER.FOOTER,
            PP_PLACEHOLDER.HEADER,
        }
        parts: list[dict] = []

        for page_no in target_pages:
            slide = slides[page_no - 1]
            slide_png = slide_previews.get(page_no)
            shapes = list(_iter_pptx_shapes(slide.shapes))

            # 第一遍：识别由多个矢量线条/自由曲线/空几何框及紧凑图节点（如 A/B/C/D/E/H）组成的示意图区域
            vector_primitives: list[list[float]] = []
            bridge_nodes: list[list[float]] = []
            for shape, scale_x, scale_y, offset_x, offset_y in shapes:
                if getattr(shape, "is_placeholder", False):
                    continue
                is_vector = shape.shape_type in {
                    MSO_SHAPE_TYPE.LINE,
                    MSO_SHAPE_TYPE.FREEFORM,
                } or (
                    shape.shape_type == MSO_SHAPE_TYPE.AUTO_SHAPE
                    and (
                        not getattr(shape, "has_text_frame", False)
                        or not shape.text_frame.text.strip()
                    )
                )
                if is_vector:
                    raw_box = _shape_bbox(
                        shape,
                        width,
                        height,
                        scale_x,
                        scale_y,
                        offset_x,
                        offset_y,
                        allow_degenerate=True,
                    )
                    if raw_box is not None:
                        vector_primitives.append(raw_box)
                    continue
                if shape.shape_type == MSO_SHAPE_TYPE.AUTO_SHAPE and getattr(
                    shape, "has_text_frame", False
                ):
                    txt = shape.text_frame.text.strip()
                    if txt and "\n" not in txt and len(txt) <= 12:
                        node_box = _shape_bbox(
                            shape, width, height, scale_x, scale_y, offset_x, offset_y
                        )
                        if (
                            node_box is not None
                            and (node_box[2] - node_box[0])
                            * (node_box[3] - node_box[1])
                            < 0.04
                        ):
                            bridge_nodes.append(node_box)

            diagram_boxes = (
                _cluster_pptx_vector_diagrams(
                    vector_primitives, bridge_nodes=bridge_nodes
                )
                if slide_png is not None
                else []
            )
            diagram_expanded = [list(box) for box in diagram_boxes]
            absorbed_indices: set[int] = set()

            # 吸收落入示意图包围框内的短坐标/图节点标签与紧凑曲线公式标注
            if diagram_boxes:
                for idx, (shape, scale_x, scale_y, offset_x, offset_y) in enumerate(
                    shapes
                ):
                    if getattr(shape, "is_placeholder", False):
                        continue
                    bbox = _shape_bbox(
                        shape, width, height, scale_x, scale_y, offset_x, offset_y
                    )
                    if bbox is None:
                        continue
                    is_short_label = False
                    if getattr(shape, "has_text_frame", False) and not getattr(
                        shape, "has_table", False
                    ):
                        txt = shape.text_frame.text.strip()
                        if txt and "\n" not in txt and len(txt) <= 12:
                            is_short_label = True
                    is_compact_ole = (
                        shape.shape_type
                        in {
                            MSO_SHAPE_TYPE.EMBEDDED_OLE_OBJECT,
                            MSO_SHAPE_TYPE.LINKED_OLE_OBJECT,
                        }
                        and (bbox[2] - bbox[0]) < 0.20
                    )
                    if not (is_short_label or is_compact_ole):
                        continue
                    for d_idx, d_box in enumerate(diagram_boxes):
                        if _center_inside(bbox, d_box, margin=0.05):
                            absorbed_indices.add(idx)
                            diagram_expanded[d_idx] = _union_bbox(
                                [diagram_expanded[d_idx], bbox]
                            )
                            break

            sortable_items: list[tuple[tuple[int, int, float, int], dict]] = []
            seq = 0

            for d_box in diagram_expanded:
                cropped = _crop_png_region(slide_png, d_box, pad=0.012)
                if not cropped:
                    continue
                seq += 1
                sortable_items.append(
                    (
                        (1, int(round(d_box[1] / 0.04)), d_box[0], seq),
                        {
                            "kind": "image",
                            "text": "",
                            "level": None,
                            "confidence": 1.0,
                            "anchors": [
                                {
                                    "part_no": 1,
                                    "kind": "PAGE",
                                    "page_no": page_no,
                                    "bbox": d_box,
                                }
                            ],
                            "asset": {
                                "data": cropped,
                                "mime_type": "image/png",
                                "extension": "png",
                                "caption": f"第 {page_no} 页示意图",
                                "confidence": 1.0,
                            },
                        },
                    )
                )

            for idx, (shape, scale_x, scale_y, offset_x, offset_y) in enumerate(
                shapes
            ):
                if idx in absorbed_indices:
                    continue
                if (
                    getattr(shape, "is_placeholder", False)
                    and shape.placeholder_format.type in ignored_placeholders
                ):
                    continue
                bbox = _shape_bbox(
                    shape,
                    width,
                    height,
                    scale_x,
                    scale_y,
                    offset_x,
                    offset_y,
                )
                if bbox is None:
                    continue
                anchor = {
                    "part_no": 1,
                    "kind": "PAGE",
                    "page_no": page_no,
                    "bbox": bbox,
                }

                if getattr(shape, "has_table", False):
                    buffer = io.StringIO(newline="")
                    writer = csv.writer(buffer, lineterminator="\n")
                    for row in shape.table.rows:
                        writer.writerow([cell.text.strip() for cell in row.cells])
                    seq += 1
                    sortable_items.append(
                        (
                            (1, int(round(bbox[1] / 0.04)), bbox[0], seq),
                            {
                                "kind": "table",
                                "text": "",
                                "level": None,
                                "confidence": 1.0,
                                "anchors": [anchor],
                                "asset": {
                                    "data": buffer.getvalue().encode("utf-8"),
                                    "mime_type": "text/csv",
                                    "extension": "csv",
                                    "caption": f"第 {page_no} 页表格",
                                    "confidence": 1.0,
                                },
                            },
                        )
                    )
                    continue

                if getattr(shape, "has_chart", False):
                    buffer = io.StringIO(newline="")
                    writer = csv.writer(buffer, lineterminator="\n")
                    chart = shape.chart
                    plot = chart.plots[0]
                    series_list = list(plot.series)
                    writer.writerow(
                        [""] + [str(series.name or "") for series in series_list]
                    )
                    for index, category in enumerate(plot.categories):
                        row = [str(category)]
                        for series in series_list:
                            values = list(series.values)
                            row.append(
                                ""
                                if index >= len(values) or values[index] is None
                                else values[index]
                            )
                        writer.writerow(row)
                    seq += 1
                    sortable_items.append(
                        (
                            (1, int(round(bbox[1] / 0.04)), bbox[0], seq),
                            {
                                "kind": "table",
                                "text": "",
                                "level": None,
                                "confidence": 1.0,
                                "anchors": [anchor],
                                "asset": {
                                    "data": buffer.getvalue().encode("utf-8"),
                                    "mime_type": "text/csv",
                                    "extension": "csv",
                                    "caption": f"第 {page_no} 页图表",
                                    "confidence": 1.0,
                                },
                            },
                        )
                    )
                    continue

                if shape.shape_type in {
                    MSO_SHAPE_TYPE.EMBEDDED_OLE_OBJECT,
                    MSO_SHAPE_TYPE.LINKED_OLE_OBJECT,
                }:
                    exported_png = (
                        ole_shapes_dir / f"{page_no}_{shape.shape_id}.png"
                        if ole_shapes_dir is not None
                        else None
                    )
                    ole_png = _extract_ole_blip_png(
                        shape,
                        slide.part,
                        slide_png,
                        bbox,
                        exported_png_path=exported_png,
                    )
                    if not ole_png:
                        continue
                    is_formula = _is_ole_formula_shape(shape)
                    seq += 1
                    sortable_items.append(
                        (
                            (1, int(round(bbox[1] / 0.04)), bbox[0], seq),
                            {
                                "kind": "formula" if is_formula else "image",
                                "text": "",
                                "level": None,
                                "confidence": 1.0,
                                "anchors": [anchor],
                                "asset": {
                                    "data": ole_png,
                                    "mime_type": "image/png",
                                    "extension": "png",
                                    "caption": (
                                        f"第 {page_no} 页公式"
                                        if is_formula
                                        else f"第 {page_no} 页嵌入对象"
                                    ),
                                    "confidence": 1.0,
                                },
                            },
                        )
                    )
                    continue

                if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
                    image = shape.image
                    extension = (getattr(image, "ext", "png") or "png").lower()
                    pic_bytes, pic_mime, pic_ext = _normalize_pptx_picture(
                        image.blob,
                        getattr(image, "content_type", "image/png"),
                        extension,
                        slide_png,
                        bbox,
                    )
                    seq += 1
                    sortable_items.append(
                        (
                            (1, int(round(bbox[1] / 0.04)), bbox[0], seq),
                            {
                                "kind": "image",
                                "text": "",
                                "level": None,
                                "confidence": 1.0,
                                "anchors": [anchor],
                                "asset": {
                                    "data": pic_bytes,
                                    "mime_type": pic_mime,
                                    "extension": pic_ext,
                                    "caption": f"第 {page_no} 页图片",
                                    "confidence": 1.0,
                                },
                            },
                        )
                    )
                    continue

                if getattr(shape, "has_text_frame", False):
                    omml_nodes = shape._element.xpath(".//*[local-name()='oMath']")
                    text = shape.text_frame.text.strip()
                    if text:
                        is_title = (
                            getattr(shape, "is_placeholder", False)
                            and shape.placeholder_format.type
                            in {PP_PLACEHOLDER.TITLE, PP_PLACEHOLDER.CENTER_TITLE}
                        )
                        if not is_title and "\n" not in text and len(text) <= 40:
                            first_para = (
                                shape.text_frame.paragraphs[0]
                                if shape.text_frame.paragraphs
                                else None
                            )
                            font_pt = None
                            if first_para is not None:
                                if first_para.font.size is not None:
                                    font_pt = first_para.font.size.pt
                                elif (
                                    first_para.runs
                                    and first_para.runs[0].font.size is not None
                                ):
                                    font_pt = first_para.runs[0].font.size.pt
                            if font_pt is not None and font_pt >= 28.0:
                                is_title = True
                        seq += 1
                        sortable_items.append(
                            (
                                (
                                    0 if is_title else 1,
                                    int(round(bbox[1] / 0.04)),
                                    bbox[0],
                                    seq,
                                ),
                                {
                                    "kind": "heading" if is_title else "paragraph",
                                    "text": text,
                                    "level": 1 if is_title else None,
                                    "confidence": 1.0,
                                    "anchors": [anchor],
                                },
                            )
                        )
                    elif omml_nodes:
                        latex_expr = _omml_to_latex(omml_nodes[0]).strip()
                        if latex_expr:
                            asset_payload = {
                                "data": latex_expr.encode("utf-8"),
                                "mime_type": "text/latex",
                                "extension": "tex",
                                "caption": f"第 {page_no} 页公式",
                                "confidence": 1.0,
                            }
                        else:
                            cropped = _crop_png_region(slide_png, bbox, pad=0.008)
                            if cropped:
                                asset_payload = {
                                    "data": cropped,
                                    "mime_type": "image/png",
                                    "extension": "png",
                                    "caption": f"第 {page_no} 页公式",
                                    "confidence": 1.0,
                                }
                            else:
                                from lxml import etree

                                asset_payload = {
                                    "data": etree.tostring(
                                        omml_nodes[0], encoding="utf-8"
                                    ),
                                    "mime_type": "application/xml",
                                    "extension": "xml",
                                    "caption": f"第 {page_no} 页公式",
                                    "confidence": 1.0,
                                }
                        seq += 1
                        sortable_items.append(
                            (
                                (1, int(round(bbox[1] / 0.04)), bbox[0], seq),
                                {
                                    "kind": "formula",
                                    "text": "",
                                    "level": None,
                                    "confidence": 1.0,
                                    "anchors": [anchor],
                                    "asset": asset_payload,
                                },
                            )
                        )

            sortable_items.sort(key=lambda pair: pair[0])
            items = [item for _, item in sortable_items]

            part_payload: dict[str, Any] = {
                "page_no": page_no,
                "width": width,
                "height": height,
                "items": items,
            }
            if slide_png:
                part_payload["preview"] = slide_png
            parts.append(part_payload)

        if not parts:
            raise ValueError("no PPTX slides")
        return BatchResult(
            parts=parts,
            units=tuple(str(page_no) for page_no in target_pages),
            used_ocr=False,
        )

    def _parse_text(self, source: Path, markdown: bool) -> BatchResult:
        items = _blocks_from_text(_read_text(source), markdown=markdown)
        if not items:
            raise ValueError("no text blocks")
        return BatchResult(
            parts=[{"unit": "file", "items": items}],
            units=("file",),
            used_ocr=False,
        )

    def _parse_csv(self, source: Path) -> BatchResult:
        data = source.read_bytes()
        text = _read_text(source)
        try:
            dialect = csv.Sniffer().sniff(text[:4096])
            rows = list(csv.reader(io.StringIO(text), dialect))
        except csv.Error:
            rows = list(csv.reader(io.StringIO(text)))

        rows = [row for row in rows if any(cell.strip() for cell in row)]
        if not rows:
            raise ValueError("empty CSV")
        columns = max(len(row) for row in rows)
        if columns == 0:
            raise ValueError("empty CSV")

        cell_range = f"A1:{_column_label(columns)}{len(rows)}"
        item = {
            "kind": "table",
            "text": "",
            "level": None,
            "confidence": 1.0,
            "anchors": [
                {
                    "part_no": 1,
                    "kind": "GRID",
                    "cell_range": cell_range,
                }
            ],
            "asset": {
                "data": data,
                "mime_type": "text/csv",
                "extension": "csv",
                "caption": "CSV 表格",
                "confidence": 1.0,
            },
        }
        return BatchResult(
            parts=[{"unit": "file", "items": [item]}],
            units=("file",),
            used_ocr=False,
        )

    def probe(self, stream: BinaryIO) -> Detection:
        data = stream.read()
        if not data:
            raise UnsupportedFormatError("empty file")

        suffix = Path(str(getattr(stream, "name", ""))).suffix.lower()

        if data.startswith(PDF_MAGIC):
            try:
                pdf = pdfium.PdfDocument(data)
            except Exception as exc:
                raise UnsupportedFormatError("corrupt PDF") from exc
            try:
                page_count = len(pdf)
                if page_count == 0:
                    raise UnsupportedFormatError("empty PDF")

                routes: list[str] = []
                for index in range(page_count):
                    page = pdf[index]
                    textpage = page.get_textpage()
                    text = textpage.get_text_range().strip()
                    routes.append("TEXT" if text else "OCR")

                if all(route == "TEXT" for route in routes):
                    route = "TEXT"
                    actions = {"SWITCH_OCR"}
                elif all(route == "OCR" for route in routes):
                    route = "OCR"
                    actions = {"ENHANCE_OCR"}
                else:
                    route = "MIXED"
                    actions = {"SWITCH_OCR", "ENHANCE_OCR"}

                return Detection(
                    format_code="PDF",
                    route_code=route,
                    page_routes=routes,
                    actions=actions,
                )
            finally:
                pdf.close()

        if suffix == ".pdf":
            raise UnsupportedFormatError("invalid PDF signature")

        image_info = _detect_image_format(data)
        if image_info is not None:
            return Detection(
                format_code=image_info[0],
                route_code="OCR",
                page_routes=["OCR"],
                actions={"ENHANCE_OCR"},
            )

        if suffix in _IMAGE_SUFFIXES:
            raise UnsupportedFormatError("invalid image signature")

        ooxml_suffix = _sniff_ooxml_suffix(data)
        if ooxml_suffix is not None:
            if suffix in {".docx", ".xlsx", ".pptx"} and suffix != ooxml_suffix:
                raise UnsupportedFormatError("OOXML format mismatch")
            suffix = ooxml_suffix
        elif suffix in {".docx", ".xlsx", ".pptx"}:
            raise UnsupportedFormatError("invalid OOXML archive")

        ole_suffix = _sniff_ole_suffix(data, suffix)
        if ole_suffix is not None:
            suffix = ole_suffix
        elif suffix in {".doc", ".xls", ".ppt"}:
            raise UnsupportedFormatError("invalid legacy Office file")

        if suffix == ".pptx":
            from pptx import Presentation

            try:
                presentation = Presentation(io.BytesIO(data))
            except Exception as exc:
                raise UnsupportedFormatError("corrupt PPTX") from exc
            slide_count = len(presentation.slides)
            return Detection(
                format_code="PPTX",
                route_code="NATIVE",
                page_routes=["NATIVE"] * slide_count,
                actions=set(),
            )

        if suffix == ".ppt":
            from pptx import Presentation

            stream_name = str(getattr(stream, "name", ""))
            source_path = Path(stream_name) if stream_name else None
            staging_dir: Path | None = None
            if source_path is None or not source_path.is_file():
                staging_dir = Path(tempfile.mkdtemp(prefix="parsedock_ppt_probe_"))
                source_path = staging_dir / "input.ppt"
                source_path.write_bytes(data)
            try:
                target, temp_dir = _convert_legacy_office(source_path, ".pptx")
                try:
                    presentation = Presentation(str(target))
                    slide_count = len(presentation.slides)
                finally:
                    shutil.rmtree(temp_dir, ignore_errors=True)
            finally:
                if staging_dir is not None:
                    shutil.rmtree(staging_dir, ignore_errors=True)
            return Detection(
                format_code="PPT",
                route_code="NATIVE",
                page_routes=["NATIVE"] * slide_count,
                actions=set(),
            )

        if suffix not in _NATIVE_FORMAT_BY_SUFFIX:
            sniffed = _sniff_text_suffix(data)
            if sniffed is not None:
                suffix = sniffed

        native_format = _NATIVE_FORMAT_BY_SUFFIX.get(suffix)
        if native_format is not None:
            return Detection(
                format_code=native_format,
                route_code="NATIVE",
                page_routes=[],
                actions=set(),
            )

        raise UnsupportedFormatError("unsupported format")

    def parse_once(self, source: Path, batch: Batch) -> BatchResult:
        if batch.route == "NATIVE":
            return self._parse_native(source, batch.pages)
        if batch.route not in {"TEXT", "OCR"}:
            raise NotImplementedError(
                f"parse_once supports TEXT, OCR and NATIVE, got {batch.route}"
            )

        ocr = batch.route == "OCR"
        enhance = ocr and batch.action == "ENHANCE_OCR"
        pages = list(batch.pages)
        if not pages:
            raise ValueError("parse_once requires a non-empty page list")

        convert_source, temp_dir, page_range, page_rotations, cached_ocr = (
            self._prepare_docling_input(source, pages, ocr=ocr, enhance=enhance)
        )
        try:
            convert_kwargs = {}
            if page_range is not None:
                convert_kwargs["page_range"] = page_range
            result = self._get_converter(ocr).convert(
                convert_source,
                **convert_kwargs,
            )
        finally:
            if temp_dir is not None:
                shutil.rmtree(temp_dir, ignore_errors=True)

        document = result.document
        if ocr:
            page_confidences = dict(cached_ocr[0])
            page_spans = dict(cached_ocr[1])
            page_warnings = dict(cached_ocr[2])
            # 仅对未命中缓存（如增强重试或低字数空白页）的页补跑一次全分辨率 OCR 统计
            missing_pages = [
                page_no
                for page_no in pages
                if enhance or page_no not in page_confidences
            ]
            if missing_pages:
                extra_conf, extra_spans, extra_warnings = self._page_ocr_details(
                    source,
                    missing_pages,
                    enhance=enhance,
                    rotations=page_rotations,
                )
                page_confidences.update(extra_conf)
                page_spans.update(extra_spans)
                page_warnings.update(extra_warnings)
        else:
            page_confidences, page_spans, page_warnings = {}, {}, {}
        page_texts = {page_no: "" for page_no in pages}
        for text_item in document.texts:
            for provenance in getattr(text_item, "prov", None) or []:
                if provenance.page_no in page_texts:
                    page_texts[provenance.page_no] += " " + str(text_item.text)
        pdf_lines = (
            _pdf_text_lines(source, pages)
            if source.suffix.lower() == ".pdf" and not ocr
            else None
        )

        fallback_previews: dict[int, bytes] | None = None
        parts_by_page: dict[int, dict] = {}
        for page_no in pages:
            page = document.pages.get(page_no)
            if page is None:
                raise ValueError(f"page {page_no} is missing from conversion")
            preview_bytes: bytes | None = None
            page_image_obj = getattr(page, "image", None)
            pil_image = getattr(page_image_obj, "pil_image", None)
            if pil_image is not None:
                try:
                    preview_bytes = _encode_preview_png(pil_image)
                except Exception:
                    preview_bytes = None
            if preview_bytes is None:
                if fallback_previews is None:
                    fallback_previews = self._render_preview_fallback(
                        source, pages, rotations=page_rotations
                    )
                preview_bytes = fallback_previews.get(page_no)

            parts_by_page[page_no] = {
                "page_no": page_no,
                "width": float(page.size.width),
                "height": float(page.size.height),
                "items": [],
                **({"preview": preview_bytes} if preview_bytes else {}),
                **(
                    {"low_quality_reason": page_warnings[page_no]}
                    if page_no in page_warnings
                    else {}
                ),
            }

        for item, _level in document.iterate_items(traverse_pictures=False):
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

                block_confidence = (
                    _block_ocr_confidence(anchors, page_spans, page_confidences)
                    if ocr
                    else 0.9
                )
                asset_confidence = (
                    block_confidence if block_confidence is not None else 0.9
                )
                asset_payload = {
                    "data": data,
                    "mime_type": mime_type,
                    "extension": extension,
                    "caption": caption,
                    "confidence": asset_confidence,
                }
                text = ""
                confidence = asset_confidence
                heading_level = None
            else:
                kind = _KIND_BY_LABEL.get(label)
                if kind is None:
                    continue
                raw_text = _normalize_symbol_pua(str(getattr(item, "text", "")).strip())
                # 标题通常单行且保留有意义空格（如“第 1 页 巡检记录”），仅对正文/列表/OCR 清理折行空格
                text = raw_text if (kind == "heading" and not ocr) else _clean_cjk_spacing(raw_text)
                if source.suffix.lower() == ".pdf":
                    text = _restore_cjk_quotes(text)
                if ocr and kind == "heading":
                    text = _clean_ocr_heading(text)
                if not text:
                    continue
                if kind == "list" and getattr(item, "enumerated", False):
                    marker = str(getattr(item, "marker", "") or "").strip()
                    if marker and not text.startswith(marker):
                        text = f"{marker} {text}"
                heading_level = None
                if kind == "heading":
                    heading_level = int(getattr(item, "level", 1) or 1)
                    if _PAGE_BODY_HEADING_RE.match(text):
                        heading_level = 2
                confidence = (
                    _block_ocr_confidence(anchors, page_spans, page_confidences)
                    if ocr
                    else 1.0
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

        if not ocr:
            picture_pages = {
                int(provenance.page_no)
                for picture in document.pictures
                for provenance in (getattr(picture, "prov", None) or [])
            }
            if picture_pages:
                pdf = pdfium.PdfDocument(str(source))
                try:
                    engine = self._get_rapidocr()
                    for page_no in pages:
                        if page_no not in picture_pages:
                            continue
                        page = pdf[page_no - 1]
                        page_image = page.render(scale=2).to_pil()
                        result = engine(page_image)
                        texts = getattr(result, "txts", None) or ()
                        scores = getattr(result, "scores", None) or ()
                        boxes = getattr(result, "boxes", None)
                        if boxes is None:
                            boxes = ()
                        page_normalized = re.sub(
                            r"[\s\W_]+", "", page_texts.get(page_no, "")
                        )
                        missing_boxes = []
                        missing_texts = []
                        for text, score, box in zip(texts, scores, boxes):
                            normalized = re.sub(r"[\s\W_]+", "", str(text))
                            if (
                                len(normalized) >= 6
                                and float(score) >= 0.5
                                and normalized not in page_normalized
                            ):
                                missing_boxes.append(box)
                                missing_texts.append(normalized)

                        if len(missing_texts) < 2 or sum(
                            len(text) for text in missing_texts
                        ) < 20:
                            continue
                        width, height = page_image.size
                        x1 = max(
                            0,
                            int(
                                min(
                                    min(point[0] for point in box)
                                    for box in missing_boxes
                                )
                            ),
                        )
                        y1 = max(
                            0,
                            int(
                                min(
                                    min(point[1] for point in box)
                                    for box in missing_boxes
                                )
                            ),
                        )
                        x2 = min(
                            width,
                            int(
                                max(
                                    max(point[0] for point in box)
                                    for box in missing_boxes
                                )
                            )
                            + 1,
                        )
                        y2 = min(
                            height,
                            int(
                                max(
                                    max(point[1] for point in box)
                                    for box in missing_boxes
                                )
                            )
                            + 1,
                        )
                        if x1 >= x2 or y1 >= y2:
                            continue

                        crop = page_image.crop((x1, y1, x2, y2))
                        buffer = io.BytesIO()
                        crop.save(buffer, format="PNG")
                        parts_by_page[page_no]["items"].append(
                            {
                                "kind": "image",
                                "text": "",
                                "level": None,
                                "confidence": 0.2,
                                "anchors": [
                                    {
                                        "part_no": 1,
                                        "kind": "PAGE",
                                        "page_no": page_no,
                                        "bbox": [
                                            round(x1 / width, 6),
                                            round(y1 / height, 6),
                                            round(x2 / width, 6),
                                            round(y2 / height, 6),
                                        ],
                                    }
                                ],
                                "asset": {
                                    "data": buffer.getvalue(),
                                    "mime_type": "image/png",
                                    "extension": "png",
                                    "caption": f"第 {page_no} 页图片（检测到未提取文字）",
                                    "confidence": 0.9,
                                },
                            }
                        )
                finally:
                    pdf.close()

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
                    for item in _prepare_page_items(
                        parts_by_page[page_no]["items"],
                        pdf_lines.get(page_no) if pdf_lines is not None else None,
                    )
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
        low_quality_pages: dict[int, str] = {}
        heading_stack: list[tuple[int, int]] = []
        (directory / "assets").mkdir(parents=True, exist_ok=True)

        for result in results:
            for part in result.parts:
                part_page = part.get("page_no")
                page_no = int(part_page) if part_page is not None else None
                if page_no is not None and part.get("low_quality_reason"):
                    low_quality_pages[page_no] = str(part["low_quality_reason"])
                preview_data = part.get("preview")
                if isinstance(preview_data, (bytes, bytearray)) and preview_data and page_no is not None:
                    previews_dir = directory / "previews"
                    previews_dir.mkdir(parents=True, exist_ok=True)
                    (previews_dir / f"{page_no}.png").write_bytes(bytes(preview_data))
                part_unit = str(part.get("unit") or "file")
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
                        if _PAGE_BODY_HEADING_RE.match(str(item.get("text", ""))):
                            parent_no = None
                        heading_stack.append((heading_level, block_no))
                    elif heading_stack:
                        parent_no = heading_stack[-1][1]

                    text = _normalize_symbol_pua(item["text"])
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
                                "caption": payload.get(
                                    "caption",
                                    (
                                        f"第 {page_no} 页资产"
                                        if page_no is not None
                                        else "原生资产"
                                    ),
                                ),
                                "confidence": payload.get("confidence", 0.9),
                            }
                        )
                        text = f"[[asset:{block_no}]]"
                    elif _ASSET_PLACEHOLDER_RE.fullmatch(text.strip()):
                        # 原文若字面包含独立 [[asset:N]]，用行内代码标记避免与 IR 资产占位符冲突
                        text = f"`{text.strip()}`"

                    anchors = [dict(anchor) for anchor in item.get("anchors", [])]
                    unit_pages = sorted(
                        {
                            str(anchor["page_no"])
                            for anchor in anchors
                            if anchor.get("kind") == "PAGE"
                        }
                    )
                    block_units[block_no] = tuple(unit_pages) or (
                        (str(page_no),) if page_no is not None else (part_unit,)
                    )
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

                    prev_table_idx: int | None = None
                    continuation_idx: int | None = None
                    if len(blocks) >= 2 and blocks[-1]["type"] == "table" and len(assets) >= 2:
                        if blocks[-2]["type"] == "table" and assets[-2]["block_no"] == blocks[-2]["block_no"]:
                            prev_table_idx = len(blocks) - 2
                        elif (
                            len(blocks) >= 3
                            and blocks[-3]["type"] == "table"
                            and assets[-2]["block_no"] == blocks[-3]["block_no"]
                            and blocks[-2]["type"] in {"heading", "paragraph"}
                            and len(blocks[-2]["text"]) <= 40
                            and _CONTINUATION_TABLE_RE.search(blocks[-2]["text"])
                        ):
                            prev_table_idx = len(blocks) - 3
                            continuation_idx = len(blocks) - 2

                    if (
                        prev_table_idx is not None
                        and assets[-1]["block_no"] == block_no
                    ):
                        previous = blocks[prev_table_idx]
                        current = blocks[-1]
                        previous_asset = assets[-2]
                        current_asset = assets[-1]
                        previous_pages = [
                            anchor["page_no"]
                            for anchor in previous["anchors"]
                            if anchor.get("kind") == "PAGE"
                        ]
                        current_pages = [
                            anchor["page_no"]
                            for anchor in current["anchors"]
                            if anchor.get("kind") == "PAGE"
                        ]
                        if (
                            previous_pages
                            and current_pages
                            and max(previous_pages) + 1 == min(current_pages)
                            and previous_asset["mime_type"] == "text/csv"
                            and current_asset["mime_type"] == "text/csv"
                        ):
                            previous_text = (
                                directory / previous_asset["path"]
                            ).read_text("utf-8")
                            current_text = (
                                directory / current_asset["path"]
                            ).read_text("utf-8")
                            previous_rows = list(csv.reader(io.StringIO(previous_text)))
                            current_rows = list(csv.reader(io.StringIO(current_text)))
                            if (
                                previous_rows
                                and current_rows
                                and len(previous_rows[0]) == len(current_rows[0])
                            ):
                                if (
                                    len(previous_rows) > 1
                                    and previous_rows[0] == current_rows[0]
                                ):
                                    current_rows = current_rows[1:]
                                buffer = io.StringIO(newline="")
                                writer = csv.writer(buffer, lineterminator="\n")
                                for row in [*previous_rows, *current_rows]:
                                    writer.writerow(row)
                                (directory / previous_asset["path"]).write_bytes(
                                    buffer.getvalue().encode("utf-8")
                                )
                                (directory / current_asset["path"]).unlink(
                                    missing_ok=True
                                )
                                previous["anchors"].extend(current["anchors"])
                                for part_no, anchor in enumerate(
                                    previous["anchors"], start=1
                                ):
                                    anchor["part_no"] = part_no
                                block_units[previous["block_no"]] = tuple(
                                    sorted(
                                        {
                                            *block_units[previous["block_no"]],
                                            *block_units[current["block_no"]],
                                        }
                                    )
                                )
                                if (
                                    previous["confidence"] is not None
                                    and current["confidence"] is not None
                                ):
                                    previous["confidence"] = min(
                                        previous["confidence"],
                                        current["confidence"],
                                    )
                                blocks.pop()
                                assets.pop()
                                block_units.pop(current["block_no"], None)
                                if continuation_idx is not None:
                                    cont_block = blocks.pop()
                                    block_units.pop(cont_block["block_no"], None)
                                    heading_stack = [
                                        entry
                                        for entry in heading_stack
                                        if entry[1] != cont_block["block_no"]
                                    ]
                                    if not heading_stack and previous["parent_no"] is not None:
                                        parent_block = next(
                                            (b for b in blocks if b["block_no"] == previous["parent_no"]),
                                            None,
                                        )
                                        if parent_block and parent_block.get("heading_level"):
                                            heading_stack.append(
                                                (parent_block["heading_level"], parent_block["block_no"])
                                            )

        if not blocks:
            raise ValueError("no blocks assembled")

        return Document(
            blocks=blocks,
            assets=assets,
            block_units=block_units,
            low_quality_pages=low_quality_pages,
        )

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
                elif _ASSET_PLACEHOLDER_RE.fullmatch(block["text"].strip()):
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
            block_no = block["block_no"]
            confidence = block.get("confidence")
            if confidence is not None:
                try:
                    value = float(confidence)
                except (TypeError, ValueError):
                    value = None
                if value is not None and value < 0.80 and block.get("anchors"):
                    warned_blocks.add(block_no)
                    if block.get("type") == "image" and value < 0.5:
                        issues.append(
                            {
                                "issue_no": len(issues) + 1,
                                "block_no": block_no,
                                "part_no": 1,
                                "rule_code": "MISSING_TEXT",
                                "severity": "WARN",
                                "reason": "图片区域检测到文字，但文本层缺失",
                            }
                        )
                    else:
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

            ratio = _garbled_ratio(str(block.get("text", "")))
            if ratio > 0.02:
                warned_blocks.add(block_no)
                issues.append(
                    {
                        "issue_no": len(issues) + 1,
                        "block_no": block_no,
                        "part_no": 1 if block.get("anchors") else None,
                        "rule_code": "GARBLED_TEXT",
                        "severity": "WARN",
                        "reason": f"乱码占比 {ratio:.0%}，超过 2%",
                    }
                )

        if document.low_quality_pages:
            warned_pages: set[int] = set()
            by_no = {b["block_no"]: b for b in document.blocks}
            for issue in issues:
                if issue.get("severity") != "WARN":
                    continue
                bn, pn = issue.get("block_no"), issue.get("part_no")
                blk = by_no.get(bn) if bn is not None else None
                if blk and pn and 1 <= pn <= len(blk["anchors"]):
                    anchor = blk["anchors"][pn - 1]
                    if anchor.get("kind") == "PAGE":
                        warned_pages.add(anchor["page_no"])

            for page_no, reason in sorted(document.low_quality_pages.items()):
                if page_no in warned_pages:
                    continue
                target = None
                for block in document.blocks:
                    for part_no, anchor in enumerate(block.get("anchors") or [], start=1):
                        if anchor.get("kind") == "PAGE" and anchor.get("page_no") == page_no:
                            target = (block["block_no"], part_no)
                            break
                    if target is not None:
                        break
                if target is not None:
                    warned_blocks.add(target[0])
                    issues.append(
                        {
                            "issue_no": len(issues) + 1,
                            "block_no": target[0],
                            "part_no": target[1],
                            "rule_code": "LOW_OCR",
                            "severity": "WARN",
                            "reason": reason,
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
