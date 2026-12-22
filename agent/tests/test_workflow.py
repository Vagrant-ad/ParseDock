import json
from hashlib import sha256
from io import BytesIO
from pathlib import Path
from threading import Event, get_ident
from zipfile import ZipFile

import pytest
from jsonschema import Draft202012Validator

from mock_skills import MockSkills
from test_runs import RUN, RUNS, wait_for
from workflow.skills import BatchResult, Detection, Document


def check_contract(name, data):
    path = Path(__file__).resolve().parents[2] / "contracts/openapi.json"
    spec = json.loads(path.read_text("utf-8"))
    Draft202012Validator({
        "components": spec["components"], "$ref": f"#/components/schemas/{name}",
    }).validate(data)


def test_probe_and_parse_share_single_engine_thread(client_factory, upload):
    threads = []

    class ThreadBound(MockSkills):
        def probe(self, stream):
            threads.append(get_ident())
            return super().probe(stream)

    with client_factory(skills=ThreadBound()) as client:
        assert client.post("/internal/v1/probe", files={"file": upload()["file"]}).status_code == 200
        assert client.post(RUNS, files=upload()).status_code == 202
        wait_for(client, "READY")
    assert len(threads) == 2
    assert threads[0] == threads[1]


def test_mixed_pdf_progress_and_bundle(client_factory, upload):
    paused, resume = Event(), Event()

    class PausedSkills(MockSkills):
        def parse_once(self, source, batch):
            if batch.pages == (2,):
                paused.set()
                assert resume.wait(5)
            return super().parse_once(source, batch)

    skills = PausedSkills()
    with client_factory(skills=skills) as client:
        probe = client.post("/internal/v1/probe", files={"file": upload()["file"]})
        assert probe.json() == {"format_code": "PDF", "route_code": "MIXED"}
        try:
            assert client.post(RUNS, files=upload()).status_code == 202
            assert paused.wait(3)
            current = client.get(RUN).json()
            check_contract("Worker", current)
            assert 10 < current["progress"] < 60
            assert [s["step_code"] for s in current["steps"]] == ["PROBE", "ROUTE", "PARSE"]
            assert client.get(RUN + "/bundle").status_code == 409
        finally:
            resume.set()
        worker = wait_for(client, "READY")
        check_contract("Worker", worker)
        assert worker["progress"] == 100
        assert skills.calls == [("TEXT", (1,)), ("OCR", (2,))]
        steps = worker["steps"]
        assert [s["step_code"] for s in steps] == [
            "PROBE", "ROUTE", "PARSE", "PARSE", "ASSEMBLE", "VALIDATE", "ASSESS", "FINALIZE",
        ]
        assert steps[3]["call_kind"] == "OCR_LOCAL"
        assert all(s["attempt"] == 1 and s["outcome"] == "OK" for s in steps)
        with ZipFile(BytesIO(client.get(RUN + "/bundle").content)) as archive:
            candidate = json.loads(archive.read("candidate.json"))
            check_contract("Candidate", candidate)
            assert candidate == {k: v for k, v in skills.ir.items() if k != "rev_no"}
            assert json.loads(archive.read("steps.json")) == steps
            assert archive.read("assets/3.csv") == b"value\n42\n"
            manifest = json.loads(archive.read("manifest.json"))
            assert manifest["files"] == {
                name: sha256(archive.read(name)).hexdigest() for name in archive.namelist()
                if name != "manifest.json" and not name.endswith("/")
            }
    with client_factory() as restarted:
        assert restarted.get(RUN).json() == worker


def test_reject_broken_links_before_scoring(client_factory, upload):
    skills = MockSkills()
    skills.ir["blocks"][1]["text"] = "[[asset:3]]"
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        worker = wait_for(client, "FAILED")
        assert worker["progress"] == 75
        assert worker["steps"][-1]["step_code"] == "VALIDATE"
        assert worker["steps"][-1]["outcome"] == "FAILED"
        assert client.get(RUN + "/bundle").status_code == 409
    with client_factory() as restarted:
        assert restarted.get(RUN).json() == worker


@pytest.mark.parametrize("route,expected", [
    ("TEXT", [("TEXT", (1, 2))]),
    ("OCR", [("OCR", (1, 2))]),
    ("MIXED", [("TEXT", (1,)), ("OCR", (2,))]),
])
def test_explicit_route(client_factory, upload, route, expected):
    skills = MockSkills()
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload(config={"route": route})).status_code == 202
        worker = wait_for(client, "READY")
        assert skills.calls == expected
        assert [step["step_no"] for step in worker["steps"]] == list(range(1, len(expected) + 7))


