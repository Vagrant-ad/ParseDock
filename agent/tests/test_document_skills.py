import io
from pathlib import Path

import pytest

pytest.importorskip("pypdfium2")
pytest.importorskip("docling")

from skills.document import DocumentParsingSkills
from workflow.skills import Batch, BatchResult, Document
from workflow.validation import validate_candidate, validate_document


FIXTURES = Path(__file__).resolve().parent / "fixtures"
REPO_ROOT = Path(__file__).resolve().parents[2]


def test_probe_digital_pdf():
    with (FIXTURES / "sample_text.pdf").open("rb") as stream:
        detection = DocumentParsingSkills().probe(stream)

    assert detection.format_code == "PDF"
    assert detection.route_code == "TEXT"
    assert detection.page_routes == ["TEXT", "TEXT"]
    assert detection.actions == {"SWITCH_OCR"}


def test_probe_image():
    with (FIXTURES / "sample_image.png").open("rb") as stream:
        detection = DocumentParsingSkills().probe(stream)

    assert detection.format_code == "PNG"
    assert detection.route_code == "OCR"
    assert detection.page_routes == ["OCR"]


@pytest.mark.parametrize(
    ("filename", "format_code"),
    [
        ("sample.txt", "TXT"),
        ("sample.md", "MD"),
        ("sample.csv", "CSV"),
        ("sample.docx", "DOCX"),
        ("sample.html", "HTML"),
        ("sample.xlsx", "XLSX"),
    ],
)
def test_probe_native_format(filename, format_code):
    with (FIXTURES / filename).open("rb") as stream:
        detection = DocumentParsingSkills().probe(stream)

    assert detection.format_code == format_code
    assert detection.route_code == "NATIVE"
    assert detection.page_routes == []


def test_parse_legacy_office(tmp_path):
    pytest.importorskip("win32com")
    skills = DocumentParsingSkills()

    for filename, format_code in [
        ("sample.doc", "DOC"),
        ("sample.xls", "XLS"),
        ("sample.ppt", "PPT"),
    ]:
        with (FIXTURES / filename).open("rb") as stream:
            detection = skills.probe(stream)
        assert detection.format_code == format_code
        assert detection.route_code == "NATIVE"

    doc_result = skills.parse_once(
        FIXTURES / "sample.doc",
        Batch(route="NATIVE", pages=()),
    )
    assert [item["kind"] for item in doc_result.parts[0]["items"]] == [
        "heading",
        "paragraph",
        "heading",
        "list",
        "list",
        "table",
    ]
    doc_document = skills.assemble([doc_result], tmp_path / "doc")
    validate_document(doc_document, tmp_path / "doc", page_count=0)
    assert skills.validate(doc_document)

    xls_result = skills.parse_once(
        FIXTURES / "sample.xls",
        Batch(route="NATIVE", pages=()),
    )
    xls_document = skills.assemble([xls_result], tmp_path / "xls")
    validate_document(xls_document, tmp_path / "xls", page_count=0)
    assert skills.validate(xls_document)

    with (FIXTURES / "sample.ppt").open("rb") as stream:
        ppt_detection = skills.probe(stream)
    assert ppt_detection.page_routes == ["NATIVE", "NATIVE"]
    ppt_result = skills.parse_once(
        FIXTURES / "sample.ppt",
        Batch(route="NATIVE", pages=(1, 2)),
    )
    ppt_document = skills.assemble([ppt_result], tmp_path / "ppt")
    validate_document(ppt_document, tmp_path / "ppt", page_count=2)
    assert skills.validate(ppt_document)
    assert {asset["asset_type"] for asset in ppt_document.assets} == {
        "TABLE",
        "IMAGE",
    }


def test_parse_docx_native(tmp_path, monkeypatch):
    monkeypatch.setenv("PARSEDOCK_SKIP_OFFICE_PREVIEW", "1")
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample.docx",
        Batch(route="NATIVE", pages=()),
    )

    items = result.parts[0]["items"]
    assert [item["kind"] for item in items] == [
        "heading",
        "paragraph",
        "heading",
        "list",
        "list",
        "table",
    ]
    assert [item["level"] for item in items] == [1, None, 2, None, None, None]
    assert items[0]["anchors"][0]["node_path"] == "paragraph:1"
    assert items[5]["anchors"][0]["node_path"] == "table:1"

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True

    assert document.assets[0]["asset_type"] == "TABLE"
    assert document.assets[0]["path"] == "assets/6.csv"
    assert "alpha" in (tmp_path / "assets/6.csv").read_text("utf-8")


