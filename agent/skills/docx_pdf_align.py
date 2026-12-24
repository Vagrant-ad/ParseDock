from __future__ import annotations

import csv
import io
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c
from PIL import Image

_TOC_LINE_RE = re.compile(r"(?:\.{4,}|…{2,}|·{4,})\s*\d*\s*$")
_TOC_ITEM_TEXT_RE = re.compile(r"^(.*?)\t+\s*([0-9ivxlcdmIVXLCDM]+)\s*$")
_AUTO_PREFIX_RE = re.compile(
    r"^[\s0-9A-Za-z一二三四五六七八九十百千.\-、·•◦▪■□()（）第章节条款]+$"
)
_QUOTE_TRANSLATION = str.maketrans(
    {
        "“": '"',
        "”": '"',
        "‘": "'",
        "’": "'",
        "–": "-",
        "—": "-",
        "−": "-",
    }
)


@dataclass
class _PdfPageIndex:
    page_no: int
    width: float
    height: float
    raw_text: str
    norm_str: str
    orig_indices: list[int]
    toc_flags: list[bool]
    image_boxes: list[list[float]]
    preview: bytes
    used_images: set[int] = field(default_factory=set)


def _encode_png(pil_image: Image.Image) -> bytes:
    buffer = io.BytesIO()
    pil_image.convert("RGB").save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def _normalize_text_with_map(raw_text: str) -> tuple[str, list[int]]:
    norm_chars: list[str] = []
    orig_indices: list[int] = []
    for idx, ch in enumerate(raw_text):
        if ch.isspace() or ch in {"\u00ad", "\ufeff", "\u200b"}:
            continue
        mapped = unicodedata.normalize("NFKC", ch).translate(_QUOTE_TRANSLATION).lower()
        for piece in mapped:
            if piece.isspace():
                continue
            norm_chars.append(piece)
            orig_indices.append(idx)
    return "".join(norm_chars), orig_indices


def _normalize_query(text: str) -> str:
    norm, _ = _normalize_text_with_map(text)
    return norm


def _mark_toc_flags(raw_text: str, orig_indices: list[int]) -> list[bool]:
    if not orig_indices:
        return []
    line_toc: list[bool] = [False] * len(raw_text)
    pos = 0
    for segment in raw_text.splitlines(keepends=True):
        seg_len = len(segment)
        if _TOC_LINE_RE.search(segment.rstrip("\r\n")):
            for i in range(pos, min(len(raw_text), pos + seg_len)):
                line_toc[i] = True
        pos += seg_len
    return [line_toc[idx] if idx < len(line_toc) else False for idx in orig_indices]


def _clamp_bbox(
    x1: float, y1: float, x2: float, y2: float, pad: float = 0.004
) -> list[float]:
    nx1 = max(0.0, min(1.0, x1 - pad))
    ny1 = max(0.0, min(1.0, y1 - pad))
    nx2 = max(0.0, min(1.0, x2 + pad))
    ny2 = max(0.0, min(1.0, y2 + pad))
    if nx2 <= nx1:
        nx2 = min(1.0, nx1 + 0.01)
        nx1 = max(0.0, nx2 - 0.01)
    if ny2 <= ny1:
        ny2 = min(1.0, ny1 + 0.01)
        ny1 = max(0.0, ny2 - 0.01)
    return [round(nx1, 6), round(ny1, 6), round(nx2, 6), round(ny2, 6)]


def _pdf_rect_to_norm(
    left: float,
    bottom: float,
    right: float,
    top: float,
    width: float,
    height: float,
    *,
    pad: float = 0.004,
) -> list[float]:
    if width <= 0 or height <= 0:
        return [0.05, 0.05, 0.95, 0.95]
    x1 = min(left, right) / width
    x2 = max(left, right) / width
    y1 = 1.0 - max(bottom, top) / height
    y2 = 1.0 - min(bottom, top) / height
    return _clamp_bbox(x1, y1, x2, y2, pad=pad)


def _union_bboxes(boxes: list[list[float]], *, pad: float = 0.0) -> list[float]:
    x1 = min(box[0] for box in boxes)
    y1 = min(box[1] for box in boxes)
    x2 = max(box[2] for box in boxes)
    y2 = max(box[3] for box in boxes)
    return _clamp_bbox(x1, y1, x2, y2, pad=pad)


