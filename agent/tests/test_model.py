import asyncio
import json
from threading import Event

import httpx2
import langsmith
import pytest
from openai import APIStatusError

from app.config import ModelSettings
from test_retry import RepairSkills, download
from test_runs import RUN, RUNS, wait_for
from workflow.model import chat
from workflow.policy import Policy
from workflow.skills import Detection


class ConflictSkills(RepairSkills):
    def probe(self, stream):
        return Detection(format_code="PDF", route_code="OCR", page_routes=["OCR"] * 3,
                         actions={"ENHANCE_OCR", "SWITCH_TEXT"})

    def assess(self, document):
        if self.rounds > 1:
            return super().assess(document)
        q = self.ir["quality"]
        issues = [
            dict(q["issues"][0], block_no=1, part_no=1, issue_no=i, rule_code=rule,
                 reason="PRIVATE DOCUMENT /path/to/source")
            for i, rule in enumerate(["LOW_OCR", "LOW_OCR", "GARBLED"], 1)
        ]
        return dict(q, issues=issues)


@pytest.mark.parametrize("route,expected", [("AUTO", 1), ("OCR", 0)])
def test_conflict_is_filtered_before_call(client_factory, upload, monkeypatch, route, expected):
    configure(monkeypatch)
    calls = []

    async def choose(payload):
        calls.append(payload)
        return '{"decisions":[{"id":1,"action":"SWITCH_TEXT"}]}'

    skills = ConflictSkills()
    with client_factory(skills=skills, model_call=choose, current_policy=approved) as client:
        files = upload(config={"route": route}, model_mode="EXTERNAL", model_ver="qwen-flash")
        assert client.post(RUNS, files=files).status_code == 202
        worker = wait_for(client, "READY")
        assert client.post(RUNS, files=files).json()["state"] == "READY"
        assert len(calls) == expected
        if expected:
            assert calls == [[{"id": 1, "route": "OCR", "rules": ["LOW_OCR", "GARBLED"],
                               "actions": ["ENHANCE_OCR", "SWITCH_TEXT", "STOP"]}]]
            assert skills.requests[-1] == ("TEXT", (1,), "SWITCH_TEXT")
            assert [s["call_kind"] for s in worker["steps"]].count("EXTERNAL") == 1
        else:
            assert skills.requests[-1] == ("OCR", (1,), "ENHANCE_OCR")
        assert json.loads(download(client)["steps.json"]) == worker["steps"]


def configure(monkeypatch):
    monkeypatch.setenv("MODEL_MODE", "EXTERNAL")
    monkeypatch.setenv("MODEL_VER", "qwen-flash")
    monkeypatch.setenv("MODEL_BASE_URL", "https://dashscope.aliyuncs.com/compatible-mode/v1")
    monkeypatch.setenv("ALLOW_EXTERNAL", "true")
    monkeypatch.setenv("MODEL_API_KEY", "synthetic-key")


def approved(policy_id):
    assert policy_id == "1"
    return Policy(model_mode="EXTERNAL", model_ver="qwen-flash")


@pytest.mark.parametrize("status", [200, 429, 503])
def test_langchain_transport(monkeypatch, status):
    configure(monkeypatch)
    requests = []
    reply = '{"decisions":[{"id":1,"action":"STOP"}]}'

    def respond(request):
        requests.append(request)
        return httpx2.Response(status, json={
            "model": "qwen-flash", "id": "test", "object": "chat.completion", "created": 1,
            "choices": [{"index": 0, "finish_reason": "stop",
                         "message": {"role": "assistant", "content": reply}}],
        })

    request = chat(ModelSettings.load(), [{"id": 1}], transport=httpx2.MockTransport(respond))
    if status == 200:
        assert asyncio.run(request) == reply
    else:
        with pytest.raises(APIStatusError):
            asyncio.run(request)
    assert len(requests) == 1
    assert requests[0].url.path == "/compatible-mode/v1/chat/completions"
    body = json.loads(requests[0].content)
    assert body["model"] == "qwen-flash"
    assert body["enable_thinking"] is False
    assert body["max_tokens"] == 256
    assert body["temperature"] == 0
    assert body["response_format"] == {"type": "json_object"}
    assert "tools" not in body