def test_parse_docx_image(tmp_path, monkeypatch):
    monkeypatch.setenv("PARSEDOCK_SKIP_OFFICE_PREVIEW", "1")
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample_image.docx",
        Batch(route="NATIVE", pages=()),
    )
    assert [item["kind"] for item in result.parts[0]["items"]] == [
        "heading",
        "paragraph",
        "image",
    ]

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True
    assert document.assets[0]["asset_type"] == "IMAGE"
    assert document.assets[0]["path"].startswith("assets/3.")


def test_parse_docx_formula(tmp_path, monkeypatch):
    monkeypatch.setenv("PARSEDOCK_SKIP_OFFICE_PREVIEW", "1")
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample_formula.docx",
        Batch(route="NATIVE", pages=()),
    )
    assert [item["kind"] for item in result.parts[0]["items"]] == [
        "heading",
        "paragraph",
        "formula",
    ]

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True
    assert document.assets[0]["asset_type"] == "FORMULA"
    assert document.assets[0]["path"] == "assets/3.tex"
    assert document.assets[0]["mime_type"] == "text/latex"
    assert (tmp_path / "assets/3.tex").read_text("utf-8").strip() != ""


def test_parse_docx_with_word_pdf_alignment(tmp_path):
    dataset = Path(__file__).resolve().parents[2] / "evaluation" / "datasets" / "DOC-DOCX-001.docx"
    skills = DocumentParsingSkills()
    result = skills.parse_once(dataset, Batch(route="NATIVE", pages=()))
    # 若本机具备 Word COM 或 LibreOffice，应产出原版逐页 PNG 与精确 PAGE 定位框
    if len(result.parts) >= 1 and result.parts[0].get("preview"):
        assert result.parts[0]["preview"].startswith(b"\x89PNG\r\n\x1a\n")
        document = skills.assemble([result], tmp_path)
        validate_document(document, tmp_path, page_count=len(result.parts))
        assert skills.validate(document) is True
        assert all(
            anchor["kind"] == "PAGE"
            for block in document.blocks
            for anchor in block["anchors"]
        )
        assert (tmp_path / "previews" / "1.png").is_file()
        assert any(block["type"] == "image" for block in document.blocks)
        assert any(block["type"] == "table" for block in document.blocks)


def test_parse_html_image(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample_image.html",
        Batch(route="NATIVE", pages=()),
    )
    assert [item["kind"] for item in result.parts[0]["items"]] == [
        "heading",
        "paragraph",
        "image",
    ]

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True
    assert document.assets[0]["asset_type"] == "IMAGE"
    assert document.assets[0]["caption"] == "测试图片"


def test_parse_xlsx_formula_and_merged(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample_formula.xlsx",
        Batch(route="NATIVE", pages=()),
    )
    item = result.parts[0]["items"][0]
    assert item["anchors"][0]["sheet_name"] == "Calc"
    assert item["anchors"][0]["cell_range"] == "A1:E2"
    assert "=A2+B2" in item["asset"]["data"].decode("utf-8")

    document = skills.assemble([result], tmp_path)
    assert "合并区域: D1:E1" in document.assets[0]["caption"]
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True


def test_parse_pptx_group_shapes(tmp_path):
    skills = DocumentParsingSkills()
    with (FIXTURES / "sample_group.pptx").open("rb") as stream:
        detection = skills.probe(stream)
    assert detection.page_routes == ["NATIVE"]

    result = skills.parse_once(
        FIXTURES / "sample_group.pptx",
        Batch(route="NATIVE", pages=(1,)),
    )
    assert [item["kind"] for item in result.parts[0]["items"]] == [
        "paragraph",
        "paragraph",
    ]
    assert [item["text"] for item in result.parts[0]["items"]] == [
        "组内文本一",
        "组内文本二",
    ]

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=1)
    assert skills.validate(document) is True


def test_parse_pptx_chart(tmp_path):
    skills = DocumentParsingSkills()
    with (FIXTURES / "sample_chart.pptx").open("rb") as stream:
        detection = skills.probe(stream)
    assert detection.page_routes == ["NATIVE"]

    result = skills.parse_once(
        FIXTURES / "sample_chart.pptx",
        Batch(route="NATIVE", pages=(1,)),
    )
    assert result.parts[0]["items"][0]["kind"] == "table"

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=1)
    assert skills.validate(document) is True
    assert "Series 1" in (tmp_path / "assets/1.csv").read_text("utf-8")