def _span_bbox(
    tp: pdfium.PdfTextPage,
    page: _PdfPageIndex,
    norm_start: int,
    norm_end: int,
    *,
    expand_prefix_line: bool = False,
) -> list[float] | None:
    if norm_start < 0 or norm_end <= norm_start or norm_end > len(page.orig_indices):
        return None
    orig_start = page.orig_indices[norm_start]
    orig_end = page.orig_indices[norm_end - 1]
    if orig_end < orig_start:
        return None

    rect_count = tp.count_rects(orig_start, orig_end - orig_start + 1)
    rects: list[tuple[float, float, float, float]] = []
    for i in range(rect_count):
        left, bottom, right, top = tp.get_rect(i)
        if right > left and top > bottom:
            rects.append((left, bottom, right, top))

    if not rects:
        try:
            left, bottom, right, top = tp.get_charbox(orig_start, loose=True)
            if right > left and top > bottom:
                rects.append((left, bottom, right, top))
        except Exception:
            return None
    if not rects:
        return None

    min_l = min(r[0] for r in rects)
    min_b = min(r[1] for r in rects)
    max_r = max(r[2] for r in rects)
    max_t = max(r[3] for r in rects)

    # 标题/列表自动编号（如“3 需求分析”“3.1 用户角色”）在 PDF 中紧贴匹配文本左侧，同行向左扩框包入编号
    if expand_prefix_line and orig_start > 0:
        try:
            first_l, first_b, _, first_t = tp.get_charbox(orig_start, loose=True)
            line_h = max(4.0, first_t - first_b)
            scan_start = max(0, orig_start - 18)
            prefix_slice = page.raw_text[scan_start:orig_start]
            last_nl = max(prefix_slice.rfind("\n"), prefix_slice.rfind("\r"))
            if last_nl != -1:
                scan_start += last_nl + 1
                prefix_slice = page.raw_text[scan_start:orig_start]
            stripped_prefix = prefix_slice.strip()
            if stripped_prefix and _AUTO_PREFIX_RE.fullmatch(stripped_prefix):
                for char_idx in range(orig_start - 1, scan_start - 1, -1):
                    if page.raw_text[char_idx].isspace():
                        continue
                    cl, cb, cr, ct = tp.get_charbox(char_idx, loose=True)
                    if cr > cl and ct > cb and abs(cb - first_b) <= line_h * 0.75:
                        if cl < first_l:
                            min_l = min(min_l, cl)
                            min_b = min(min_b, cb)
                            max_t = max(max_t, ct)
        except Exception:
            pass

    return _pdf_rect_to_norm(min_l, min_b, max_r, max_t, page.width, page.height)


def _is_header_footer_box(bbox: list[float], page_no: int, num_pages: int) -> bool:
    if num_pages < 2 or page_no <= 1:
        return False
    return bbox[3] < 0.072 or bbox[1] > 0.928


def _find_occurrence(
    pages: list[_PdfPageIndex],
    textpages: list[pdfium.PdfTextPage],
    needle: str,
    start_page: int,
    start_pos: int,
    *,
    max_page: int | None = None,
    prefer_non_toc: bool = True,
    expand_prefix_line: bool = False,
) -> tuple[int, int, int, list[float]] | None:
    """从 (start_page, start_pos) 向前查找 needle，跳过页眉/页脚并优先避开目录点线行"""
    if not needle:
        return None
    num_pages = len(pages)
    limit_page = min(num_pages, max_page) if max_page is not None else num_pages
    toc_fallback: tuple[int, int, int, list[float]] | None = None

    for page_no in range(max(1, start_page), limit_page + 1):
        page = pages[page_no - 1]
        tp = textpages[page_no - 1]
        search_from = start_pos if page_no == start_page else 0
        while True:
            pos = page.norm_str.find(needle, search_from)
            if pos == -1:
                break
            end = pos + len(needle)
            bbox = _span_bbox(
                tp, page, pos, end, expand_prefix_line=expand_prefix_line
            )
            search_from = pos + 1
            if bbox is None:
                continue
            if _is_header_footer_box(bbox, page_no, num_pages):
                continue
            is_toc = any(page.toc_flags[pos:end])
            if is_toc and prefer_non_toc:
                if toc_fallback is None:
                    toc_fallback = (page_no, pos, end, bbox)
                    # 发现目录命中时，继续向后多看若干页找正文标题
                    limit_page = min(num_pages, max(limit_page, page_no + 12))
                continue
            return page_no, pos, end, bbox

    return toc_fallback


