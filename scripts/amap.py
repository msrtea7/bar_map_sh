"""高德 Web 服务 API 极简封装：QPS 限流 + 重试 + 错误检查。"""

import hashlib
import os
import re
import time
from pathlib import Path

import requests

BASE = "https://restapi.amap.com"
ENV_FILE = Path(__file__).resolve().parent.parent / ".env"  # 项目根目录的 .env
INTERVAL = 0.35  # 高德 Web 服务默认 3 QPS
QPS_ERRORS = {"10019", "10020", "10021", "10029"}


def _read_env() -> dict:
    """读 .env（支持 key=value # 注释、引号）。"""
    out = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text().splitlines():
            line = re.sub(r"\s+#.*$", "", line).strip()
            if "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip().strip("'\"")
    return out


_ENV = _read_env()
_key = os.getenv("AMAP_KEY") or _ENV.get("AMAP_KEY", "")
if not _key:
    raise SystemExit("缺少 AMAP_KEY：请在 .env 写 AMAP_KEY=你的key（平台选 Web 服务）")
KEY = _key
# 可选：Key 设为「数字签名」校验时，填 AMAP_SECRET=<私钥>
SECRET = os.getenv("AMAP_SECRET") or _ENV.get("AMAP_SECRET", "")
_session = requests.Session()
_last = 0.0


def _sign(params: dict) -> str:
    """数字签名：参数按名升序拼 k=v&...，末尾接私钥，取 md5 小写。"""
    raw = "&".join(f"{k}={params[k]}" for k in sorted(params))
    return hashlib.md5((raw + SECRET).encode()).hexdigest()



def get(path: str, **params) -> dict:
    """GET restapi.amap.com + path，返回 status=1 的 JSON。"""
    global _last
    params = {k: v for k, v in params.items() if v not in ("", None)}
    for attempt in range(3):
        wait = INTERVAL - (time.time() - _last)
        if wait > 0:
            time.sleep(wait)
        _last = time.time()
        params.pop("sig", None)  # 重试时不能把上一轮的 sig 再签进去
        try:
            params["key"] = KEY
            if SECRET:
                params["sig"] = _sign(params)
            data = _session.get(f"{BASE}{path}", params=params, timeout=20).json()
        except requests.RequestException:
            params.pop("key", None), params.pop("sig", None)
            if attempt == 2:
                raise
            time.sleep(2**attempt)
            continue
        if data.get("status") == "1":
            return data
        if data.get("infocode") in QPS_ERRORS:  # 限流/配额，退避重试
            time.sleep(1.5 * (attempt + 1))
            continue
        hint = {
            "10001": "key 无效或类型不对（平台必须选 Web 服务，不是 JS API/Android）",
            "10005": "key 的 IP 白名单不含当前出口 IP：控制台清空白名单，或改用数字签名",
            "10007": "该 Key 已开数字签名，但缺 AMAP_SECRET：.env 加一行 AMAP_SECRET=<安全密钥>",
            "10009": "key 与绑定平台不匹配",
            "10003": "日配额已用尽",
        }.get(data.get("infocode"), "")
        raise RuntimeError(f"{path} 失败: {data.get('info')} ({data.get('infocode')}) {hint}".rstrip())
    raise RuntimeError(f"{path} 重试后仍失败")
