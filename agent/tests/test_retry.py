import json
from io import BytesIO
from zipfile import ZipFile

import pytest

from mock_skills import MockSkills
from test_runs import RUN, RUNS, wait_for
from test_workflow import check_contract
from workflow.skills import BatchResult, Detection, Document, TemporaryParseError


def download(client):
    response = client.get(RUN + "/bundle")
    assert response.status_code == 200
    with ZipFile(BytesIO(response.content)) as archive:
        return {name: archive.read(name) for name in archive.namelist()}


class RepairSkills(MockSkills):
    def __init__(self):
        super().__init__()
        self.rounds = 0
        self.requests = []
        for page, anchor in enumerate(self.ir["blocks"][2]["anchors"], 2):
            anchor["page_no"] = page

    def probe(self, stream):
        return Detection(format_code="PDF", route_code="TEXT", page_routes=["TEXT"] * 3,
                         actions={"SWITCH_OCR", "ENHANCE_OCR"})

    def parse_once(self, source, batch):
        self.requests.append((batch.route, batch.pages, batch.action))
        return super().parse_once(source, batch)

    def assemble(self, results, directory):
        self.rounds += 1
        assert [p for result in results for p in result.parts] == [1, 2, 3]
        (directory / "assets").mkdir()
        (directory / "assets/2.png").write_bytes(f"image-{self.rounds}".encode())
        (directory / "assets/3.csv").write_bytes(f"table-{self.rounds}".encode())
        return Document(blocks=self.ir["blocks"], assets=self.ir["assets"])

    def assess(self, document):
        quality = self.ir["quality"]
        if self.rounds == 1:
            issue = dict(quality["issues"][0], block_no=1, part_no=1, rule_code="MISSING_TEXT")
            return dict(quality, issues=[issue])
        return dict(quality, warned=0, quality_score=1, issues=[])


@pytest.mark.parametrize("route", ["AUTO", "MIXED", "TEXT", "OCR", "NATIVE"])
def test_permitted_routes_and_single_page_repair(client_factory, upload, route):
    skills = RepairSkills()
    with client_factory(skills=skills) as client:
        files = upload(config={"route": route})
        assert client.post(RUNS, files=files).status_code == 202
        worker = wait_for(client, "READY")
        check_contract("Worker", worker)
        files = download(client)
        candidate = json.loads(files["candidate.json"])
        check_contract("Candidate", candidate)
        assert json.loads(files["steps.json"]) == worker["steps"]
        if route in ("AUTO", "MIXED"):
            assert skills.requests == [("TEXT", (1, 2, 3), None), ("OCR", (1,), "SWITCH_OCR")]
            assert candidate["quality"]["warned"] == 0
            assert files["assets/2.png"] == b"image-2"
            assert [s["attempt"] for s in worker["steps"] if s["step_code"] == "VALIDATE"] == [1, 2]
        else:
            assert skills.requests == [(route, (1, 2, 3), None)]
            assert candidate["quality"]["warned"] == 1
            assert files["assets/2.png"] == b"image-1"


@pytest.mark.parametrize("failure", ["parse", "assemble", "invalid", "score", "tie", "worse"])
def test_preserve_first_candidate(client_factory, upload, failure):
    class Unsuccessful(RepairSkills):
        def parse_once(self, source, batch):
            if batch.action and failure == "parse":
                raise RuntimeError("private text")
            return super().parse_once(source, batch)

        def assemble(self, results, directory):
            doc = super().assemble(results, directory)
            (directory / "previews").mkdir()
            (directory / "previews/1.png").write_bytes(str(self.rounds).encode())
            if self.rounds == 2:
                if failure == "assemble":
                    raise RuntimeError("private text")
                if failure == "invalid":
                    doc.blocks[0]["anchors"] = []
            return doc

        def assess(self, document):
            if self.rounds == 1:
                return super().assess(document)
            if failure == "score":
                raise RuntimeError("private text")
            return dict(self.ir["quality"], quality_score=0.5 if failure == "tie" else 0.25)

    skills = Unsuccessful()
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        worker = wait_for(client, "READY")
        files = download(client)
        assert files["assets/2.png"] == b"image-1"
        assert files["previews/1.png"] == b"1"
        assert json.loads(files["candidate.json"])["quality"]["issues"][0]["rule_code"] == "MISSING_TEXT"
        assert any(s["step_code"] == "FALLBACK" for s in worker["steps"])
        assert max(s["attempt"] for s in worker["steps"]) == 2
        assert "private text" not in str(worker)
        assert client.post(RUNS, files=upload()).json()["state"] == "READY"
        assert download(client) == files