def test_assess_detects_garbled_text():
    skills = DocumentParsingSkills()
    document = Document(
        blocks=[
            {
                "block_no": 1,
                "read_order": 1,
                "type": "paragraph",
                "parent_no": None,
                "heading_level": None,
                "text": "\ufffd\ufffdab",
                "confidence": 1.0,
                "anchors": [
                    {
                        "part_no": 1,
                        "kind": "NODE",
                        "node_path": "line:1-1",
                    }
                ],
            }
        ],
        assets=[],
        block_units={1: ("file",)},
    )
    quality = skills.assess(document)
    assert quality["warned"] == 1
    assert quality["issues"][0]["rule_code"] == "GARBLED_TEXT"


def test_parse_html_native(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample.html",
        Batch(route="NATIVE", pages=()),
    )

    items = result.parts[0]["items"]
    assert [item["kind"] for item in items] == [
        "heading",
        "paragraph",
        "heading",
        "list",
        "list",
        "code",
        "table",
    ]
    assert [item["level"] for item in items] == [1, None, 2, None, None, None, None]
    assert all(item["anchors"][0]["kind"] == "NODE" for item in items)

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True
    assert document.assets[0]["asset_type"] == "TABLE"
    assert document.assets[0]["path"] == "assets/7.csv"
    assert "alpha" in (tmp_path / "assets/7.csv").read_text("utf-8")


def test_parse_xlsx_native(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample.xlsx",
        Batch(route="NATIVE", pages=()),
    )

    items = result.parts[0]["items"]
    assert [item["anchors"][0]["sheet_name"] for item in items] == [
        "Data",
        "Other",
    ]
    assert [item["anchors"][0]["cell_range"] for item in items] == [
        "A1:B3",
        "A1:A2",
    ]

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True
    assert [asset["asset_type"] for asset in document.assets] == ["TABLE", "TABLE"]
    assert "alpha" in (tmp_path / "assets/1.csv").read_text("utf-8")


def test_parse_pptx_native(tmp_path):
    skills = DocumentParsingSkills()
    with (FIXTURES / "sample.pptx").open("rb") as stream:
        detection = skills.probe(stream)
    assert detection.format_code == "PPTX"
    assert detection.route_code == "NATIVE"
    assert detection.page_routes == ["NATIVE", "NATIVE"]

    result = skills.parse_once(
        FIXTURES / "sample.pptx",
        Batch(route="NATIVE", pages=(1, 2)),
    )
    assert result.units == ("1", "2")
    assert [item["kind"] for item in result.parts[0]["items"]] == [
        "heading",
        "paragraph",
    ]
    assert [item["kind"] for item in result.parts[1]["items"]] == [
        "heading",
        "table",
        "image",
    ]

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=2)
    assert skills.validate(document) is True
    assert {asset["asset_type"] for asset in document.assets} == {"TABLE", "IMAGE"}


def test_parse_text_native(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample.txt",
        Batch(route="NATIVE", pages=()),
    )

    assert result.units == ("file",)
    assert result.parts[0]["unit"] == "file"
    assert [item["kind"] for item in result.parts[0]["items"]] == [
        "paragraph",
        "paragraph",
    ]
    assert [
        item["anchors"][0]["node_path"] for item in result.parts[0]["items"]
    ] == ["line:1-2", "line:4-4"]

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True
    assert document.block_units == {1: ("file",), 2: ("file",)}


def test_parse_txt_section_headings(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample_sections.txt",
        Batch(route="NATIVE", pages=()),
    )
    assert [item["text"] for item in result.parts[0]["items"]] == [
        "实训室设备巡检记录",
        "一、巡检概况",
        "本次巡检覆盖六个机房。",
        "二、结论",
        "整体运行正常。",
    ]
    assert all(
        item["kind"] == "paragraph" for item in result.parts[0]["items"]
    )

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True


def test_parse_markdown_native(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample.md",
        Batch(route="NATIVE", pages=()),
    )

    items = result.parts[0]["items"]
    assert [item["kind"] for item in items] == [
        "heading",
        "paragraph",
        "heading",
        "list",
        "list",
        "code",
    ]
    assert [item["level"] for item in items] == [1, None, 2, None, None, None]
    assert [items[3]["text"], items[4]["text"]] == ["列表项一", "列表项二"]

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True