def test_native_document_without_page_numbers(client_factory, upload):
    class NativeSkills(MockSkills):
        def probe(self, stream):
            return Detection(format_code="TXT", route_code="NATIVE")

        def assemble(self, results, directory):
            block = self.ir["blocks"][0]
            block["anchors"] = [{"kind": "NODE", "node_path": "line:1", "part_no": 1}]
            return Document(blocks=[block], assets=[])

        def assess(self, document):
            return dict(self.ir["quality"], unit="block", checked=1, warned=0, quality_score=1, issues=[])

    skills = NativeSkills()
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        wait_for(client, "READY")
        assert skills.calls == [("NATIVE", ())]
        with ZipFile(BytesIO(client.get(RUN + "/bundle").content)) as archive:
            candidate = json.loads(archive.read("candidate.json"))
            assert candidate["blocks"][0]["anchors"] == [
                {"kind": "NODE", "node_path": "line:1", "part_no": 1}
            ]
            assert not candidate["quality"]["issues"]


@pytest.mark.parametrize("failure,stage", [
    ("exception", "PARSE"), ("missing_page", "PARSE"), ("missing", "VALIDATE"), ("anchors", "VALIDATE"),
    ("bounds", "VALIDATE"), ("orphan", "VALIDATE"), ("path", "VALIDATE"),
    ("check", "VALIDATE"), ("quality", "ASSESS"), ("issue", "ASSESS"),
])
def test_invalid_result_is_not_downloadable(client_factory, upload, failure, stage):
    class InvalidSkills(MockSkills):
        def parse_once(self, source, batch):
            if failure == "exception":
                raise RuntimeError("private input")
            if failure == "missing_page":
                return BatchResult(parts=[])
            return super().parse_once(source, batch)

        def assemble(self, results, directory):
            doc = super().assemble(results, directory)
            if failure == "missing":
                (directory / "assets/3.csv").unlink()
            if failure == "anchors":
                doc.blocks[0]["anchors"] = []
            if failure == "bounds":
                doc.blocks[0]["anchors"][0]["bbox"] = [1, 1, 0, 0]
            if failure == "orphan":
                doc.blocks.pop()
            if failure == "path":
                doc.assets[0]["path"] = "../input"
            return doc

        def validate(self, document):
            return failure != "check"

        def assess(self, document):
            quality = self.ir["quality"]
            if failure == "quality":
                quality["quality_score"] = 2
            if failure == "issue":
                quality["issues"][0]["part_no"] = 99
            return quality

    with client_factory(skills=InvalidSkills()) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        worker = wait_for(client, "FAILED")
        assert worker["steps"][-1]["step_code"] == stage
        assert worker["steps"][-1]["outcome"] == "FAILED"
        assert "private input" not in str(worker)
        assert client.get(RUN + "/bundle").status_code == 409


def test_preview_delivered_with_digest(client_factory, upload):
    class PreviewSkills(MockSkills):
        def assemble(self, results, directory):
            document = super().assemble(results, directory)
            (directory / "previews").mkdir()
            (directory / "previews/1.png").write_bytes(b"preview")
            return document

    with client_factory(skills=PreviewSkills()) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        wait_for(client, "READY")
        with ZipFile(BytesIO(client.get(RUN + "/bundle").content)) as archive:
            assert archive.read("previews/1.png") == b"preview"
            files = json.loads(archive.read("manifest.json"))["files"]
            assert files["previews/1.png"] == sha256(b"preview").hexdigest()


@pytest.mark.parametrize("routes,batches", [(["TEXT"] * 100, 10), (["TEXT", "OCR"] * 50, 100)])
def test_hundred_page_batch_order(client_factory, upload, routes, batches):
    class LongDocument(MockSkills):
        def probe(self, stream):
            return Detection(format_code="PDF", route_code="MIXED", page_routes=routes)

        def assemble(self, results, directory):
            pages = [page for result in results for page in result.parts]
            blocks = []
            for page in pages:
                anchor = dict(self.ir["blocks"][0]["anchors"][0], page_no=page)
                blocks.append(dict(self.ir["blocks"][0], block_no=page, read_order=page, anchors=[anchor]))
            return Document(blocks=blocks, assets=[])

        def assess(self, document):
            return dict(self.ir["quality"], checked=100, warned=0, quality_score=1, issues=[])

    skills = LongDocument()
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        worker = wait_for(client, "READY")
        assert len(skills.calls) == batches
        assert [page for _, pages in skills.calls for page in pages] == list(range(1, 101))
        assert len(worker["steps"]) == batches + 6
