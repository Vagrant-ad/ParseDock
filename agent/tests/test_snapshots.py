import json
from hashlib import sha256

import pytest

from test_model import ConflictSkills, approved, configure
from test_retry import RepairSkills, download
from test_runs import RUN, RUNS, wait_for


def test_snapshots_preserve_both_attempts_and_assets(client_factory, upload):
    with client_factory(skills=RepairSkills()) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        steps = wait_for(client, "READY")["steps"]
        files = download(client)

    assert steps == json.loads(files["steps.json"])
    manifest = json.loads(files["manifest.json"])
    snapshots = {}
    for step in steps:
        name = f"snapshots/{step['step_no']:06}.json"
        record = json.loads(files[name])
        assert record["step"] == step
        assert record["request_no"] == manifest["request_no"]
        assert record["snapshot_ver"] == "1"
        assert record["rule_ver"] == "1"
        snapshots[step["step_code"]] = record
    for name, data in files.items():
        if name.startswith("snapshots/") and not name.endswith("/"):
            assert manifest["files"][name] == sha256(data).hexdigest()
    assert not snapshots["ROUTE"]["step"]["can_restore"]
    assert snapshots["ROUTE"]["input"]["detection"]["page_routes"] == ["TEXT"] * 3
    assert snapshots["RETRY"]["step"]["can_restore"]
    assert snapshots["RETRY"]["document_before"] == 1
    assert snapshots["SELECT"]["document_before"] == 2
    assert snapshots["SELECT"]["input"] == {
        "first": {"quality_score": 0.5, "warned": 1},
        "second": {"quality_score": 1, "warned": 0},
    }
    assert snapshots["DECIDE"]["input"]["repairs"][0]["action"] == "SWITCH_OCR"
    assert snapshots["ASSESS"]["input"]["batches"][0]["parts"] == 3
    assert snapshots["ASSESS"]["input"]["batches"][0]["pages"] == [1, 2, 3]
    assert snapshots["FINALIZE"]["document_before"] == 2
    for attempt in (1, 2):
        base = f"snapshots/documents/{attempt}/"
        candidate = json.loads(files[base + "candidate.json"])
        assert candidate["quality"]["warned"] == 2 - attempt
        assert files[base + "assets/2.png"] == f"image-{attempt}".encode()
    assert json.loads(files["snapshots/documents/2/candidate.json"]) == json.loads(files["candidate.json"])


def test_model_snapshot_keeps_only_anonymous_options_and_validated_choice(client_factory, upload, monkeypatch):
    configure(monkeypatch)
    calls = []

    async def choose(payload):
        calls.append(payload)
        return '{"decisions":[{"id":1,"action":"SWITCH_TEXT"}]}'

    with client_factory(skills=ConflictSkills(), current_policy=approved, model_call=choose) as client:
        files = upload(model_mode="EXTERNAL", model_ver="qwen-flash")
        assert client.post(RUNS, files=files).status_code == 202
        steps = wait_for(client, "READY")["steps"]
        model = next(s for s in steps if s["step_code"] == "MODEL")
        data = download(client)[f"snapshots/{model['step_no']:06}.json"]
    record = json.loads(data)
    assert record["input"]["options"] == calls[0]
    assert record["step"]["after_value"] == [{"id": 1, "action": "SWITCH_TEXT"}]
    assert b"PRIVATE DOCUMENT" not in data
    assert b"synthetic-key" not in data
    assert b"test-token" not in data


def test_failed_validation_retains_input_but_cannot_replace_restore_point(client_factory, upload):
    class InvalidRetry(RepairSkills):
        def validate(self, document):
            return self.rounds == 1

    with client_factory(skills=InvalidRetry()) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        steps = wait_for(client, "READY")["steps"]
        files = download(client)
    failed = next(step for step in steps if step["outcome"] == "FAILED")
    snapshot = json.loads(files[f"snapshots/{failed['step_no']:06}.json"])
    assert snapshot["document_before"] == snapshot["document_after"] == 1
    assert snapshot["input"]["assembled_attempt"] == 2
    assert json.loads(files["snapshots/documents/2/document.json"])["blocks"]
    assert "snapshots/documents/2/candidate.json" not in files
    assert files["assets/2.png"] == b"image-1"


def test_hard_failure_never_creates_a_restore_point(client_factory, upload):
    from workflow.skills import RepairRequired

    class HardFailure(RepairSkills):
        def validate(self, document):
            if self.rounds == 1:
                raise RepairRequired("MISSING_TEXT", block_no=1)
            return True

    with client_factory(skills=HardFailure()) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        steps = wait_for(client, "READY")["steps"]
        files = download(client)
    failed = next(s for s in steps if s["outcome"] == "FAILED")
    assert failed["after_value"]["issue"]["rule_code"] == "MISSING_TEXT"
    assert not next(s for s in steps if s["step_code"] == "RETRY")["can_restore"]
    assert steps[-1]["can_restore"]
    assert "snapshots/documents/1/candidate.json" not in files


@pytest.mark.parametrize("fault", ["write", "tamper", "asset"])
def test_incomplete_history_blocks_delivery(client_factory, upload, fault):
    class Damaged(RepairSkills):
        def parse_once(self, source, batch):
            root = source.parent / "snapshots"
            if batch.action:
                if fault == "write":
                    (root / "000009.json").mkdir()
                elif fault == "tamper":
                    (root / "000001.json").write_bytes(b"{}")
                else:
                    (source.parent / "attempts/1/assets/2.png").write_bytes(b"changed")
            return super().parse_once(source, batch)

    with client_factory(skills=Damaged()) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        worker = wait_for(client, "FAILED")
        assert worker["steps"][-1]["outcome"] == "FAILED"
        assert client.get(RUN + "/bundle").status_code == 409
