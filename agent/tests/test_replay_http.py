from io import BytesIO
from secrets import token_hex
from socket import socket
from threading import Thread
from time import monotonic, sleep
from zipfile import ZipFile

import httpx
import uvicorn

from app.main import create_app
from test_replay import REPLAY, replay, run
from test_retry import PartialRepair
from test_runs import RUN
from test_workflow import check_contract


def test_hundred_page_replay_over_http(monkeypatch, tmp_path, upload):
    token = token_hex(24)
    monkeypatch.setenv("AGENT_TOKEN", token)
    monkeypatch.setenv("AGENT_RUN_ROOT", str(tmp_path))
    monkeypatch.setenv("MODEL_MODE", "OFF")
    app = create_app(skills=PartialRepair())
    server = uvicorn.Server(uvicorn.Config(app, log_config=None, access_log=False, ws="none"))
    with socket() as listener:
        listener.bind(("127.0.0.1", 0))
        url = f"http://127.0.0.1:{listener.getsockname()[1]}"
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = monotonic() + 10
            while not server.started:
                assert thread.is_alive() and monotonic() < deadline
                sleep(0.02)
            with httpx.Client(base_url=url, trust_env=False, timeout=15) as client:
                assert client.post(REPLAY).status_code == 401
                client.headers["Authorization"] = f"Bearer {token}"
                worker, bundle = run(client, upload)
                check_contract("Worker", worker)
                with ZipFile(BytesIO(bundle)) as archive:
                    report = next(s for s in worker["steps"] if s["step_code"] == "SELECT")
                    snapshot = archive.read(f"snapshots/{report['step_no']:06}.json")
                    snapshots = [f for f in archive.infolist() if f.filename.startswith("snapshots/") and not f.is_dir()]
                    assert len([f for f in snapshots if f.filename.count("/") == 1]) == len(worker["steps"])
                    print("steps", len(worker["steps"]), "zip_bytes", len(bundle),
                          "snapshot_compressed_bytes", sum(f.compress_size for f in snapshots))
                start = monotonic()
                diff = replay(client, snapshot, report["step_no"]).json()
                print("select_replay_ms", round(1000 * (monotonic() - start), 1))
                check_contract("Diff", diff)
                assert not diff["changed"] and diff["replayed"]["selected"] == 2
                assert replay(client, bundle, report["step_no"], "unknown").status_code == 409
                assert client.get(RUN).json() == worker
                assert client.get(RUN + "/bundle").content == bundle
        finally:
            server.should_exit = True
            thread.join(timeout=10)
            assert not thread.is_alive()