def test_local_without_key_does_not_inherit_openai_token(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "unrelated-synthetic-key")
    settings = ModelSettings("LOCAL", "local-test", "http://127.0.0.1:8001/v1", "")
    seen = []

    def respond(request):
        seen.append(request.headers.get("authorization"))
        return httpx2.Response(200, json={
            "id": "test", "model": "local-test", "object": "chat.completion", "created": 1,
            "choices": [{"index": 0, "finish_reason": "stop",
                         "message": {"role": "assistant", "content": "{}"}}],
        })

    asyncio.run(chat(settings, [], transport=httpx2.MockTransport(respond)))
    assert seen == [None]


@pytest.mark.parametrize("case", [
    "off", "deployment_off", "disallowed", "missing_key", "wrong_model", "policy_off",
    "policy_unavailable", "policy_missing", "policy_version", "external_to_local",
    "local_to_external", "unknown_host", "insecure", "link_local",
])
def test_unapproved_model_blocked(client_factory, upload, monkeypatch, case):
    configure(monkeypatch)
    mode = "EXTERNAL"
    calls = []
    if case == "off":
        mode = "OFF"
    if case == "deployment_off":
        monkeypatch.setenv("MODEL_MODE", "OFF")
    if case == "disallowed":
        monkeypatch.setenv("ALLOW_EXTERNAL", "false")
    if case == "missing_key":
        monkeypatch.delenv("MODEL_API_KEY")
    if case == "wrong_model":
        monkeypatch.setenv("MODEL_VER", "unapproved")
    if case == "external_to_local":
        monkeypatch.setenv("MODEL_MODE", "LOCAL")
    if case in ("local_to_external", "link_local"):
        mode = "LOCAL"
        monkeypatch.setenv("MODEL_MODE", mode)
    if case == "unknown_host":
        monkeypatch.setenv("MODEL_BASE_URL", "https://dashscope.aliyuncs.com.invalid/v1")
    if case == "insecure":
        monkeypatch.setenv("MODEL_BASE_URL", "http://dashscope.aliyuncs.com/compatible-mode/v1")
    if case == "link_local":
        monkeypatch.setenv("MODEL_BASE_URL", "http://169.254.169.254/v1")

    def policy(policy_id):
        if case == "policy_unavailable":
            raise TimeoutError("private diagnostic")
        if case == "policy_off":
            return Policy("OFF", None)
        return Policy(mode, "other" if case == "policy_version" else "qwen-flash")

    async def choose(payload):
        calls.append(payload)
        return '{"decisions":[{"id":1,"action":"STOP"}]}'

    skills = ConflictSkills()
    with client_factory(skills=skills, model_call=choose,
                        current_policy=None if case == "policy_missing" else policy) as client:
        assert client.post(RUNS, files=upload(model_mode=mode, model_ver="qwen-flash")).status_code == 202
        worker = wait_for(client, "READY")
        assert calls == []
        assert skills.requests[-1][-1] == "ENHANCE_OCR"
        assert [s["outcome"] for s in worker["steps"] if s["step_code"] == "MODEL"] == ["BLOCKED"]


@pytest.mark.parametrize("reply", [
    "", "not json", "timeout", "exception", '{"decisions":[]}',
    '{"decisions":[{"id":1,"action":"SWITCH_OCR"}]}',
    '{"decisions":[{"id":2,"action":"STOP"}]}',
    '{"decisions":[{"id":1,"action":"STOP","pages":[100]}]}',
    '{"decisions":[{"id":1,"action":"STOP"},{"id":1,"action":"STOP"}]}',
    '{"decisions":[{"id":"1","action":"STOP"}]}',
    '{"decisions":[{"id":1,"action":"STOP","action":"SWITCH_TEXT"}]}',
])
def test_bad_decision_falls_back_once(client_factory, upload, monkeypatch, reply):
    configure(monkeypatch)
    calls = []
    if reply == "timeout":
        monkeypatch.setattr("workflow.model.TIMEOUT", 0.05)

    async def choose(payload):
        calls.append(payload)
        if reply == "timeout":
            await asyncio.sleep(1)
        if reply == "exception":
            raise RuntimeError("sensitive-provider-error")
        return reply

    skills = ConflictSkills()
    with client_factory(skills=skills, current_policy=approved, model_call=choose) as client:
        assert client.post(RUNS, files=upload(model_mode="EXTERNAL", model_ver="qwen-flash")).status_code == 202
        worker = wait_for(client, "READY")
        assert len(calls) == 1
        assert [s["outcome"] for s in worker["steps"] if s["step_code"] == "MODEL"] == ["FAILED"]
        assert "sensitive-provider-error" not in str(worker)
        assert skills.requests[-1] == ("OCR", (1,), "ENHANCE_OCR")


