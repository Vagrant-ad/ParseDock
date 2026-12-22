import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture
def client_factory(tmp_path, monkeypatch):
    monkeypatch.setenv("AGENT_TOKEN", "test-token")
    monkeypatch.setenv("AGENT_RUN_ROOT", str(tmp_path))

    def factory(**kwargs):
        return TestClient(create_app(**kwargs), headers={"Authorization": "Bearer test-token"})

    return factory


@pytest.fixture
def upload():
    examples = Path(__file__).resolve().parents[2] / "contracts/examples.json"
    meta = json.loads(examples.read_text(encoding="utf-8"))["internal"]

    def parts(content=b"sample", **changes):
        return {
            "file": ("sample.txt", content),
            "meta": (None, json.dumps(meta | changes), "application/json"),
        }

    return parts
