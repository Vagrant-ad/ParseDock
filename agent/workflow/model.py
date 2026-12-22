import asyncio
import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass

import httpx2
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from openai import omit
from pydantic import BaseModel, ConfigDict

from app.config import ModelSettings
from .policy import PolicyReader, permitted
from .skills import Batch
from .state import WorkflowState

ModelCall = Callable[[list[dict]], Awaitable[str]]
TIMEOUT = 10
PROMPT = (
    '为每个异常范围选择一个最合适的修复动作。只返回 JSON，格式为 '
    '{"decisions":[{"id":1,"action":"STOP"}]}。每个 id 必须恰好出现一次，'
    '仅可选择该范围 actions 中的值。LOW_OCR 表示 OCR 低置信度，GARBLED 表示乱码，'
    'MISSING_TEXT 表示文字缺失。优先选择能改善识别质量且保留原始结构的方案，'
    '没有合适的修复方案时选择 STOP。不要返回解释或其他字段。'
)


async def chat(settings: ModelSettings, payload: list[dict], *, transport=None) -> str:
    extra = {"max_tokens": 256}
    if settings.mode == "EXTERNAL":
        extra["enable_thinking"] = False

    async def verify_request(request):
        if request.url != httpx2.URL(f"{settings.base_url}/chat/completions"):
            raise ValueError("模型端点与部署配置不符")
        if not settings.api_key:
            request.headers.pop("authorization", None)

    # 不继承系统代理或跟随重定向，避免已核准的请求被转到其他端点
    async with httpx2.AsyncClient(
        trust_env=False, follow_redirects=False, transport=transport, timeout=TIMEOUT,
        event_hooks={"request": [verify_request]},
    ) as client:
        model = ChatOpenAI(
            model=settings.version, base_url=settings.base_url, api_key=settings.api_key or (lambda: ""),
            temperature=0, max_retries=0, timeout=TIMEOUT, http_async_client=client,
            use_responses_api=False, extra_body=extra, http_socket_options=(),
        )
        message = await model.ainvoke(
            [SystemMessage(content=PROMPT), HumanMessage(content=json.dumps(payload))],
            response_format={"type": "json_object"},
            extra_headers={} if settings.api_key else {"Authorization": omit},
        )
        if not isinstance(message.content, str) or message.response_metadata.get("finish_reason") != "stop":
            raise ValueError("模型未完整返回决策")
        return message.content


class Choice(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: int
    action: str


class Response(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    decisions: list[Choice]


@dataclass
class Decision:
    repairs: list[Batch]
    outcome: str
    call_kind: str | None
    reason: str
    choices: list[dict] | None = None


def unique_fields(pairs):
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ValueError("模型响应含重复字段")
    return data


def anonymous_options(conflicts: dict) -> list[dict]:
    # 临时编号只在本次调用内生效，真实页号、路径和原生定位键均留在本地
    return [
        {"id": number, "route": group.route, "rules": group.rules.copy(),
         "actions": [*group.choices, "STOP"]}
        for number, group in enumerate(conflicts.values(), 1)
    ]


def apply_choices(original, conflicts, choices):
    groups = dict(enumerate(conflicts.items(), 1))
    if len(choices) != len(groups) or {choice.id for choice in choices} != set(groups):
        raise ValueError("范围编号不完整或重复")
    selected = {}
    for choice in choices:
        index, group = groups[choice.id]
        selected[index] = None if choice.action == "STOP" else group.choices[choice.action]
    repairs = [selected.get(i, batch) for i, batch in enumerate(original)]
    return [b for b in repairs if b is not None]


def resolve(
    state: WorkflowState, settings: ModelSettings, current: PolicyReader | None, call: ModelCall | None,
) -> Decision:
    meta = state["meta"]
    original = state["repairs"]
    kind = {"LOCAL": "LLM_LOCAL", "EXTERNAL": "EXTERNAL"}.get(meta.model_mode)
    if not permitted(meta, settings, current):
        return Decision(original, "BLOCKED", kind, "模型未授权或策略无法核实，沿用规则")

    payload = anonymous_options(state["conflicts"])
    try:
        request = call(payload) if call else chat(settings, payload)
        raw = asyncio.run(asyncio.wait_for(request, timeout=TIMEOUT))
        choices = Response.model_validate(json.loads(raw, object_pairs_hook=unique_fields)).decisions
        repairs = apply_choices(original, state["conflicts"], choices)
        return Decision(
            repairs, "OK", kind, "已校验模型选择",
            [choice.model_dump() for choice in choices],
        )
    except Exception:
        return Decision(original, "FAILED", kind, "模型调用失败或输出非法，沿用规则")
