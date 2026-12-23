from collections.abc import Callable
from dataclasses import dataclass
from ipaddress import ip_address, ip_network
from typing import Literal
from urllib.parse import urlsplit

from app.config import ModelSettings
from app.models import Internal


@dataclass(frozen=True)
class Policy:
    model_mode: Literal["OFF", "LOCAL", "EXTERNAL"]
    model_ver: str | None


PolicyReader = Callable[[str], Policy]
PRIVATE_NETWORKS = tuple(ip_network(cidr) for cidr in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7",
))


def permitted(meta: Internal, settings: ModelSettings, current: PolicyReader | None) -> bool:
    if current is None or not meta.model_ver or meta.model_ver != settings.version:
        return False
    if meta.model_mode == "OFF" or meta.model_mode != settings.mode:
        return False
    try:
        url = urlsplit(settings.base_url)
        if not url.hostname or url.username is not None or url.query or url.fragment or "\\" in settings.base_url:
            return False
        if settings.mode == "EXTERNAL":
            if not settings.allow_external or not settings.api_key.strip() or url.scheme != "https":
                return False
            if url.hostname != "dashscope.aliyuncs.com" and not url.hostname.endswith(
                ".cn-beijing.maas.aliyuncs.com"
            ):
                return False
        else:
            # 本地端点只接受回环或内网 IP，避免通过域名解析访问公网
            address = ip_address(url.hostname)
            if url.scheme not in ("http", "https"):
                return False
            if not address.is_loopback and not any(address in net for net in PRIVATE_NETWORKS):
                return False
        policy = current(meta.policy_id)
        return policy.model_mode == meta.model_mode and policy.model_ver == meta.model_ver
    except Exception:
        return False
