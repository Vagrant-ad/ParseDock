import json
from pathlib import Path

from workflow.skills import BatchResult, Detection, Document


class MockSkills:
    def __init__(self):
        self.calls = []
        self.ir = json.loads(
            (Path(__file__).resolve().parents[2] / "contracts/examples.json").read_text("utf-8")
        )["ir"]

    def probe(self, stream):
        assert stream.read() == b"sample"
        return Detection(format_code="PDF", route_code="MIXED", page_routes=["TEXT", "OCR"])

    def parse_once(self, source, batch):
        self.calls.append((batch.route, batch.pages))
        return BatchResult(parts=list(batch.pages), used_ocr=batch.route == "OCR")

    def assemble(self, results, directory):
        assert [page for result in results for page in result.parts] == [1, 2]
        assets = directory / "assets"
        assets.mkdir()
        (assets / "2.png").write_bytes(b"synthetic image")
        (assets / "3.csv").write_bytes(b"value\n42\n")
        return Document(blocks=self.ir["blocks"], assets=self.ir["assets"])

    def validate(self, document):
        return True

    def assess(self, document):
        return self.ir["quality"]
