import logging
from hashlib import file_digest
from typing import Annotated

from fastapi import APIRouter, Form, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import ValidationError

from workflow.replay import ReplayError
from workflow.skills import UnsupportedFormatError

from .models import Diff, Internal, ProbeResult, Worker
from .runs import Conflict


class _NamedStream:
    """为 FastAPI SpooledTemporaryFile 补齐上传文件名，便于探测保留扩展名"""

    def __init__(self, stream, filename: str | None):
        self._stream = stream
        self.name = filename or ""

    def __getattr__(self, item):
        return getattr(self._stream, item)

router = APIRouter(prefix="/internal/v1")
logger = logging.getLogger(__name__)


def error(status, code, message, request_no=None):
    return JSONResponse({
        "request_no": request_no, "code": code, "message": message, "retryable": status == 503,
    }, status_code=status)


def invalid():
    return error(400, "INVALID_REQUEST", "请求参数错误")


def unavailable():
    return error(503, "SERVICE_UNAVAILABLE", "解析能力尚未就绪")


async def valid_parts(request: Request, *names: str):
    form = await request.form()
    return sorted(form.keys()) == sorted(names) and len(form.multi_items()) == len(names)


async def invoke(handler, *args):
    if handler is None:
        return unavailable()
    try:
        return await run_in_threadpool(handler, *args)
    except ReplayError as exc:
        return error(exc.status, exc.code, str(exc))
    except UnsupportedFormatError:
        return error(415, "UNSUPPORTED_FORMAT", "不支持的或损坏的文件格式")
    except Exception as exc:
        logger.error("内部能力调用失败 type=%s", type(exc).__name__)
        return error(503, "SERVICE_UNAVAILABLE", "内部服务调用失败")


@router.post("/probe", response_model=ProbeResult)
async def probe(request: Request, file: UploadFile):
    if not await valid_parts(request, "file"):
        return invalid()
    return await invoke(request.app.state.probe, _NamedStream(file.file, file.filename))


@router.post("/runs", status_code=202)
async def start(request: Request, file: UploadFile, meta: Annotated[str | UploadFile, Form()]):
    if not await valid_parts(request, "file", "meta"):
        return invalid()
    # 带文件名的 JSON 部件也沿用普通表单字段的大小限制
    if not isinstance(meta, str):
        if meta.size is not None and meta.size > 1024 * 1024:
            return error(413, "META_TOO_LARGE", "运行参数过大")
        meta = await meta.read()
    try:
        params = Internal.model_validate_json(meta)
    except ValidationError:
        return invalid()
    try:
        state = await run_in_threadpool(request.app.state.runs.submit, params, file.file, file.filename)
    except Conflict:
        return error(409, "REQUEST_CONFLICT", "请求号已用于其他输入", params.request_no)
    except OSError:
        return error(503, "STORAGE_ERROR", "无法保存运行信息", params.request_no)
    if state is None:
        return unavailable()
    return {"request_no": params.request_no, "state": state}


@router.get("/runs/{r}", response_model=Worker)
def worker(request: Request, r: str):
    return request.app.state.runs.get(r) or error(404, "RUN_NOT_FOUND", "运行不存在", r)


@router.post("/runs/{r}/cancel", response_model=Worker)
def cancel(request: Request, r: str):
    return request.app.state.runs.cancel(r) or error(404, "RUN_NOT_FOUND", "运行不存在", r)


@router.get("/runs/{r}/bundle")
def bundle(request: Request, r: str):
    runs = request.app.state.runs
    current = runs.history(number=r)
    if current is None:
        return error(404, "RUN_NOT_FOUND", "运行不存在", r)
    if current.worker.state != "READY":
        return error(409, "BUNDLE_NOT_READY", "候选包未就绪", r)
    path = runs.directory(r) / "bundle.zip"
    try:
        stream = path.open("rb")
    except OSError:
        return error(503, "BUNDLE_MISSING", "候选包不可用", r)
    try:
        digest = file_digest(stream, "sha256").hexdigest()
        stream.seek(0)
    except OSError:
        stream.close()
        return error(503, "STORAGE_ERROR", "候选包读取失败", r)
    if digest != current.bundle_digest:
        stream.close()
        return error(503, "BUNDLE_INVALID", "候选包摘要不匹配", r)

    # 复用校验过的文件句柄，避免下载时重新打开已被替换的路径
    def chunks():
        with stream:
            while chunk := stream.read(1024 * 1024):
                yield chunk

    return StreamingResponse(chunks(), media_type="application/zip")


@router.post("/replay", response_model=Diff)
async def replay(
    request: Request,
    snapshot: UploadFile,
    step_no: Annotated[int, Form(gt=0)],
    rule_ver: Annotated[str, Form()],
):
    if not await valid_parts(request, "snapshot", "step_no", "rule_ver"):
        return invalid()
    return await invoke(request.app.state.replay, snapshot.file, step_no, rule_ver)
