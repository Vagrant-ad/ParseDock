from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class RouteConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    route: Literal["AUTO", "TEXT", "OCR", "MIXED", "NATIVE"]


class Internal(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    schema_ver: Literal["1.0"]
    config: RouteConfig
    request_no: str = Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")
    model_mode: Literal["OFF", "LOCAL", "EXTERNAL"]
    model_ver: str | None
    policy_id: str = Field(pattern=r"^[1-9][0-9]*$")
    parser_ver: str
    template_ver: str
    max_attempts: Literal[2]


class Step(BaseModel):
    step_no: int = Field(ge=1)
    attempt: int = Field(ge=1, le=2)
    step_code: str
    outcome: Literal["OK", "FAILED", "BLOCKED"]
    before_value: object
    after_value: object
    reason: str
    can_restore: bool
    call_kind: Literal["OCR_LOCAL", "LLM_LOCAL", "EXTERNAL"] | None = None
    started_at: datetime
    ended_at: datetime


class Worker(BaseModel):
    state: Literal["RUNNING", "READY", "FAILED"] = "RUNNING"
    progress: int = Field(default=0, ge=0, le=100)
    steps: list[Step] = Field(default_factory=list)
    error_code: str | None = None


class Execution(BaseModel):
    meta: Internal
    digest: str
    worker: Worker
    bundle_digest: str | None = None
    source_name: str = "input"


class ProbeResult(BaseModel):
    format_code: str
    route_code: Literal["AUTO", "TEXT", "OCR", "MIXED", "NATIVE"]


class Diff(BaseModel):
    step_no: int = Field(ge=1)
    original: object
    replayed: object
    changed: bool
