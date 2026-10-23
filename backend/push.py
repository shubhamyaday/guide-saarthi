"""Emergent-managed push notifications (SuprSend relay). Backend-only; device tokens are resolved by the relay."""
import asyncio
import logging
import os

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from server import current_user_any

logger = logging.getLogger(__name__)

PUSH_BASE_URL = "https://integrations.emergentagent.com"
PUSH_KEY = os.environ.get("EMERGENT_PUSH_KEY", "placeholder")
RING_CHANNEL = "incoming-calls"
RING_SOUND = "ring.wav"

_client = httpx.AsyncClient(base_url=PUSH_BASE_URL, headers={"X-Push-Key": PUSH_KEY}, timeout=10.0)
router = APIRouter(prefix="/api")


class RegisterPushBody(BaseModel):
    user_id: str
    platform: str  # "android" | "ios"
    device_token: str


@router.post("/register-push", status_code=201)
async def register_push(body: RegisterPushBody, u: dict = Depends(current_user_any)):
    if body.user_id != u["id"]:
        raise HTTPException(403, "You can only register your own device")
    resp = await _client.post("/api/v1/push/users/register", json=body.model_dump())
    if resp.status_code == 401:
        raise HTTPException(500, "EMERGENT_PUSH_KEY missing or invalid")
    if resp.status_code >= 500:
        raise HTTPException(502, "Push provider unavailable")
    resp.raise_for_status()
    return {"status": "registered"}


async def send_push(recipients: list, data: dict, idempotency_key: str | None = None, _attempt: int = 0) -> None:
    if not recipients:
        return
    if len(recipients) > 100:
        raise ValueError("max 100 recipients per /trigger call; chunk before sending")
    if "title" not in data or "message" not in data:
        raise ValueError("data must include title and message")
    payload: dict = {"recipients": recipients, "data": data}
    if idempotency_key:
        payload["$idempotency_key"] = idempotency_key
    resp = await _client.post("/api/v1/push/trigger", json=payload)
    if resp.status_code == 401:
        raise HTTPException(500, "EMERGENT_PUSH_KEY missing or invalid")
    code = resp.json().get("code", "") if resp.headers.get("content-type", "").startswith("application/json") else ""
    if code == "idempotency_key_in_progress" and idempotency_key and _attempt < 3:
        await asyncio.sleep(3)
        return await send_push(recipients, data, idempotency_key=idempotency_key, _attempt=_attempt + 1)
    if code in ("insufficient_credits", "integration_disabled", "daily_limit_reached"):
        logger.warning(f"Push paused: {code} ({resp.status_code}): {resp.json().get('message', '')}")
        return
    if resp.status_code >= 500:
        raise HTTPException(502, "Push provider unavailable")
    resp.raise_for_status()


async def push_incoming(session: dict) -> None:
    """Ring the expert's device for a new call/chat request. Never blocks the caller."""
    kind = "call" if session["kind"] == "voice" else "chat"
    try:
        await send_push([session["expert_id"]], {
            "title": f"Incoming {kind} · {session.get('customer_name') or 'Customer'}",
            "message": f"{session.get('service_title') or ''} — tap to answer".strip(" —"),
            "action_url": f"/session/{session['id']}",
            "channel_id": RING_CHANNEL,
            "sound": RING_SOUND,
        }, idempotency_key=f"ring:{session['id']}")
    except Exception as e:
        logger.warning(f"Push failed (non-blocking): {e}")
