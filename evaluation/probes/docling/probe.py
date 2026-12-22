"""Windows offline measurement only. Run in a separate test environment."""
import json
import os
import platform
import sys
import time
from importlib.metadata import version
from pathlib import Path

if len(sys.argv) < 3 or sys.argv[1] not in ("pdf", "ocr"):
    sys.exit("Usage: probe.py pdf|ocr FILE [FILE ...]")
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
start = time.perf_counter()

from docling.document_converter import DocumentConverter, ImageFormatOption, PdfFormatOption
from docling.datamodel.base_models import InputFormat
from docling.datamodel.pipeline_options import (
    LayoutObjectDetectionOptions, PdfPipelineOptions, RapidOcrOptions,
)
import psutil
import torch

torch.set_num_threads(8)
print(platform.platform(), version("docling"), torch.__version__,
      torch.cuda.is_available(), round(time.perf_counter() - start, 2), flush=True)

ocr_enabled = sys.argv[1] == "ocr"
options = PdfPipelineOptions(do_ocr=ocr_enabled, do_table_structure=False)
options.layout_options = LayoutObjectDetectionOptions.from_preset("layout_heron_default")
if ocr_enabled:
    model = Path(sys.prefix) / "Lib/site-packages/rapidocr/models"
    options.ocr_options = RapidOcrOptions(
        backend="onnxruntime", lang=["ch"],
        det_model_path=str(model / "PP-OCRv6_det_small.onnx"),
        rec_model_path=str(model / "PP-OCRv6_rec_small.onnx"),
        cls_model_path=str(model / "ch_ppocr_mobile_v2.0_cls_mobile.onnx"),
    )
converter = DocumentConverter(format_options={
    InputFormat.PDF: PdfFormatOption(pipeline_options=options),
    InputFormat.IMAGE: ImageFormatOption(pipeline_options=options),
})
for arg in sys.argv[2:]:
    path = Path(arg) if Path(arg).is_file() else next(Path.cwd().glob(arg))
    start = time.perf_counter()
    result = converter.convert(path)
    doc = result.document
    text = doc.export_to_markdown()
    print(json.dumps({
        "file": path.name, "status": str(result.status),
        "seconds": round(time.perf_counter() - start, 3),
        "peak_mb": int(psutil.Process().memory_info().peak_wset / 1048576),
        "pages": len(doc.pages), "texts": len(doc.texts),
        "positioned": sum(bool(item.prov) for item in doc.texts),
        "tables": len(doc.tables), "pictures": len(doc.pictures),
        "length": len(text), "title": "多源异构" in text, "metric": "99%" in text,
    }, ensure_ascii=False), flush=True)