def test_parse_csv_native(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample.csv",
        Batch(route="NATIVE", pages=()),
    )

    item = result.parts[0]["items"][0]
    assert item["kind"] == "table"
    assert item["anchors"][0]["kind"] == "GRID"
    assert item["anchors"][0]["cell_range"] == "A1:B3"

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=0)
    assert skills.validate(document) is True
    assert document.assets[0]["asset_type"] == "TABLE"
    assert document.assets[0]["path"] == "assets/1.csv"
    assert (tmp_path / "assets/1.csv").read_bytes() == (
        FIXTURES / "sample.csv"
    ).read_bytes()


def test_parse_digital_pdf_missing_text(tmp_path):
    skills = DocumentParsingSkills()
    with (FIXTURES / "sample_pdf_image_text.pdf").open("rb") as stream:
        detection = skills.probe(stream)
    assert detection.route_code == "TEXT"
    assert detection.actions == {"SWITCH_OCR"}

    result = skills.parse_once(
        FIXTURES / "sample_pdf_image_text.pdf",
        Batch(route="TEXT", pages=(1,)),
    )
    images = [item for item in result.parts[0]["items"] if item["kind"] == "image"]
    assert images
    assert any(item["confidence"] < 0.5 for item in images)

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=1)
    assert skills.validate(document) is True
    quality = skills.assess(document)
    assert any(issue["rule_code"] == "MISSING_TEXT" for issue in quality["issues"])


def test_digital_pdf_chart_not_flagged_as_missing_text(tmp_path):
    skills = DocumentParsingSkills()
    source = REPO_ROOT / "evaluation" / "datasets" / "PDF-DIG-002.pdf"
    result = skills.parse_once(
        source,
        Batch(route="TEXT", pages=(1, 2, 3, 4, 5)),
    )
    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=5)
    assert skills.validate(document) is True

    image_blocks = [block for block in document.blocks if block["type"] == "image"]
    assert len(image_blocks) == 1
    quality = skills.assess(document)
    assert not any(
        issue["rule_code"] == "MISSING_TEXT" for issue in quality["issues"]
    )


def test_parse_cross_page_table(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample_long_table.pdf",
        Batch(route="TEXT", pages=(1, 2)),
    )
    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=2)
    assert skills.validate(document) is True

    table_blocks = [block for block in document.blocks if block["type"] == "table"]
    assert len(table_blocks) == 1
    assert len(table_blocks[0]["anchors"]) == 2
    assert len(document.assets) == 1
    assert document.assets[0]["path"].endswith(".csv")
    assert document.block_units[table_blocks[0]["block_no"]] == ("1", "2")


def test_parse_once_digital_pdf(tmp_path):
    skills = DocumentParsingSkills()
    result = skills.parse_once(
        FIXTURES / "sample_text.pdf",
        Batch(route="TEXT", pages=(1, 2)),
    )

    assert result.used_ocr is False
    assert result.units == ("1", "2")
    assert len(result.parts) == 2
    assert [part["page_no"] for part in result.parts] == [1, 2]
    assert result.parts[0]["items"]
    assert result.parts[1]["items"]

    for part in result.parts:
        for item in part["items"]:
            anchor = item["anchors"][0]
            assert anchor["kind"] == "PAGE"
            assert anchor["page_no"] == part["page_no"]
            assert len(anchor["bbox"]) == 4
            x1, y1, x2, y2 = anchor["bbox"]
            assert 0 <= x1 < x2 <= 1
            assert 0 <= y1 < y2 <= 1

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=2)
    assert skills.validate(document) is True

    quality = skills.assess(document)
    assert quality["quality_score"] == 1.0
    assert quality["warned"] == 0
    candidate = {
        "request_no": "REQ-TEST",
        "schema_ver": "1.0",
        **document.model_dump(),
        "quality": quality,
    }
    validate_candidate(candidate)


