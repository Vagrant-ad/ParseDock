from fastapi.testclient import TestClient

from app.main import create_app


def test_bearer_required_before_reading_upload(tmp_path, monkeypatch):
    monkeypatch.setenv("AGENT_TOKEN", "test-token")
    monkeypatch.setenv("AGENT_RUN_ROOT", str(tmp_path))
    with TestClient(create_app()) as client:
        for path in ("probe", "runs", "replay"):
            response = client.post(f"/internal/v1/{path}")
            assert response.status_code == 401
            assert set(response.json()) == {"request_no", "code", "message", "retryable"}
        client.headers["Authorization"] = "Bearer wrong"
        for suffix in ("", "/bundle"):
            assert client.get("/internal/v1/runs/R1" + suffix).status_code == 403


def test_multipart_contract_and_unavailable_capabilities(client_factory, upload):
    with client_factory() as client:
        for changes in ({"max_attempts": 3}, {"request_no": "../x"}, {"extra": 1},
                        {"config": {"route": "BAD"}}, {"model_mode": "OTHER"}):
            assert client.post("/internal/v1/runs", files=upload(**changes)).status_code == 400
        assert client.post("/internal/v1/runs", files=upload()).status_code == 503
        parts = upload()
        parts["meta"] = ("meta.json", parts["meta"][1], "application/json")
        assert client.post("/internal/v1/runs", files=parts).status_code == 503
        parts["meta"] = ("meta.json", b"x" * (1024 * 1024 + 1), "application/json")
        assert client.post("/internal/v1/runs", files=parts).status_code == 413
        probe = {"file": ("doc.txt", b"test")}
        assert client.post("/internal/v1/probe", files=probe).status_code == 503
        snapshot = {"snapshot": ("step.zip", b"test")}
        replay = "/internal/v1/replay"
        assert client.post(replay, files=snapshot).status_code == 400
        data = {"step_no": "1", "rule_ver": "v1"}
        assert client.post(replay, files=snapshot, data=data).status_code == 503


def test_probe_and_replay_receive_uploaded_bytes(client_factory):
    def probe(stream):
        assert stream.read() == b"sample"
        return {"format_code": "TXT", "route_code": "NATIVE"}

    def replay(stream, step_no, rule_ver):
        assert (stream.read(), rule_ver) == (b"snapshot", "1")
        return {"step_no": step_no, "original": 1, "replayed": 2, "changed": True}

    with client_factory(probe=probe, replay=replay) as client:
        files = {"file": ("sample.txt", b"sample")}
        result = client.post("/internal/v1/probe", files=files)
        assert result.json() == {"format_code": "TXT", "route_code": "NATIVE"}
        files = {"snapshot": ("snapshot.zip", b"snapshot")}
        result = client.post("/internal/v1/replay", files=files, data={"step_no": 2, "rule_ver": "1"})
        assert result.json() == {"step_no": 2, "original": 1, "replayed": 2, "changed": True}


def test_handler_failure_uses_contract_error(client_factory):
    def failing_probe(stream):
        raise RuntimeError("private diagnostic")

    with client_factory(probe=failing_probe) as client:
        response = client.post("/internal/v1/probe", files={"file": ("a.txt", b"test")})
        assert response.status_code == 503
        assert response.json()["retryable"] is True
        assert "private diagnostic" not in response.text


def test_probe_preserves_filename_and_maps_unsupported_format_to_415(client_factory):
    from workflow.skills import UnsupportedFormatError

    seen = []

    def probe(stream):
        seen.append(getattr(stream, "name", ""))
        if seen[-1].endswith(".bad"):
            raise UnsupportedFormatError("bad format")
        return {"format_code": "DOCX", "route_code": "NATIVE"}

    with client_factory(probe=probe) as client:
        ok = client.post("/internal/v1/probe", files={"file": ("report.docx", b"PK")})
        assert ok.status_code == 200
        assert ok.json() == {"format_code": "DOCX", "route_code": "NATIVE"}

        bad = client.post("/internal/v1/probe", files={"file": ("fake.bad", b"nope")})
        assert bad.status_code == 415
        assert bad.json()["code"] == "UNSUPPORTED_FORMAT"
        assert bad.json()["retryable"] is False

    assert seen == ["report.docx", "fake.bad"]


def test_runs_preserve_source_suffix_while_keeping_canonical_input(client_factory, upload, tmp_path):
    from zipfile import ZipFile
    from test_runs import RUNS, wait_for

    seen_suffix = []

    def execute(meta, source, bundle, report):
        seen_suffix.append(source.suffix)
        assert source.read_bytes() == b"sample"
        with ZipFile(bundle, "w") as archive:
            archive.writestr("candidate.json", "{}")

    with client_factory(execute=execute) as client:
        files = upload()
        files["file"] = ("demo.docx", b"sample")
        assert client.post(RUNS, files=files).status_code == 202
        assert wait_for(client, "READY")["progress"] == 100

    assert seen_suffix == [".docx"]
    assert list(tmp_path.glob("*/input"))
    assert not list(tmp_path.glob("*/input.docx"))

