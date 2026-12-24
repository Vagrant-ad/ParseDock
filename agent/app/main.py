from contextlib import asynccontextmanager
from secrets import compare_digest

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException

from workflow.graph import build_executor
from workflow.model import ModelCall
from workflow.policy import PolicyReader
from workflow.replay import build_replay
from workflow.skills import ParsingSkills

from .api import error, invalid, router
from .config import Settings
from .runs import Executor, RunManager, UnreadableRun


def create_app(
    *, execute: Executor | None = None, probe=None, replay=None, skills: ParsingSkills | None = None,
    current_policy: PolicyReader | None = None, model_call: ModelCall | None = None,
):
    settings = Settings.load()

    @asynccontextmanager
    async def lifespan(app):
        executor = build_executor(skills, current_policy, model_call) if skills is not None else execute
        manager = RunManager(settings.root, executor)
        app.state.runs = manager
        # 预检、解析和回放共享同一个引擎实例，不能由不同请求线程同时调用
        app.state.probe = probe
        if skills is not None:
            app.state.probe = lambda stream: manager.pool.submit(skills.probe, stream).result()
        app.state.replay = replay if replay is not None else build_replay(manager, skills)
        try:
            yield
        finally:
            manager.pool.shutdown()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def authenticate(request: Request, call_next):
        # 在解析 multipart 之前拒绝未授权请求
        scheme, _, token = request.headers.get("authorization", "").partition(" ")
        if scheme.lower() != "bearer" or not token:
            return error(401, "UNAUTHORIZED", "缺少身份凭据")
        if not compare_digest(token.encode(), settings.token.encode()):
            return error(403, "FORBIDDEN", "服务凭据无效")
        return await call_next(request)

    @app.exception_handler(UnreadableRun)
    async def unreadable_run(request, exc):
        return error(503, "STORAGE_ERROR", "运行记录不可用")

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        return invalid()

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        if exc.status_code == 400:
            return invalid()
        return error(exc.status_code, "HTTP_ERROR", exc.detail)

    app.include_router(router)
    return app


def create_production_app():
    """正式内网解析服务入口：延迟导入文档解析技能并装配工作流"""
    from skills.document import DocumentParsingSkills

    return create_app(skills=DocumentParsingSkills())