def test_assemble_writes_asset(tmp_path):
    png = (FIXTURES / "sample_image.png").read_bytes()
    result = BatchResult(
        parts=[
            {
                "page_no": 1,
                "width": 100,
                "height": 100,
                "items": [
                    {
                        "kind": "table",
                        "text": "",
                        "level": None,
                        "confidence": 0.9,
                        "anchors": [
                            {
                                "part_no": 1,
                                "kind": "PAGE",
                                "page_no": 1,
                                "bbox": [0.1, 0.1, 0.9, 0.2],
                            }
                        ],
                        "asset": {
                            "data": png,
                            "mime_type": "image/png",
                            "caption": "第 1 页表格",
                            "confidence": 0.9,
                        },
                    }
                ],
            }
        ],
        units=("1",),
        used_ocr=False,
    )

    skills = DocumentParsingSkills()
    document = skills.assemble([result], tmp_path)

    assert document.blocks[0]["type"] == "table"
    assert document.blocks[0]["text"] == "[[asset:1]]"
    assert document.assets == [
        {
            "block_no": 1,
            "asset_type": "TABLE",
            "path": "assets/1.png",
            "mime_type": "image/png",
            "caption": "第 1 页表格",
            "confidence": 0.9,
        }
    ]
    assert (tmp_path / "assets/1.png").read_bytes() == png
    validate_document(document, tmp_path, page_count=1)
    assert skills.validate(document) is True


def test_assemble_builds_heading_tree(tmp_path):
    def item(kind, text, level=None):
        return {
            "kind": kind,
            "text": text,
            "level": level,
            "confidence": 1.0,
            "anchors": [
                {
                    "part_no": 1,
                    "kind": "PAGE",
                    "page_no": 1,
                    "bbox": [0.1, 0.1, 0.9, 0.2],
                }
            ],
        }

    result = BatchResult(
        parts=[
            {
                "page_no": 1,
                "width": 100,
                "height": 100,
                "items": [
                    item("heading", "根标题", 1),
                    item("paragraph", "根段落"),
                    item("heading", "子标题", 2),
                    item("heading", "另一个子标题", 2),
                    item("paragraph", "子段落"),
                ],
            }
        ],
        units=("1",),
        used_ocr=False,
    )

    skills = DocumentParsingSkills()
    document = skills.assemble([result], tmp_path)

    assert [block["block_no"] for block in document.blocks] == [1, 2, 3, 4, 5]
    assert [block["read_order"] for block in document.blocks] == [1, 2, 3, 4, 5]
    assert [block["parent_no"] for block in document.blocks] == [None, 1, 1, 1, 4]
    assert [block["heading_level"] for block in document.blocks] == [1, None, 2, 2, None]
    validate_document(document, tmp_path, page_count=1)
    assert skills.validate(document) is True

    invalid = document.model_copy(deep=True)
    invalid.blocks[1]["parent_no"] = 999
    assert skills.validate(invalid) is False

    document.blocks[0]["confidence"] = 0.5
    quality = skills.assess(document)
    assert quality["warned"] == 1
    assert quality["quality_score"] == 0.8
    assert quality["issues"][0]["rule_code"] == "LOW_OCR"


def test_parse_once_scanned_pdf(tmp_path):
    skills = DocumentParsingSkills()
    with (FIXTURES / "sample_scan.pdf").open("rb") as stream:
        detection = skills.probe(stream)
    assert detection.format_code == "PDF"
    assert detection.route_code == "OCR"
    assert detection.page_routes == ["OCR"]

    result = skills.parse_once(
        FIXTURES / "sample_scan.pdf",
        Batch(route="OCR", pages=(1,)),
    )

    assert result.used_ocr is True
    assert result.parts[0]["items"]
    text = " ".join(item["text"] for item in result.parts[0]["items"])
    assert "ParseDock" in text
    assert 0 <= result.parts[0]["items"][0]["confidence"] <= 1

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=1)
    assert skills.validate(document)


def test_parse_once_ocr_table_csv(tmp_path):
    skills = DocumentParsingSkills()
    with (FIXTURES / "sample_table.pdf").open("rb") as stream:
        detection = skills.probe(stream)
    assert detection.format_code == "PDF"
    assert detection.route_code == "OCR"

    result = skills.parse_once(
        FIXTURES / "sample_table.pdf",
        Batch(route="OCR", pages=(1,)),
    )

    table_items = [
        item
        for item in result.parts[0]["items"]
        if item["kind"] == "table"
    ]
    assert table_items

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=1)
    assert skills.validate(document)

    table_assets = [
        asset for asset in document.assets if asset["asset_type"] == "TABLE"
    ]
    assert table_assets
    assert table_assets[0]["path"].endswith(".csv")
    assert table_assets[0]["mime_type"] == "text/csv"
    csv_path = tmp_path / table_assets[0]["path"]
    assert csv_path.is_file()
    assert "Alpha" in csv_path.read_text("utf-8")