class PartialRepair(MockSkills):
    def __init__(self):
        super().__init__()
        self.rounds = []
        self.retried = []

    def probe(self, stream):
        return Detection(format_code="PDF", route_code="TEXT", page_routes=["TEXT"] * 100,
                         actions={"SWITCH_OCR"})

    def parse_once(self, source, batch):
        if batch.action:
            self.retried.append(batch.pages)
            if 67 in batch.pages:
                raise RuntimeError("table failed")
        return BatchResult(parts=[(page, 2 if batch.action else 1) for page in batch.pages],
                           used_ocr=bool(batch.action))

    def assemble(self, results, directory):
        pages = dict(part for result in results for part in result.parts)
        self.rounds.append(pages)
        blocks = []
        for number, page in enumerate((5, 23), 1):
            anchor = dict(self.ir["blocks"][0]["anchors"][0], page_no=page)
            blocks.append(dict(self.ir["blocks"][0], block_no=number, read_order=number,
                               text=f"{page}-{pages[page]}", anchors=[anchor]))
        table = self.ir["blocks"][2]
        for anchor, page in zip(table["anchors"], (67, 68)):
            anchor["page_no"] = page
        (directory / "assets").mkdir()
        (directory / "assets/3.csv").write_bytes(bytes([pages[67], pages[68]]))
        return Document(blocks=[*blocks, table], assets=[self.ir["assets"][1]])

    def assess(self, document):
        quality = self.ir["quality"]
        issues = [
            dict(quality["issues"][0], issue_no=i, block_no=i, part_no=1, rule_code="MISSING_TEXT")
            for i in ([1, 2, 3] if len(self.rounds) == 1 else [3])
        ]
        return dict(quality, checked=100, warned=len(issues), issues=issues,
                    quality_score=1 - len(issues) / 100)


def test_partial_success_with_cross_page_fallback(client_factory, upload):
    skills = PartialRepair()
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        worker = wait_for(client, "READY")
        assert skills.retried == [(5,), (23,), (67, 68)]
        assert skills.rounds[1] == {p: 2 if p in (5, 23) else 1 for p in range(1, 101)}
        files = download(client)
        assert files["assets/3.csv"] == bytes([1, 1])
        candidate = json.loads(files["candidate.json"])
        assert candidate["quality"]["warned"] == 1
        assert [a["page_no"] for a in candidate["blocks"][2]["anchors"]] == [67, 68]
        assert [b["text"] for b in candidate["blocks"][:2]] == ["5-2", "23-2"]
        steps = worker["steps"]
        assert [s["step_no"] for s in steps] == list(range(1, len(steps) + 1))
        assert [s["outcome"] for s in steps if s["step_code"] == "RETRY"] == ["OK", "OK", "FAILED"]
        assert [s["step_code"] for s in steps][-6:] == [
            "MERGE", "ASSEMBLE", "VALIDATE", "ASSESS", "SELECT", "FINALIZE",
        ]


@pytest.mark.parametrize("persistent", [False, True])
def test_missing_batches_share_budget(client_factory, upload, persistent):
    class Unstable(MockSkills):
        def parse_once(self, source, batch):
            self.calls.append((batch.pages, batch.action))
            if not batch.action or persistent and batch.pages == (2,):
                raise TemporaryParseError()
            return BatchResult(parts=list(batch.pages), used_ocr=batch.route == "OCR")

    skills = Unstable()
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        worker = wait_for(client, "FAILED" if persistent else "READY")
        assert skills.calls == [((1,), None), ((2,), None), ((1,), "REPEAT"), ((2,), "REPEAT")]
        assert max(s["attempt"] for s in worker["steps"]) == 2
        assert client.get(RUN + "/bundle").status_code == (409 if persistent else 200)
        assert client.post(RUNS, files=upload()).json()["state"] == worker["state"]
        assert len(skills.calls) == 4


def test_temporary_page_failure_can_return_multiple_keyed_regions(client_factory, upload):
    class Regions(RepairSkills):
        def parse_once(self, source, batch):
            if not batch.action:
                raise TemporaryParseError()
            return BatchResult(parts=[1, 2, 3], units=("a", "b", "c"))

        def probe(self, stream):
            return Detection(format_code="PDF", route_code="TEXT", page_routes=["TEXT"])

        def assemble(self, results, directory):
            document = super().assemble(results, directory)
            for block in document.blocks:
                for anchor in block["anchors"]:
                    anchor["page_no"] = 1
            return document

    with client_factory(skills=Regions()) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        assert wait_for(client, "READY")["steps"][-1]["attempt"] == 2