def _align_text_item(
    pages: list[_PdfPageIndex],
    textpages: list[pdfium.PdfTextPage],
    text: str,
    kind: str,
    cur_page: int,
    cur_pos: int,
) -> tuple[list[dict], int, int] | None:
    num_pages = len(pages)

    # Word 目录条目在 python-docx 中常为“章节标题\t页码”，PDF 中两者间含点线引导符，需剥离尾部页码在目录页精准匹配
    toc_match = _TOC_ITEM_TEXT_RE.match(text.strip())
    if toc_match:
        title_needle = _normalize_query(toc_match.group(1))
        if title_needle:
            hit = _find_occurrence(
                pages,
                textpages,
                title_needle,
                cur_page,
                cur_pos,
                max_page=min(num_pages, cur_page + 4),
                prefer_non_toc=False,
                expand_prefix_line=True,
            )
            if hit is not None:
                page_no, pos, end_pos, bbox = hit
                # 向右延伸到整行末尾（包住目录点线与页码）
                page = pages[page_no - 1]
                tp = textpages[page_no - 1]
                orig_end = page.orig_indices[end_pos - 1]
                nl_idx = page.raw_text.find("\n", orig_end)
                line_end_orig = nl_idx if nl_idx != -1 else len(page.raw_text)
                line_end_norm = end_pos
                while (
                    line_end_norm < len(page.orig_indices)
                    and page.orig_indices[line_end_norm] < line_end_orig
                ):
                    line_end_norm += 1
                full_line_box = _span_bbox(
                    tp, page, pos, max(end_pos, line_end_norm), expand_prefix_line=True
                )
                return (
                    [
                        {
                            "part_no": 1,
                            "kind": "PAGE",
                            "page_no": page_no,
                            "bbox": full_line_box or bbox,
                        }
                    ],
                    page_no,
                    max(end_pos, line_end_norm),
                )
        return None

    needle = _normalize_query(text)
    if not needle:
        return None

    expand_prefix = kind in {"heading", "list"}
    # 先在较近窗口内精确匹配，避免短文本跨几十页误配；长文本未命中再放宽至全书
    local_limit = min(num_pages, cur_page + (5 if len(needle) <= 8 else 14))
    hit = _find_occurrence(
        pages,
        textpages,
        needle,
        cur_page,
        cur_pos,
        max_page=local_limit,
        prefer_non_toc=True,
        expand_prefix_line=expand_prefix,
    )
    if hit is None and local_limit < num_pages and len(needle) >= 12:
        hit = _find_occurrence(
            pages,
            textpages,
            needle,
            cur_page,
            cur_pos,
            max_page=num_pages,
            prefer_non_toc=True,
            expand_prefix_line=expand_prefix,
        )
    if hit is not None:
        page_no, _, end_pos, bbox = hit
        return (
            [{"part_no": 1, "kind": "PAGE", "page_no": page_no, "bbox": bbox}],
            page_no,
            end_pos,
        )

    # 长段落可能跨页断开或夹杂行内公式/软连字符：分别匹配段首与段尾
    if len(needle) >= 20:
        head_len = min(28, max(12, len(needle) // 3))
        tail_len = min(28, max(12, len(needle) // 3))
        head_hit = _find_occurrence(
            pages,
            textpages,
            needle[:head_len],
            cur_page,
            cur_pos,
            max_page=min(num_pages, cur_page + 12),
            prefer_non_toc=True,
            expand_prefix_line=expand_prefix,
        )
        if head_hit is not None:
            hp, h_start, h_end, h_bbox = head_hit
            tail_hit = _find_occurrence(
                pages,
                textpages,
                needle[-tail_len:],
                hp,
                h_end,
                max_page=min(num_pages, hp + 2),
                prefer_non_toc=True,
                expand_prefix_line=False,
            )
            if tail_hit is not None:
                tp_no, _, t_end, t_bbox = tail_hit
                if tp_no == hp:
                    full_box = _span_bbox(
                        textpages[hp - 1],
                        pages[hp - 1],
                        h_start,
                        t_end,
                        expand_prefix_line=expand_prefix,
                    )
                    return (
                        [
                            {
                                "part_no": 1,
                                "kind": "PAGE",
                                "page_no": hp,
                                "bbox": full_box or _union_bboxes([h_bbox, t_bbox]),
                            }
                        ],
                        hp,
                        t_end,
                    )
                # 跨页段落：分别框出首页后半段与次页前半段
                first_page = pages[hp - 1]
                first_end = len(first_page.orig_indices)
                first_box = _span_bbox(
                    textpages[hp - 1],
                    first_page,
                    h_start,
                    first_end,
                    expand_prefix_line=expand_prefix,
                )
                second_page = pages[tp_no - 1]
                second_start = 0
                # 跳过次页顶部页眉字符
                while second_start < len(second_page.orig_indices):
                    probe_box = _span_bbox(
                        textpages[tp_no - 1],
                        second_page,
                        second_start,
                        min(second_start + 3, len(second_page.orig_indices)),
                    )
                    if probe_box is None or not _is_header_footer_box(
                        probe_box, tp_no, num_pages
                    ):
                        break
                    second_start += 1
                second_box = _span_bbox(
                    textpages[tp_no - 1],
                    second_page,
                    min(second_start, max(0, t_end - 1)),
                    t_end,
                )
                anchors = [
                    {
                        "part_no": 1,
                        "kind": "PAGE",
                        "page_no": hp,
                        "bbox": first_box or h_bbox,
                    },
                    {
                        "part_no": 2,
                        "kind": "PAGE",
                        "page_no": tp_no,
                        "bbox": second_box or t_bbox,
                    },
                ]
                return anchors, tp_no, t_end
            return (
                [{"part_no": 1, "kind": "PAGE", "page_no": hp, "bbox": h_bbox}],
                hp,
                h_end,
            )

    return None


def _align_table_item(
    pages: list[_PdfPageIndex],
    textpages: list[pdfium.PdfTextPage],
    csv_bytes: bytes,
    cur_page: int,
    cur_pos: int,
) -> tuple[list[dict], int, int] | None:
    try:
        rows = list(csv.reader(io.StringIO(csv_bytes.decode("utf-8", errors="ignore"))))
    except Exception:
        return None

    row_tokens: list[list[str]] = []
    for row in rows:
        cells = [_normalize_query(cell) for cell in row]
        cells = [cell for cell in cells if cell]
        if cells:
            row_tokens.append(cells)
    if not row_tokens:
        return None

    num_pages = len(pages)
    # 定位表格首行，确定起始页与位置
    first_hit: tuple[int, int, int, list[float]] | None = None
    for cell in row_tokens[0]:
        probe = cell[:24]
        if len(probe) < 2 and len(row_tokens[0]) > 1:
            continue
        first_hit = _find_occurrence(
            pages,
            textpages,
            probe,
            cur_page,
            cur_pos,
            max_page=min(num_pages, cur_page + 12),
            prefer_non_toc=True,
        )
        if first_hit is not None:
            break
    if first_hit is None:
        first_hit = _find_occurrence(
            pages,
            textpages,
            row_tokens[0][0][:24],
            cur_page,
            cur_pos,
            max_page=min(num_pages, cur_page + 12),
            prefer_non_toc=True,
        )
    if first_hit is None:
        return None

    page_boxes: dict[int, list[list[float]]] = {}
    p_cursor, pos_cursor = first_hit[0], first_hit[1]

    # 对每行采样首/中/末列单元格以覆盖完整列宽与跨页高度
    for row_idx, cells in enumerate(row_tokens):
        if len(row_tokens) > 24 and row_idx not in {
            0,
            1,
            len(row_tokens) - 2,
            len(row_tokens) - 1,
        } and row_idx % 2 == 1:
            continue
        sample_cells = cells if len(cells) <= 4 else [cells[0], cells[len(cells) // 2], cells[-1]]
        for cell in sample_cells:
            probe = cell[:24]
            hit = _find_occurrence(
                pages,
                textpages,
                probe,
                p_cursor,
                pos_cursor,
                max_page=min(num_pages, p_cursor + 2),
                prefer_non_toc=False,
            )
            if hit is not None:
                hp, _, hend, hbox = hit
                page_boxes.setdefault(hp, []).append(hbox)
                p_cursor, pos_cursor = hp, hend

    if not page_boxes:
        page_boxes[first_hit[0]] = [first_hit[3]]
        p_cursor, pos_cursor = first_hit[0], first_hit[2]

    anchors: list[dict] = []
    for part_no, page_no in enumerate(sorted(page_boxes.keys()), start=1):
        anchors.append(
            {
                "part_no": part_no,
                "kind": "PAGE",
                "page_no": page_no,
                "bbox": _union_bboxes(page_boxes[page_no], pad=0.006),
            }
        )
    return anchors, p_cursor, pos_cursor


def _detect_repeating_chrome_images(pages: list[_PdfPageIndex]) -> set[tuple[float, float, float, float]]:
    """识别在 3 页及以上页眉/页脚相同位置重复出现的徽标或装饰图，避免正文图片误配"""
    if len(pages) < 3:
        return set()
    counts: dict[tuple[float, float, float, float], int] = {}
    for page in pages:
        seen_on_page: set[tuple[float, float, float, float]] = set()
        for box in page.image_boxes:
            if box[3] > 0.14 and box[1] < 0.86:
                continue
            key = (round(box[0], 2), round(box[1], 2), round(box[2], 2), round(box[3], 2))
            if key not in seen_on_page:
                seen_on_page.add(key)
                counts[key] = counts.get(key, 0) + 1
    return {key for key, cnt in counts.items() if cnt >= 3}


def _bracket_bbox(
    prev_anchor: dict | None,
    next_anchor: dict | None,
    target_page: int,
) -> list[float]:
    y1 = 0.08
    y2 = 0.90
    if prev_anchor is not None and prev_anchor["page_no"] == target_page:
        y1 = max(0.04, min(0.88, prev_anchor["bbox"][3] + 0.004))
    if next_anchor is not None and next_anchor["page_no"] == target_page:
        y2 = max(y1 + 0.03, min(0.95, next_anchor["bbox"][1] - 0.004))
    if y2 <= y1 + 0.02:
        y2 = min(0.96, y1 + 0.05)
    return _clamp_bbox(0.08, y1, 0.92, y2, pad=0.0)


def align_docx_items_to_pdf(
    pdf_path: Path, items: list[dict]
) -> tuple[list[dict], tuple[str, ...]] | None:
    """将 python-docx 提取的 items 精确对齐到 Word 导出的原版 PDF 页图与坐标"""
    pdf = pdfium.PdfDocument(str(pdf_path))
    pages: list[_PdfPageIndex] = []
    textpages: list[pdfium.PdfTextPage] = []
    try:
        num_pages = len(pdf)
        if num_pages <= 0:
            return None

        for page_no in range(1, num_pages + 1):
            page = pdf[page_no - 1]
            width, height = page.get_size()
            tp = page.get_textpage()
            raw_text = tp.get_text_range()
            norm_str, orig_indices = _normalize_text_with_map(raw_text)
            toc_flags = _mark_toc_flags(raw_text, orig_indices)

            img_boxes: list[list[float]] = []
            try:
                for obj in page.get_objects(filter=[pdfium_c.FPDF_PAGEOBJ_IMAGE]):
                    left, bottom, right, top = obj.get_bounds()
                    box = _pdf_rect_to_norm(
                        left, bottom, right, top, width, height, pad=0.002
                    )
                    if (box[2] - box[0]) >= 0.015 and (box[3] - box[1]) >= 0.015:
                        img_boxes.append(box)
                img_boxes.sort(key=lambda b: (round(b[1], 2), b[0]))
            except Exception:
                img_boxes = []

            preview_png = _encode_png(page.render(scale=1.5).to_pil())
            pages.append(
                _PdfPageIndex(
                    page_no=page_no,
                    width=float(width),
                    height=float(height),
                    raw_text=raw_text,
                    norm_str=norm_str,
                    orig_indices=orig_indices,
                    toc_flags=toc_flags,
                    image_boxes=img_boxes,
                    preview=preview_png,
                )
            )
            textpages.append(tp)

        chrome_keys = _detect_repeating_chrome_images(pages)
        if chrome_keys:
            for page in pages:
                page.image_boxes = [
                    box
                    for box in page.image_boxes
                    if (
                        round(box[0], 2),
                        round(box[1], 2),
                        round(box[2], 2),
                        round(box[3], 2),
                    )
                    not in chrome_keys
                ]

        # Pass 1：单调顺序对齐所有文本块与表格块
        aligned: list[list[dict] | None] = [None] * len(items)
        node_path_anchors: dict[str, list[dict]] = {}
        cur_page = 1
        cur_pos = 0

        for idx, item in enumerate(items):
            kind = item["kind"]
            orig_node_path = (
                item["anchors"][0].get("node_path") if item.get("anchors") else None
            )
            if kind in {"heading", "paragraph", "list", "code"}:
                matched = _align_text_item(
                    pages, textpages, item.get("text", ""), kind, cur_page, cur_pos
                )
                if matched is not None:
                    anchors, cur_page, cur_pos = matched
                    aligned[idx] = anchors
                    if orig_node_path:
                        node_path_anchors[orig_node_path] = anchors
            elif kind == "table":
                asset = item.get("asset") or {}
                data = asset.get("data")
                if isinstance(data, (bytes, bytearray)):
                    matched = _align_table_item(
                        pages, textpages, bytes(data), cur_page, cur_pos
                    )
                    if matched is not None:
                        anchors, cur_page, cur_pos = matched
                        aligned[idx] = anchors
                        if orig_node_path:
                            node_path_anchors[orig_node_path] = anchors

        # Pass 2：基于已对齐前后文区间（bracket）精准落位图片、公式与偶发未匹配项
        for idx, item in enumerate(items):
            if aligned[idx] is not None:
                continue
            prev_anchor: dict | None = None
            for j in range(idx - 1, -1, -1):
                if aligned[j]:
                    prev_anchor = aligned[j][-1]
                    break
            next_anchor: dict | None = None
            for j in range(idx + 1, len(items)):
                if aligned[j]:
                    next_anchor = aligned[j][0]
                    break

            start_p = prev_anchor["page_no"] if prev_anchor else 1
            end_p = next_anchor["page_no"] if next_anchor else num_pages
            if end_p < start_p:
                end_p = start_p
            orig_node_path = (
                item["anchors"][0].get("node_path") if item.get("anchors") else None
            )

            if item["kind"] == "image":
                chosen: tuple[int, list[float]] | None = None
                # 优先挑选垂直范围严格落在前后文之间的未使用图像对象
                for p_no in range(start_p, end_p + 1):
                    page = pages[p_no - 1]
                    min_y = (
                        prev_anchor["bbox"][3] - 0.04
                        if prev_anchor and prev_anchor["page_no"] == p_no
                        else 0.0
                    )
                    max_y = (
                        next_anchor["bbox"][1] + 0.04
                        if next_anchor and next_anchor["page_no"] == p_no
                        else 1.0
                    )
                    for img_idx, box in enumerate(page.image_boxes):
                        if img_idx in page.used_images:
                            continue
                        center_y = (box[1] + box[3]) / 2.0
                        if min_y <= center_y <= max_y:
                            page.used_images.add(img_idx)
                            chosen = (p_no, box)
                            break
                    if chosen is not None:
                        break
                # 次优：允许同页或相邻区间内任意未消费的图像对象（如环绕/浮动排布图片）
                if chosen is None:
                    for p_no in range(start_p, end_p + 1):
                        page = pages[p_no - 1]
                        for img_idx, box in enumerate(page.image_boxes):
                            if img_idx in page.used_images:
                                continue
                            page.used_images.add(img_idx)
                            chosen = (p_no, box)
                            break
                        if chosen is not None:
                            break
                if chosen is not None:
                    aligned[idx] = [
                        {
                            "part_no": 1,
                            "kind": "PAGE",
                            "page_no": chosen[0],
                            "bbox": chosen[1],
                        }
                    ]
                else:
                    aligned[idx] = [
                        {
                            "part_no": 1,
                            "kind": "PAGE",
                            "page_no": start_p,
                            "bbox": _bracket_bbox(prev_anchor, next_anchor, start_p),
                        }
                    ]
            elif item["kind"] == "formula" and orig_node_path in node_path_anchors:
                aligned[idx] = [dict(a) for a in node_path_anchors[orig_node_path]]
            else:
                aligned[idx] = [
                    {
                        "part_no": 1,
                        "kind": "PAGE",
                        "page_no": start_p,
                        "bbox": _bracket_bbox(prev_anchor, next_anchor, start_p),
                    }
                ]

        # 按页组织 parts，严格保持 python-docx 原始阅读顺序（primary_page 单调不减）
        parts_by_page: dict[int, dict] = {
            page.page_no: {
                "page_no": page.page_no,
                "width": page.width,
                "height": page.height,
                "items": [],
                "preview": page.preview,
            }
            for page in pages
        }

        last_page_no = 1
        for item, anchors in zip(items, aligned):
            assert anchors is not None and len(anchors) > 0
            primary_page = anchors[0]["page_no"]
            if primary_page < last_page_no:
                primary_page = last_page_no
            else:
                last_page_no = primary_page
            updated_item = {
                **item,
                "anchors": [
                    dict(anchor, part_no=part_no)
                    for part_no, anchor in enumerate(anchors, start=1)
                ],
            }
            parts_by_page[primary_page]["items"].append(updated_item)

        parts = [parts_by_page[page_no] for page_no in range(1, num_pages + 1)]
        units = tuple(str(page_no) for page_no in range(1, num_pages + 1))
        return parts, units
    finally:
        for tp in textpages:
            try:
                tp.close()
            except Exception:
                pass
        pdf.close()