def test_parse_once_ocr_image(tmp_path):
    skills = DocumentParsingSkills()
    with (FIXTURES / "sample_scan.png").open("rb") as stream:
        detection = skills.probe(stream)
    assert detection.format_code == "PNG"
    assert detection.route_code == "OCR"

    result = skills.parse_once(
        FIXTURES / "sample_scan.png",
        Batch(route="OCR", pages=(1,)),
    )

    assert result.used_ocr is True
    assert result.units == ("1",)
    assert len(result.parts) == 1
    assert result.parts[0]["items"]
    text = " ".join(item["text"] for item in result.parts[0]["items"])
    assert "ParseDock" in text
    assert 0 <= result.parts[0]["items"][0]["confidence"] <= 1

    document = skills.assemble([result], tmp_path)
    validate_document(document, tmp_path, page_count=1)
    assert skills.validate(document)
    assert (tmp_path / "previews/1.png").is_file()


def test_block_ocr_confidence_distinguishes_regions():
    from skills.document import _block_ocr_confidence

    spans = {
        1: [
            (0.1, 0.1, 0.5, 0.2, 0.96),
            (0.1, 0.6, 0.5, 0.7, 0.52),
        ]
    }
    page_avg = {1: 0.74}
    sharp = _block_ocr_confidence(
        [{"kind": "PAGE", "page_no": 1, "bbox": [0.08, 0.08, 0.55, 0.24]}],
        spans,
        page_avg,
    )
    blurry = _block_ocr_confidence(
        [{"kind": "PAGE", "page_no": 1, "bbox": [0.08, 0.58, 0.55, 0.75]}],
        spans,
        page_avg,
    )
    fallback = _block_ocr_confidence(
        [{"kind": "PAGE", "page_no": 1, "bbox": [0.7, 0.7, 0.9, 0.9]}],
        spans,
        page_avg,
    )
    assert sharp == 0.96
    assert blurry == 0.52
    assert fallback == 0.74


def test_probe_sniffs_suffixless_ooxml_and_rejects_fake_pdf():
    from workflow.skills import UnsupportedFormatError

    skills = DocumentParsingSkills()
    docx_bytes = (FIXTURES / "sample.docx").read_bytes()
    detection = skills.probe(io.BytesIO(docx_bytes))
    assert detection.format_code == "DOCX"
    assert detection.route_code == "NATIVE"

    fake_pdf = io.BytesIO(b"plain text pretending to be pdf")
    fake_pdf.name = "fake.pdf"
    with pytest.raises(UnsupportedFormatError):
        skills.probe(fake_pdf)


def test_assemble_writes_preview_png(tmp_path):
    skills = DocumentParsingSkills()
    png = (FIXTURES / "sample_image.png").read_bytes()
    result = BatchResult(
        parts=[
            {
                "page_no": 1,
                "preview": png,
                "items": [
                    {
                        "kind": "paragraph",
                        "text": "hello",
                        "level": None,
                        "confidence": 1.0,
                        "anchors": [
                            {
                                "part_no": 1,
                                "kind": "PAGE",
                                "page_no": 1,
                                "bbox": [0.1, 0.1, 0.5, 0.2],
                            }
                        ],
                    }
                ],
            }
        ],
        units=("1",),
        used_ocr=False,
    )
    doc = skills.assemble([result], tmp_path)
    validate_document(doc, tmp_path, page_count=1)
    assert (tmp_path / "previews/1.png").read_bytes() == png


