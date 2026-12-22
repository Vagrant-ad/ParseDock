import os
from dataclasses import dataclass, field
from pathlib import Path


@dataclass(frozen=True)
class ModelSettings:
    mode: str
    version: str
    base_url: str
    api_key: str = field(repr=False)
    allow_external: bool = False

    @classmethod
    def load(cls):
        return cls(
            os.getenv("MODEL_MODE", "OFF"), os.getenv("MODEL_VER", ""),
            os.getenv("MODEL_BASE_URL", "").rstrip("/"), os.getenv("MODEL_API_KEY", ""),
            os.getenv("ALLOW_EXTERNAL", "false").lower() == "true",
        )


@dataclass(frozen=True)
class Settings:
    token: str = field(repr=False)
    root: Path

    @classmethod
    def load(cls):
        token = os.getenv("AGENT_TOKEN", "").strip()
        if not token:
            raise RuntimeError("请配置 AGENT_TOKEN")
        return cls(token, Path(os.getenv("AGENT_RUN_ROOT", "runtime/runs")))
