import io
from pathlib import Path

import pytest

pytest.importorskip("pypdfium2")
pytest.importorskip("docling")

from skills.document import DocumentParsingSkills
from workflow.skills import Batch, BatchResult
from workflow.validation import validate_candidate, validate_document


FIXTURES = Path(__file__).resolve().parent / "fixtures"


def test_probe_digital_pdf():
    with (FIXTURES / "sample_text.pdf").open("rb") as stream:
        detection = DocumentParsingSkills().probe(stream)

    assert detection.format_code == "PDF"
    assert detection.route_code == "TEXT"
    assert detection.page_routes == ["TEXT", "TEXT"]
    assert detection.actions == set()


def test_probe_image():
    with (FIXTURES / "sample_image.png").open("rb") as stream:
        detection = DocumentParsingSkills().probe(stream)

    assert detection.format_code == "IMAGE"
    assert detection.route_code == "OCR"
    assert detection.page_routes == ["OCR"]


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
    assert detection.format_code == "IMAGE"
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