def test_merge_page_text_items_and_low_quality_warning(tmp_path):
    from skills.document import _clean_cjk_spacing, _merge_page_text_items

    assert _clean_cjk_spacing("网络交换机十二台， 投影设备六 台。") == "网络交换机十二台，投影设备六台。"

    items = [
        {
            "kind": "heading",
            "text": "本页是百页性能测试件的第",
            "level": 1,
            "confidence": 1.0,
            "anchors": [{"part_no": 1, "kind": "PAGE", "page_no": 1, "bbox": [0.08, 0.12, 0.29, 0.13]}],
        },
        {
            "kind": "paragraph",
            "text": "1",
            "level": None,
            "confidence": 1.0,
            "anchors": [{"part_no": 1, "kind": "PAGE", "page_no": 1, "bbox": [0.91, 0.12, 0.92, 0.13]}],
        },
        {
            "kind": "paragraph",
            "text": "页。内容说明。",
            "level": None,
            "confidence": 1.0,
            "anchors": [{"part_no": 1, "kind": "PAGE", "page_no": 1, "bbox": [0.08, 0.145, 0.65, 0.155]}],
        },
        {
            "kind": "paragraph",
            "text": "图书馆",
            "level": None,
            "confidence": 1.0,
            "anchors": [{"part_no": 1, "kind": "PAGE", "page_no": 1, "bbox": [0.08, 0.30, 0.22, 0.33]}],
        },
        {
            "kind": "paragraph",
            "text": "2026年12月",
            "level": None,
            "confidence": 1.0,
            "anchors": [{"part_no": 1, "kind": "PAGE", "page_no": 1, "bbox": [0.08, 0.34, 0.23, 0.37]}],
        },
    ]
    merged = _merge_page_text_items(items)
    assert [item["text"] for item in merged] == [
        "本页是百页性能测试件的第 1 页。内容说明。",
        "图书馆",
        "2026年12月",
    ]

    skills = DocumentParsingSkills()
    doc = skills.assemble(
        [
            BatchResult(
                parts=[
                    {
                        "page_no": 1,
                        "low_quality_reason": "扫描页图像质量偏低：背景噪点偏高（std=5.0）",
                        "items": [
                            {
                                "kind": "paragraph",
                                "text": "模糊文本",
                                "level": None,
                                "confidence": 0.95,
                                "anchors": [{"part_no": 1, "kind": "PAGE", "page_no": 1, "bbox": [0.1, 0.1, 0.5, 0.2]}],
                            }
                        ],
                    }
                ],
                units=("1",),
                used_ocr=True,
            )
        ],
        tmp_path,
    )
    quality = skills.assess(doc)
    assert any(issue["rule_code"] == "LOW_OCR" and issue["severity"] == "WARN" for issue in quality["issues"])


def test_pptx_vector_diagram_clustering_and_crop():
    from PIL import Image
    from skills.document import _cluster_pptx_vector_diagrams, _crop_png_region

    # 右侧坐标系（6 条相连线段）应聚成一个示意图；左侧单条分割线与 2 条标注箭头不应被误判为示意图
    primitives = [
        [0.55, 0.20, 0.558, 0.72],
        [0.55, 0.71, 0.94, 0.718],
        [0.57, 0.35, 0.81, 0.71],
        [0.64, 0.23, 0.648, 0.72],
        [0.61, 0.40, 0.645, 0.408],
        [0.65, 0.22, 0.76, 0.40],
        # 左侧独立分割线（仅 1 条）
        [0.01, 0.42, 0.42, 0.428],
    ]
    clusters = _cluster_pptx_vector_diagrams(primitives)
    assert len(clusters) == 1
    assert clusters[0][0] >= 0.54 and clusters[0][2] <= 0.95

    # 带圆圈节点的有向图（如 A-B-C-H-D-E）：通过 bridge_nodes 连通整张图而不被节点隔断
    graph_lines = [
        [0.82, 0.27, 0.83, 0.37],
        [0.74, 0.44, 0.80, 0.52],
        [0.84, 0.44, 0.94, 0.53],
        [0.74, 0.59, 0.80, 0.70],
        [0.84, 0.58, 0.94, 0.70],
        [0.82, 0.77, 0.83, 0.88],
    ]
    graph_nodes = [
        [0.80, 0.20, 0.85, 0.27],
        [0.80, 0.38, 0.85, 0.45],
        [0.72, 0.52, 0.77, 0.59],
        [0.94, 0.52, 0.99, 0.59],
        [0.80, 0.69, 0.85, 0.77],
        [0.80, 0.88, 0.85, 0.95],
    ]
    graph_clusters = _cluster_pptx_vector_diagrams(graph_lines, bridge_nodes=graph_nodes)
    assert len(graph_clusters) == 1
    assert graph_clusters[0][1] <= 0.21 and graph_clusters[0][3] >= 0.94

    buf = io.BytesIO()
    Image.new("RGB", (400, 300), "white").save(buf, format="PNG")
    cropped = _crop_png_region(buf.getvalue(), clusters[0])
    assert cropped is not None
    assert cropped.startswith(b"\x89PNG\r\n\x1a\n")


