import json
from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile

import pytest

from test_model import ConflictSkills, approved, configure
from test_retry import RepairSkills
from test_runs import RUN, RUNS, wait_for
from test_workflow import check_contract

REPLAY = "/internal/v1/replay"


def run(client, upload, **kwargs):
    assert client.post(RUNS, files=upload(**kwargs)).status_code == 202
    worker = wait_for(client, "READY")
    return worker, client.get(RUN + "/bundle").content


def replay(client, data, number, version="1"):
    return client.post(REPLAY, files={"snapshot": ("snapshot", data)},
                       data={"step_no": number, "rule_ver": version})


def digest(root):
    return {p: sha256(p.read_bytes()).digest() for p in root.rglob("*") if p.is_file()}


def test_route_replay_after_restart_is_read_only(client_factory, upload, tmp_path):
    with client_factory(skills=RepairSkills()) as client:
        worker, bundle = run(client, upload)
    before = digest(tmp_path)
    with client_factory(skills=RepairSkills()) as client:
        with ZipFile(BytesIO(bundle)) as archive:
            snapshot = archive.read("snapshots/000002.json")
        for data in (bundle, snapshot):
            response = replay(client, data, 2)
            assert response.status_code == 200
            diff = response.json()
            check_contract("Diff", diff)
            assert diff["step_no"] == 2 and diff["changed"] is False
            assert diff["original"] == diff["replayed"] == worker["steps"][1]["after_value"]
        assert client.get(RUN).json() == worker
        assert client.get(RUN + "/bundle").content == bundle
    assert digest(tmp_path) == before


def test_original_steps_and_changed_quality(client_factory, upload):
    from mock_skills import MockSkills

    skills = MockSkills()
    with client_factory(skills=skills) as client:
        worker, bundle = run(client, upload)
        for step in worker["steps"]:
            response = replay(client, bundle, step["step_no"])
            assert response.status_code == 200, step["step_code"]
            assert response.json()["changed"] is False
        skills.ir["quality"].update(quality_score=1, warned=0, issues=[])
        diff = replay(client, bundle, 7).json()
        assert diff["changed"] is True
        assert diff["original"]["quality_score"] == 0.5
        assert diff["replayed"]["quality_score"] == 1
        skills.ir["quality"]["rule_ver"] = "2"
        assert replay(client, bundle, 7).status_code == 409
        assert client.get(RUN).json() == worker


def test_repair_steps_use_original_plan(client_factory, upload):
    with client_factory(skills=RepairSkills()) as client:
        worker, bundle = run(client, upload)
        for step in worker["steps"]:
            if step["step_code"] in {"DIAGNOSE", "DECIDE", "RETRY", "MERGE", "ASSEMBLE", "SELECT"}:
                response = replay(client, bundle, step["step_no"])
                assert response.status_code == 200, step["step_code"]
                assert response.json()["replayed"] == step["after_value"]


def test_bad_inputs_rejected_without_changing_history(client_factory, upload, tmp_path):
    with client_factory(skills=RepairSkills()) as client:
        _, bundle = run(client, upload)
        before = digest(tmp_path)
        with ZipFile(BytesIO(bundle)) as archive:
            data = archive.read("snapshots/000002.json")
        assert replay(client, data, 1).status_code == 422
        assert replay(client, data, 2, "2").status_code == 409
        assert replay(client, bundle, 999).status_code == 404
        for invalid in (b"{}", b"invalid", bundle[:-1], data.replace(b"AUTO", b"TEXT")):
            result = replay(client, invalid, 2)
            assert result.status_code == 422
            assert result.json()["retryable"] is False
        assert digest(tmp_path) == before


@pytest.mark.parametrize("outcome", ["OK", "BLOCKED", "OFF", "FAILED", "STOP"])
def test_model_history_never_invokes_model_or_policy(client_factory, upload, monkeypatch, outcome):
    configure(monkeypatch)
    calls = []

    async def choose(payload):
        calls.append("model")
        if outcome == "FAILED":
            raise TimeoutError()
        action = "STOP" if outcome == "STOP" else "SWITCH_TEXT"
        return json.dumps({"decisions": [{"id": 1, "action": action}]})

    def policy(number):
        calls.append("policy")
        return approved(number) if outcome != "BLOCKED" else None

    mode = "OFF" if outcome == "OFF" else "EXTERNAL"
    with client_factory(skills=ConflictSkills(), current_policy=policy, model_call=choose) as client:
        worker, bundle = run(client, upload, model_mode=mode, model_ver=None if mode == "OFF" else "qwen-flash")
        model = next(s for s in worker["steps"] if s["step_code"] == "MODEL")
        expected = "OK" if outcome == "STOP" else "BLOCKED" if outcome == "OFF" else outcome
        assert model["outcome"] == expected
        original_calls = calls.copy()
        diff = replay(client, bundle, model["step_no"])
        assert diff.status_code == 200
        assert diff.json()["changed"] is False
        result = diff.json()["replayed"]
        assert result["outcome"] == expected
        actions = [b["action"] for b in result["repairs"]]
        assert actions == {"OK": ["SWITCH_TEXT"], "STOP": []}.get(outcome, ["ENHANCE_OCR"])
        assert calls == original_calls


def test_quality_issue_change_without_score_change(client_factory, upload):
    from mock_skills import MockSkills

    skills = MockSkills()
    with client_factory(skills=skills) as client:
        _, bundle = run(client, upload)
        skills.ir["quality"]["issues"][0]["rule_code"] = "READ_ORDER"
        diff = replay(client, bundle, 7).json()
        assert diff["changed"] and diff["replayed"]["issues"][0]["rule_code"] == "READ_ORDER"


def test_partial_merge_and_failed_range(client_factory, upload):
    from test_retry import PartialRepair

    with client_factory(skills=PartialRepair()) as client:
        worker, bundle = run(client, upload)
        for step in worker["steps"]:
            if step["step_code"] == "MERGE":
                diff = replay(client, bundle, step["step_no"]).json()
                assert diff["replayed"] == {"repaired": 2, "retained": 1}
            if step["outcome"] == "FAILED":
                result = replay(client, bundle, step["step_no"])
                assert result.status_code == 422
                assert result.json()["code"] == "NOT_REPLAYABLE"
        assert client.get(RUN).json() == worker


def test_source_and_local_bundle_integrity(client_factory, upload, tmp_path):
    with client_factory(skills=RepairSkills()) as client:
        _, bundle = run(client, upload)
        with ZipFile(BytesIO(bundle)) as archive:
            data = archive.read("snapshots/000002.json")
        source = next(tmp_path.glob("*/input"))
        source.write_bytes(b"other")
        assert replay(client, bundle, 1).status_code == 422
        (source.parent / "bundle.zip").write_bytes(b"damaged")
        download = client.get(RUN + "/bundle")
        assert download.status_code == 503
        assert download.json()["code"] == "BUNDLE_INVALID"
        assert replay(client, data, 2).status_code == 422
        assert replay(client, bundle, 2).status_code == 200


def test_fallback_replay(client_factory, upload):
    class NoImprovement(RepairSkills):
        def assess(self, document):
            return super().assess(document) if self.rounds == 1 else self.ir["quality"]

    with client_factory(skills=NoImprovement()) as client:
        worker, bundle = run(client, upload)
        fallback = next(s for s in worker["steps"] if s["step_code"] == "FALLBACK")
        assert replay(client, bundle, fallback["step_no"]).json()["replayed"] == {"selected": 1}