def test_stop_preserves_candidate_without_retry(client_factory, upload, monkeypatch):
    configure(monkeypatch)

    async def stop(payload):
        return '{"decisions":[{"id":1,"action":"STOP"}]}'

    skills = ConflictSkills()
    with client_factory(skills=skills, current_policy=approved, model_call=stop) as client:
        assert client.post(RUNS, files=upload(model_mode="EXTERNAL", model_ver="qwen-flash")).status_code == 202
        worker = wait_for(client, "READY")
        assert len(skills.requests) == 1
        assert all(s["attempt"] == 1 for s in worker["steps"])
        assert json.loads(download(client)["candidate.json"])["quality"]["warned"] == 1
        audit = next(s for s in worker["steps"] if s["step_code"] == "MODEL")
        assert audit["after_value"] == [{"id": 1, "action": "STOP"}]


def test_two_conflicts_one_call_stop_only_first(client_factory, upload, monkeypatch):
    configure(monkeypatch)
    calls = []

    class Multiple(ConflictSkills):
        def assess(self, document):
            quality = super().assess(document)
            if self.rounds == 1:
                issues = quality["issues"]
                issues.extend([dict(item, block_no=3, issue_no=i) for i, item in enumerate(issues, 4)])
            return quality

    async def choose(payload):
        calls.append(payload)
        return '{"decisions":[{"id":2,"action":"SWITCH_TEXT"},{"id":1,"action":"STOP"}]}'

    skills = Multiple()
    with client_factory(skills=skills, current_policy=approved, model_call=choose) as client:
        files = upload(model_mode="EXTERNAL", model_ver="qwen-flash")
        assert client.post(RUNS, files=files).status_code == 202
        worker = wait_for(client, "READY")
        assert len(calls) == 1 and [item["id"] for item in calls[0]] == [1, 2]
        assert skills.requests == [("OCR", (1, 2, 3), None), ("TEXT", (2, 3), "SWITCH_TEXT")]
        assert [s["attempt"] for s in worker["steps"] if s["step_code"] == "RETRY"] == [2]


def test_revocation_during_run(client_factory, upload, monkeypatch):
    configure(monkeypatch)
    assessing, resume = Event(), Event()
    policy = approved("1")
    reads, calls = [], []

    class Paused(ConflictSkills):
        def assess(self, document):
            assessing.set()
            assert resume.wait(5)
            return super().assess(document)

    def current(policy_id):
        reads.append(policy_id)
        return policy

    async def choose(payload):
        calls.append(payload)
        return ""

    with client_factory(skills=Paused(), current_policy=current, model_call=choose) as client:
        try:
            files = upload(model_mode="EXTERNAL", model_ver="qwen-flash")
            assert client.post(RUNS, files=files).status_code == 202
            assert assessing.wait(3)
            policy = Policy("OFF", None)
        finally:
            resume.set()
        worker = wait_for(client, "READY")
        assert reads == ["1"] and not calls
        assert any(s["outcome"] == "BLOCKED" for s in worker["steps"])


def test_workflow_disables_provider_tracing(tmp_path, upload, monkeypatch):
    from app.models import Internal
    from workflow.graph import build_executor

    observed = []
    monkeypatch.setenv("LANGSMITH_ENDPOINT", "http://127.0.0.1:1")

    class InspectTracing(ConflictSkills):
        def probe(self, stream):
            observed.append(langsmith.get_tracing_context()["enabled"])
            return super().probe(stream)

    source = tmp_path / "input"
    source.write_bytes(b"sample")
    meta = Internal.model_validate_json(upload()["meta"][1])
    with langsmith.tracing_context(enabled="local"):
        build_executor(InspectTracing())(meta, source, tmp_path / "bundle.zip", lambda *_: None)
    assert observed == [False]