def test_parse_markdown_gfm_table_formula_and_prose_placeholder(tmp_path):
    md_file = tmp_path / "spec.md"
    md_file.write_text(
        "# 分工表\n\n"
        "| 成员 | 职责 |\n"
        "|---|---|\n"
        "| 成员A | 架构与编排 |\n"
        "| 成员B | Java 后端 |\n\n"
        "$$\n"
        "\\sum_{i=1}^{n} x_i = 1\n"
        "$$\n\n"
        "正文中说明占位符格式如 `[[asset:3]]` 不应被误拦。\n",
        encoding="utf-8",
    )
    skills = DocumentParsingSkills()
    result = skills.parse_once(md_file, Batch(route="NATIVE", pages=()))
    items = result.parts[0]["items"]
    assert [it["kind"] for it in items] == ["heading", "table", "formula", "paragraph"]
    assert items[1]["anchors"][0]["node_path"] == "line:3-6"
    assert items[2]["asset"]["mime_type"] == "text/latex"

    out_dir = tmp_path / "bundle"
    out_dir.mkdir()
    doc = skills.assemble([result], out_dir)
    validate_document(doc, out_dir, page_count=0)
    assert skills.validate(doc) is True
    assert "成员A,架构与编排" in (out_dir / "assets/2.csv").read_text("utf-8")


def test_parse_markdown_cleans_html_blocks_badges_and_reference_links(tmp_path):
    md_file = tmp_path / "readme.md"
    md_file.write_text(
        '<p align="center">\n'
        '  <a href="https://example.com"><img alt="Docling" src="https://example.com/logo.png"/></a>\n'
        "</p>\n\n"
        "# Docling\n\n"
        "[![arXiv](https://img.shields.io/badge/arXiv-1.svg)](https://arxiv.org/abs/1)\n"
        "[![Docs](https://img.shields.io/badge/docs-live.svg)](https://example.com/docs)\n\n"
        "- Parsing of [multiple document formats][supported_formats] with ease\n\n"
        "[supported_formats]: https://example.com/formats\n",
        encoding="utf-8",
    )
    skills = DocumentParsingSkills()
    result = skills.parse_once(md_file, Batch(route="NATIVE", pages=()))
    items = result.parts[0]["items"]
    assert [it["kind"] for it in items] == ["paragraph", "heading", "paragraph", "list"]
    assert items[0]["text"] == "Docling"
    assert items[0]["anchors"][0]["node_path"] == "line:1-3"
    assert items[2]["text"] == "arXiv · Docs"
    assert "img.shields.io" not in items[2]["text"]
    assert items[3]["text"] == "Parsing of multiple document formats with ease"
    assert all("[supported_formats]:" not in it["text"] for it in items)


def test_detect_page_rotation_recovers_all_four_orientations():
    from PIL import Image, ImageDraw, ImageFont

    img = Image.new("RGB", (900, 520), "white")
    draw = ImageDraw.Draw(img)
    try:
        font = ImageFont.truetype("msyh.ttc", 32)
    except Exception:
        font = ImageFont.load_default()
    lines = [
        "ParseDock Multi-Source Document Parsing Agent",
        "Orientation detection and automatic rotation test.",
        "Structured layout extraction should recover upright text.",
        "Database system introduction and relational model.",
    ]
    for idx, line in enumerate(lines):
        draw.text((48, 70 + idx * 86), line, fill="black", font=font)

    skills = DocumentParsingSkills()
    # 0° 正向页
    assert skills._detect_page_rotation(img) == 0
    # 顺时针旋转 90°（头朝右） -> 应逆时针旋转 90° 恢复正向
    assert skills._detect_page_rotation(img.rotate(-90, expand=True)) == 90
    # 逆时针旋转 90°（头朝左，如雨课堂横向课件竖排 PDF） -> 应逆时针旋转 270° 恢复正向，不能被误判为 90° 倒置
    assert skills._detect_page_rotation(img.rotate(90, expand=True)) == 270
    # 倒置 180° -> 应旋转 180° 恢复正向
    assert skills._detect_page_rotation(img.rotate(180, expand=True)) == 180


def test_normalize_symbol_pua_restores_math_symbols_without_garbled_warn():
    from skills.document import _garbled_ratio, _normalize_symbol_pua

    raw = "(2) D部分依赖于主键CE，A、B部分依赖CE，R\uf0ce1NF，且 x \uf0a3 y \uf0ae z \uf0b9 0"
    normalized = _normalize_symbol_pua(raw)
    assert normalized == "(2) D部分依赖于主键CE，A、B部分依赖CE，R∈1NF，且 x ≤ y → z ≠ 0"
    assert _garbled_ratio(raw) > 0.0
    assert _garbled_ratio(normalized) == 0.0