@pytest.mark.parametrize("native", [True, False])
def test_keyed_fragment_repair_preserves_other_units(client_factory, upload, native):
    class Fragments(MockSkills):
        def probe(self, stream):
            return Detection(format_code="TXT" if native else "PDF",
                             route_code="NATIVE" if native else "OCR",
                             page_routes=[] if native else ["OCR"],
                             actions={"ALTERNATE_ADAPTER", "ENHANCE_OCR"})

        def parse_once(self, source, batch):
            self.calls.append((batch.route, batch.units, batch.action))
            if not batch.action:
                return BatchResult(parts=["keep", "bad"], units=("a", "b"))
            return BatchResult(parts=["fixed"], units=batch.units, used_ocr=not native)

        def assemble(self, results, directory):
            blocks = []
            for i, text in enumerate(results[0].parts, 1):
                anchor = {"kind": "NODE", "part_no": 1, "node_path": f"line:{i}"}
                if not native:
                    anchor = self.ir["blocks"][0]["anchors"][0]
                blocks.append(dict(self.ir["blocks"][0], text=text, block_no=i,
                                   read_order=i, anchors=[anchor]))
            return Document(blocks=blocks, assets=[], block_units={1: ("a",), 2: ("b",)})

        def assess(self, document):
            q = self.ir["quality"]
            issues = []
            if document.blocks[1]["text"] == "bad":
                issues.append(dict(q["issues"][0], block_no=2, part_no=1,
                                   rule_code="READ_ORDER" if native else "LOW_OCR"))
            return dict(q, unit="block", issues=issues, warned=len(issues),
                        quality_score=1 - len(issues) / 2)

    skills = Fragments()
    route = "NATIVE" if native else "OCR"
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload(config={"route": route})).status_code == 202
        wait_for(client, "READY")
        assert skills.calls == [(route, (), None),
                                (route, ("b",), "ALTERNATE_ADAPTER" if native else "ENHANCE_OCR")]
        result = json.loads(download(client)["candidate.json"])
        assert [b["text"] for b in result["blocks"]] == ["keep", "fixed"]
        check_contract("Candidate", result)


def test_overlap_extends_scope_without_duplicate_retries(client_factory, upload):
    skills = RepairSkills()
    skills.ir["blocks"][2]["anchors"][0]["page_no"] = 1
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        wait_for(client, "READY")
        assert skills.requests == [("TEXT", (1, 2, 3), None), ("OCR", (1, 3), "SWITCH_OCR")]


@pytest.mark.parametrize("fixed", [True, False])
def test_targeted_hard_failure_rechecked_once(client_factory, upload, fixed):
    from workflow.skills import RepairRequired

    class InvalidStructure(RepairSkills):
        def probe(self, stream):
            return Detection(format_code="PDF", route_code="TEXT", page_routes=["TEXT"] * 3,
                             actions={"ALTERNATE_ADAPTER"})

        def validate(self, document):
            if self.rounds == 1 or not fixed:
                raise RepairRequired("BROKEN_ASSET", block_no=3)
            return True

    skills = InvalidStructure()
    with client_factory(skills=skills) as client:
        assert client.post(RUNS, files=upload(config={"route": "TEXT"})).status_code == 202
        worker = wait_for(client, "READY" if fixed else "FAILED")
        assert skills.requests == [("TEXT", (1, 2, 3), None), ("TEXT", (2, 3), "ALTERNATE_ADAPTER")]
        assert [s["outcome"] for s in worker["steps"] if s["step_code"] == "VALIDATE"] == [
            "FAILED", "OK" if fixed else "FAILED",
        ]
        assert client.get(RUN + "/bundle").status_code == (200 if fixed else 409)


def test_progress_and_decision_audit(tmp_path, upload):
    from app.models import Internal
    from workflow.graph import build_executor

    meta = Internal.model_validate_json(upload()["meta"][1])
    source = tmp_path / "input"
    source.write_bytes(b"sample")
    progress, steps = [], []

    def report(value, step):
        progress.append(value)
        steps.append(step)

    build_executor(PartialRepair())(meta, source, tmp_path / "bundle.zip", report)
    assert progress == sorted(progress)
    assert max(progress) < 100
    decision = next(s for s in steps if s.step_code == "DECIDE")
    assert decision.before_value == {"route": "AUTO", "max_attempts": 2}
    assert {item["action"] for item in decision.after_value} == {"SWITCH_OCR"}
    selection = next(s for s in steps if s.step_code == "SELECT")
    assert selection.before_value["warned"] == 3
    assert selection.after_value["warned"] == 1
    assert selection.after_value["selected"] == 2


def test_coalesce_repairs_batches_large_consecutive_pages():
    from workflow.decision import coalesce_repairs
    from workflow.skills import Batch

    small = [Batch(route="OCR", pages=(p,), action="ENHANCE_OCR") for p in range(1, 5)]
    assert coalesce_repairs(small) == small

    large = [Batch(route="OCR", pages=(p,), action="ENHANCE_OCR") for p in range(1, 21)]
    merged = coalesce_repairs(large, max_pages=8)
    assert [b.pages for b in merged] == [
        (1, 2, 3, 4, 5, 6, 7, 8),
        (9, 10, 11, 12, 13, 14, 15, 16),
        (17, 18, 19, 20),
    ]
