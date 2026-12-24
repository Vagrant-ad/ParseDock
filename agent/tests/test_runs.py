from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from shutil import copytree
from threading import Event
from time import monotonic, sleep
from zipfile import ZipFile

from app.models import Step

RUNS = "/internal/v1/runs"
RUN = RUNS + "/REQ-0246"


def wait_for(client, state):
    deadline = monotonic() + 5
    while monotonic() < deadline:
        response = client.get(RUN)
        assert response.status_code == 200
        worker = response.json()
        if worker["state"] == state:
            return worker
        sleep(0.01)
    raise AssertionError(worker)


def test_concurrent_submission_and_bundle(client_factory, upload):
    started, release = Event(), Event()
    calls = []

    def execute(meta, source, bundle, report):
        calls.append((meta.request_no, source.read_bytes()))
        started.set()
        assert release.wait(5)
        with ZipFile(bundle, "w") as archive:
            archive.writestr("candidate.json", "{}")

    with client_factory(execute=execute) as client:
        def submit(_):
            return client.post(RUNS, files=upload())

        try:
            with ThreadPoolExecutor(4) as pool:
                responses = list(pool.map(submit, range(4)))
            for response in responses:
                assert response.status_code == 202
                assert response.json() == {"request_no": "REQ-0246", "state": "RUNNING"}
            assert started.wait(2)
            assert client.get(RUN).json() == {
                "state": "RUNNING", "steps": [], "progress": 0, "error_code": None,
            }
            assert client.get(RUN + "/bundle").status_code == 409
            for files in (upload(b"changed"), upload(policy_id="2")):
                assert client.post(RUNS, files=files).status_code == 409
        finally:
            release.set()

        assert wait_for(client, "READY")["progress"] == 100
        response = client.get(RUN + "/bundle")
        assert response.headers["content-type"] == "application/zip"
        assert response.content.startswith(b"PK")
        assert submit(None).json()["state"] == "READY"
    with client_factory() as restarted:
        assert restarted.get(RUN).json()["state"] == "READY"
        assert restarted.get(RUN + "/bundle").content == response.content
    assert calls == [("REQ-0246", b"sample")]


def test_failure_survives_restart_without_resubmission(client_factory, upload):
    calls = []

    def fail(meta, source, bundle, report):
        calls.append(meta.request_no)
        raise RuntimeError("internal diagnostic")

    with client_factory(execute=fail) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        failed = wait_for(client, "FAILED")
        assert failed["error_code"] == "EXECUTION_FAILED"
        assert client.get(RUN + "/bundle").status_code == 409
    with client_factory(execute=fail) as restarted:
        assert restarted.get(RUN).json() == failed
        assert restarted.post(RUNS, files=upload()).json()["state"] == "FAILED"
    assert calls == ["REQ-0246"]


def test_recover_interrupted_run(client_factory, upload, tmp_path, monkeypatch):
    release = Event()

    def pause(meta, source, bundle, report):
        now = datetime.now(timezone.utc)
        report(5, Step(
            step_no=1, attempt=1, step_code="PROBE", outcome="OK", before_value=None,
            after_value="TXT", reason="探测完成", can_restore=False, started_at=now, ended_at=now,
        ))
        release.wait(5)

    root = tmp_path / "live"
    monkeypatch.setenv("AGENT_RUN_ROOT", str(root))
    with client_factory(execute=pause) as client:
        try:
            assert client.post(RUNS, files=upload()).status_code == 202
            deadline = monotonic() + 3
            while client.get(RUN).json()["progress"] != 5:
                assert monotonic() < deadline
                sleep(0.01)
            # 保留运行中断时的目录，避免正常关闭将终态写入恢复样本
            frozen = copytree(root, tmp_path / "interrupted")
        finally:
            release.set()
    monkeypatch.setenv("AGENT_RUN_ROOT", str(frozen))
    with client_factory() as restarted:
        assert restarted.get(RUN).json()["error_code"] == "RUN_INTERRUPTED"
        assert restarted.get(RUN).json()["progress"] == 5
        assert restarted.get(RUN).json()["steps"][0]["step_code"] == "PROBE"
        assert restarted.post(RUNS, files=upload()).json()["state"] == "FAILED"


def test_storage_failure_never_accepts_run(client_factory, upload, tmp_path, monkeypatch):
    root = tmp_path / "blocked"
    monkeypatch.setenv("AGENT_RUN_ROOT", str(root))
    calls = []
    with client_factory(execute=lambda *args: calls.append(args)) as client:
        root.touch()
        response = client.post(RUNS, files=upload())
        assert response.status_code == 503
        assert response.json()["retryable"] is True
        assert client.get(RUN).status_code == 404
    assert not calls


def test_terminal_write_failure_does_not_leave_running(client_factory, upload, tmp_path):
    def block_write(meta, source, bundle, report):
        with ZipFile(bundle, "w") as archive:
            archive.writestr("candidate.json", "{}")
        source.parent.rename(tmp_path / "unmounted")

    with client_factory(execute=block_write) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        assert wait_for(client, "FAILED")["error_code"] == "STORAGE_ERROR"


def test_restart_isolates_corrupt_record_without_overwriting_it(client_factory, tmp_path, upload):
    from mock_skills import MockSkills

    with client_factory(skills=MockSkills()) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        ready = wait_for(client, "READY")
        assert client.post(RUNS, files=upload(b"sample", request_no="broken")).status_code == 202
    path = next(p for p in tmp_path.glob("*/execution.json") if "broken" in p.read_text("utf-8"))
    path.write_bytes(b"{")
    with client_factory(skills=MockSkills()) as client:
        assert client.get(RUN).json() == ready
        assert client.get(RUNS + "/broken").status_code == 503
        assert client.post(RUNS, files=upload(request_no="broken")).status_code == 503
        assert path.read_bytes() == b"{"


def test_cancel_running_job_stops_worker_with_run_cancelled(client_factory, upload):
    entered = Event()
    release = Event()

    def slow_job(meta, source, bundle, report):
        now = datetime.now(timezone.utc)
        report(10, Step(
            step_no=1, attempt=1, step_code="PROBE", outcome="OK", before_value=None,
            after_value="PDF", reason="探测完成", can_restore=False, started_at=now, ended_at=now,
        ))
        entered.set()
        release.wait(5)
        report(20, Step(
            step_no=2, attempt=1, step_code="ROUTE", outcome="OK", before_value=None,
            after_value="OCR", reason="路由完成", can_restore=False, started_at=now, ended_at=now,
        ))

    with client_factory(execute=slow_job) as client:
        assert client.post(RUNS, files=upload()).status_code == 202
        assert entered.wait(3)
        cancelled = client.post(RUN + "/cancel")
        assert cancelled.status_code == 200
        assert cancelled.json()["state"] == "FAILED"
        assert cancelled.json()["error_code"] == "RUN_CANCELLED"
        release.set()
        final = wait_for(client, "FAILED")
        assert final["error_code"] == "RUN_CANCELLED"
        assert len(final["steps"]) == 1
        assert client.post(RUNS + "/missing/cancel").status_code == 404
