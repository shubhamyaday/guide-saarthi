import asyncio
"""Live sessions (voice via Agora RTC, paid chat), server-side billing, chat messages, Zero Commission plans, commerce admin."""
import math
import os
import time
from datetime import timedelta
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from server import db, current_user, require_role, now_iso, new_id, logger
from finance import (utcnow, parse_dt, code, compute_wallet, sweep_expiry, get_settings, get_commerce, commission_for,
                     debit_wallet, WalletLock, audit, rzp, checkout_token, payment_view, DEFAULT_COMMERCE)

router = APIRouter(prefix="/api")
admin_dep = require_role("admin")
AGORA_APP_ID = os.environ.get("AGORA_APP_ID", "")
AGORA_APP_CERT = os.environ.get("AGORA_APP_CERTIFICATE", "")
KIND_SERVICE = {"voice": "voice_per_min", "chat": "chat_per_min"}
OPEN = ["ringing", "active"]


RATE_FIELD = {"voice": "call_rate_paise", "chat": "chat_rate_paise"}


async def live_rate(expert_id: str, kind: str, service_id: Optional[str] = None):
    """Per-minute rate from the expert's Live rates, or a fixed-price consultation package (service)."""
    prof = await db.expert_profiles.find_one({"user_id": expert_id, "status": "approved"}, {"_id": 0})
    user = await db.users.find_one({"id": expert_id, "account_status": "active"})
    if not prof or not user:
        raise HTTPException(404, "Expert is not available")
    if service_id:
        cats = [c["id"] for c in await db.categories.find({"active": True}, {"id": 1}).to_list(500)]
        svc = await db.services.find_one({"id": service_id, "expert_id": expert_id, "service_type": KIND_SERVICE[kind], "status": "published",
                                          "hidden": {"$ne": True}, "category_id": {"$in": cats}}, {"_id": 0})
        if not svc:
            raise HTTPException(404, "This consultation package is not available")
        return prof, svc, int(round(svc["price"] * 100))
    if not prof.get("call_enabled" if kind == "voice" else "chat_enabled"):
        raise HTTPException(400, f"This expert does not offer {kind} sessions")
    rate = prof.get(RATE_FIELD[kind])
    if not rate:
        raise HTTPException(400, f"This expert hasn't set a per-minute {kind} rate")
    return prof, {"id": None, "title": "Voice call (per minute)" if kind == "voice" else "Chat (per minute)"}, int(rate)


def package_of(svc: dict, price: int):
    if not svc.get("id"):
        return None
    return {"service_id": svc["id"], "price": price, "duration_minutes": svc.get("duration_minutes")}


async def affordable(user_id: str, exclude: Optional[str] = None) -> int:
    """Max amount (paise) the customer can spend now, honouring the cashback cap and other reservations."""
    w = await compute_wallet(user_id)
    reserved = sum(s.get("reserved", 0) for s in await db.live_sessions.find({"customer_id": user_id, "status": "active", "id": {"$ne": exclude}}).to_list(10))
    take = min(w["promo"], reserved)
    paid, promo = w["paid"] - (reserved - take), w["promo"] - take
    p = int((await get_settings())["promo_max_usage_percent"]) / 100
    cap = paid + promo if p >= 1 else int(paid / (1 - p)) if p < 1 else paid
    return max(0, min(paid + promo, cap))


def bill(seconds: int, rate: int, c: dict) -> tuple:
    inc = int(c["billing_increment_seconds"])
    units = seconds / inc
    units = math.ceil(units) if c["rounding"] == "up" else math.floor(units) if c["rounding"] == "down" else round(units)
    billed = int(units * inc)
    return billed, billed * rate // 60


class QuoteOut(BaseModel):
    pass


@router.get("/sessions/quote")
async def session_quote(expert_id: str, kind: Literal["voice", "chat"], service_id: str = "", u: dict = Depends(require_role("customer"))):
    prof, svc, rate = await live_rate(expert_id, kind, service_id or None)
    c = await get_commerce()
    await sweep_expiry(u["id"])
    avail = await affordable(u["id"])
    pkg = package_of(svc, rate)
    if pkg:
        return {"package": pkg, "rate": 0, "price": rate, "service_title": svc["title"], "available": avail, "min_required": rate,
                "can_start": avail >= rate, "max_minutes": pkg["duration_minutes"], "expert_available": bool(prof.get("available_now")),
                "rules": {k: c[k] for k in ["billing_increment_seconds", "rounding", "min_start_minutes", "ring_timeout_seconds"]}}
    need = rate * int(c["min_start_minutes"])
    return {"rate": rate, "service_title": svc["title"], "available": avail, "min_required": need, "can_start": avail >= need and rate > 0,
            "max_minutes": avail // rate if rate else 0, "expert_available": bool(prof.get("available_now")),
            "rules": {k: c[k] for k in ["billing_increment_seconds", "rounding", "min_start_minutes", "ring_timeout_seconds"]}}


class StartIn(BaseModel):
    expert_id: str
    kind: Literal["voice", "chat"]
    service_id: Optional[str] = None
    client_request_id: str = Field(min_length=8, max_length=80)


def sview(s: dict, role: str) -> dict:
    out = {k: s.get(k) for k in ["id", "ref", "kind", "status", "rate", "service_title", "requested_at", "accepted_at", "connected_at",
                                  "billing_start", "ended_at", "end_reason", "billed_seconds", "charge", "max_seconds", "channel",
                                  "expert_id", "expert_name", "customer_name", "conversation_id", "debit", "package"]}
    if role != "customer":
        out["earning"] = s.get("earning")
    if role == "admin":
        out.update({"customer_id": s["customer_id"], "commission": s.get("commission"), "reserved": s.get("reserved")})
    return out


@router.post("/sessions")
async def start_session(body: StartIn, u: dict = Depends(require_role("customer"))):
    old = await db.live_sessions.find_one({"customer_id": u["id"], "client_request_id": body.client_request_id}, {"_id": 0})
    if old:
        return sview(old, "customer")
    prof, svc, rate = await live_rate(body.expert_id, body.kind, body.service_id)
    pkg = package_of(svc, rate)
    if not prof.get("available_now"):
        raise HTTPException(409, "Expert is not available right now")
    conv = await get_conversation(u["id"], body.expert_id)
    if conv.get("blocked_by"):
        raise HTTPException(403, "This conversation is blocked")
    c = await get_commerce()
    async with WalletLock(u["id"]):
        if await db.live_sessions.find_one({"customer_id": u["id"], "status": {"$in": OPEN}}):
            raise HTTPException(409, "You already have an ongoing session")
        if await db.live_sessions.find_one({"expert_id": body.expert_id, "status": "active"}):
            raise HTTPException(409, "Expert is busy in another session")
        if pkg and await affordable(u["id"]) < rate:
            raise HTTPException(402, "Recharge needed: your wallet balance is below the package price")
        if not pkg and await affordable(u["id"]) < rate * int(c["min_start_minutes"]):
            raise HTTPException(402, f"Recharge needed: at least {c['min_start_minutes']} minutes of balance required to start")
        sid = new_id()
        s = {"id": sid, "ref": code("SS", 8), "kind": body.kind, "customer_id": u["id"], "customer_name": u.get("full_name"),
             "expert_id": body.expert_id, "expert_name": prof.get("full_name"), "service_id": svc["id"], "service_title": svc["title"],
             "rate": 0 if pkg else rate, "package": pkg, "status": "ringing", "client_request_id": body.client_request_id, "channel": f"saarthi_{sid.replace('-', '')[:20]}",
             "conversation_id": conv["id"], "requested_at": now_iso(), "seen": {}, "terms": {k: c[k] for k in DEFAULT_COMMERCE}}
        await db.live_sessions.insert_one(s)
    s.pop("_id", None)
    from push import push_incoming
    asyncio.create_task(push_incoming(dict(s)))  # ring expert's device in background/closed state
    return sview(s, "customer")


async def settle(s: dict, reason: str, end_at=None) -> dict:
    """Idempotent end + bill. Billing uses server timestamps only."""
    end_at = end_at or utcnow()
    if s["status"] == "ringing":
        new = "rejected" if reason == "rejected" else "cancelled" if reason == "cancelled" else "missed"
        await db.live_sessions.update_one({"id": s["id"], "status": "ringing"}, {"$set": {"status": new, "end_reason": reason, "ended_at": end_at.isoformat(), "charge": 0}})
        return await db.live_sessions.find_one({"id": s["id"]}, {"_id": 0})
    claimed = await db.live_sessions.find_one_and_update({"id": s["id"], "status": "active"}, {"$set": {"status": "settling", "end_reason": reason, "ended_at": end_at.isoformat()}})
    if not claimed:
        return await db.live_sessions.find_one({"id": s["id"]}, {"_id": 0})
    start = parse_dt(s.get("billing_start"))
    secs = 0 if not start else max(0, min(int((end_at - start).total_seconds()), s.get("max_seconds") or 0))
    if s.get("package"):
        billed, charge = secs, (s["package"]["price"] if start else 0)  # fixed price once the session actually starts
    else:
        billed, charge = bill(secs, s["rate"], s["terms"])
    charge = min(charge, s.get("reserved", charge))
    debit = {"promo": 0, "paid": 0}
    if charge > 0:
        try:
            d = await debit_wallet(s["customer_id"], charge, f"sess:{s['id']}", f"{s['kind'].title()} session {s['ref']} ({billed // 60} min)",
                                   "session", s["id"], s["ref"], exclude_session=s["id"])
            debit = {"promo": d["promo"], "paid": d["paid"], "ledger_ids": [e["id"] for e in d["entries"]]}
        except HTTPException as e:
            logger.error(f"session debit failed {s['id']}: {e.detail}")
            await db.live_sessions.update_one({"id": s["id"]}, {"$set": {"status": "billing_failed", "billing_error": e.detail}})
            return await db.live_sessions.find_one({"id": s["id"]}, {"_id": 0})
    cm = s["commission"]
    camt = charge * cm["rate"] // 100
    earning = {"id": new_id(), "expert_id": s["expert_id"], "session_id": s["id"], "booking_ref": s["ref"], "source": s["kind"],
               "service_title": s["service_title"], "gross": charge, "funded": debit, "commission": {**cm, "amount": camt},
               "deductions": [], "net": charge - camt, "status": "preliminary", "payout_status": "not_paid", "created_at": now_iso(), "updated_at": now_iso()}
    if charge > 0:
        try:
            await db.earnings.insert_one(earning)
        except DuplicateKeyError:
            pass
        earning.pop("_id", None)
    await db.live_sessions.update_one({"id": s["id"]}, {"$set": {"status": "ended", "elapsed_seconds": secs, "billed_seconds": billed, "charge": charge,
                                      "debit": debit, "reserved": 0, "earning": earning if charge else None}})
    return await db.live_sessions.find_one({"id": s["id"]}, {"_id": 0})


async def reconcile(s: dict) -> dict:
    """Server-side timeouts: ring timeout, balance exhaustion, participant disconnect."""
    now = utcnow()
    t = s.get("terms") or DEFAULT_COMMERCE
    if s["status"] == "ringing" and (now - parse_dt(s["requested_at"])).total_seconds() > t["ring_timeout_seconds"]:
        return await settle(s, "ring_timeout")
    if s["status"] == "active":
        start = parse_dt(s.get("billing_start"))
        if start and (now - start).total_seconds() >= s["max_seconds"]:
            return await settle(s, "balance_exhausted", start + timedelta(seconds=s["max_seconds"]))
        seen = [parse_dt(v) for v in (s.get("seen") or {}).values()]
        if len(seen) == 2 and (now - min(seen)).total_seconds() > t["disconnect_grace_seconds"]:
            return await settle(s, "disconnected", min(seen))
    return s


async def get_session(sid: str, u: dict) -> dict:
    s = await db.live_sessions.find_one({"id": sid}, {"_id": 0})
    if not s or not (u["role"] == "admin" or u["id"] in (s["customer_id"], s["expert_id"])):
        raise HTTPException(404, "Session not found")
    return await reconcile(s)


def role_of(s: dict, u: dict) -> str:
    return "customer" if u["id"] == s["customer_id"] else "expert" if u["id"] == s["expert_id"] else "admin"


@router.get("/sessions")
async def list_sessions(scope: str = "", u: dict = Depends(current_user)):
    q = {} if u["role"] == "admin" else {"customer_id": u["id"]} if u["role"] == "customer" else {"expert_id": u["id"]}
    if scope == "open":
        q["status"] = {"$in": OPEN}
    items = await db.live_sessions.find(q, {"_id": 0}).sort("requested_at", -1).to_list(300)
    items = [await reconcile(s) if s["status"] in OPEN else s for s in items]
    if scope == "open":
        items = [s for s in items if s["status"] in OPEN]
    return [sview(s, u["role"]) for s in items]


@router.post("/sessions/{sid}/ping")
async def ping(sid: str, u: dict = Depends(current_user)):
    s = await get_session(sid, u)
    role = role_of(s, u)
    if role != "admin" and s["status"] in OPEN:
        upd = {f"seen.{role}": now_iso()}
        await db.live_sessions.update_one({"id": sid}, {"$set": upd})
        s = await db.live_sessions.find_one({"id": sid}, {"_id": 0})
        if s["status"] == "active" and s["kind"] == "voice" and not s.get("billing_start") and len(s.get("seen") or {}) == 2 \
                and all(parse_dt(v) >= parse_dt(s["accepted_at"]) for v in s["seen"].values()):
            await db.live_sessions.update_one({"id": sid, "billing_start": None}, {"$set": {"billing_start": now_iso(), "connected_at": now_iso()}})
            s = await db.live_sessions.find_one({"id": sid}, {"_id": 0})
    v = sview(s, role)
    if s["status"] == "active" and s.get("billing_start"):
        el = int((utcnow() - parse_dt(s["billing_start"])).total_seconds())
        v.update({"elapsed": el, "remaining": max(0, s["max_seconds"] - el), "warn": s["max_seconds"] - el <= s["terms"]["low_balance_warn_seconds"]})
    return v


class SessionAction(BaseModel):
    action: Literal["accept", "reject", "cancel", "end"]


@router.post("/sessions/{sid}/action")
async def session_action(sid: str, body: SessionAction, u: dict = Depends(current_user)):
    s = await get_session(sid, u)
    role = role_of(s, u)
    a = body.action
    if a in ("accept", "reject") and role == "expert" and s["status"] == "ringing":
        if a == "reject":
            s = await settle(s, "rejected")
        else:
            c_avail = await affordable(s["customer_id"], exclude=sid)
            pkg = s.get("package")
            if pkg:
                max_seconds = (pkg["duration_minutes"] or 24 * 60) * 60 if c_avail >= pkg["price"] else 0
            else:
                max_seconds = (c_avail * 60 // s["rate"]) // s["terms"]["billing_increment_seconds"] * s["terms"]["billing_increment_seconds"]
            if max_seconds < 60:
                s = await settle(s, "insufficient_balance")
            else:
                cm = await commission_for(s["expert_id"], s["kind"], utcnow())
                now = now_iso()
                res = await db.live_sessions.find_one_and_update({"id": sid, "status": "ringing"}, {"$set": {
                    "status": "active", "accepted_at": now, "max_seconds": max_seconds, "reserved": pkg["price"] if pkg else max_seconds * s["rate"] // 60,
                    "commission": cm, "billing_start": now if s["kind"] == "chat" else None, "seen": {}}}, return_document=True)
                if not res:
                    raise HTTPException(409, "Session is no longer ringing")
                s = res
    elif a == "cancel" and role == "customer" and s["status"] == "ringing":
        s = await settle(s, "cancelled")
    elif a == "end" and role in ("customer", "expert") and s["status"] in OPEN:
        s = await settle(s, f"ended_by_{role}")
    elif s["status"] in ("ended", "cancelled", "rejected", "missed"):
        pass  # duplicate end events are no-ops
    else:
        raise HTTPException(409, "Action not allowed in the current state")
    s.pop("_id", None)
    return sview(s, role)


@router.get("/sessions/{sid}/rtc-token")
async def rtc_token(sid: str, u: dict = Depends(current_user)):
    s = await get_session(sid, u)
    if role_of(s, u) == "admin" or s["kind"] != "voice" or s["status"] != "active":
        raise HTTPException(403, "Not allowed to join this call")
    if not AGORA_APP_ID or not AGORA_APP_CERT:
        raise HTTPException(503, "Voice calling is not configured (Agora credentials missing)")
    from agora_token_builder import RtcTokenBuilder
    uid = 1 if role_of(s, u) == "customer" else 2
    token = RtcTokenBuilder.buildTokenWithUid(AGORA_APP_ID, AGORA_APP_CERT, s["channel"], uid, 1, int(time.time()) + 3600)
    return {"app_id": AGORA_APP_ID, "channel": s["channel"], "uid": uid, "token": token}


# --------------------------------------------------------------------------- chat
async def get_conversation(customer_id: str, expert_id: str) -> dict:
    await db.conversations.update_one({"customer_id": customer_id, "expert_id": expert_id},
                                      {"$setOnInsert": {"id": new_id(), "blocked_by": [], "created_at": now_iso()}}, upsert=True)
    return await db.conversations.find_one({"customer_id": customer_id, "expert_id": expert_id}, {"_id": 0})


async def conv_for(cid: str, u: dict) -> dict:
    c = await db.conversations.find_one({"id": cid}, {"_id": 0})
    if not c or u["id"] not in (c["customer_id"], c["expert_id"]):
        raise HTTPException(404, "Conversation not found")
    return c


@router.get("/conversations/{cid}/messages")
async def get_messages(cid: str, after: str = "", u: dict = Depends(current_user)):
    c = await conv_for(cid, u)
    q = {"conversation_id": cid, **({"created_at": {"$gt": after}} if after else {})}
    msgs = await db.messages.find(q, {"_id": 0}).sort("created_at", 1).to_list(500)
    await db.messages.update_many({"conversation_id": cid, "sender_id": {"$ne": u["id"]}, "read_at": None}, {"$set": {"read_at": now_iso()}})
    return {"messages": msgs, "blocked": bool(c.get("blocked_by"))}


class MsgIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    client_msg_id: str = Field(min_length=6, max_length=80)


@router.post("/conversations/{cid}/messages")
async def send_message(cid: str, body: MsgIn, u: dict = Depends(current_user)):
    c = await conv_for(cid, u)
    if c.get("blocked_by"):
        raise HTTPException(403, "This conversation is blocked")
    s = await db.live_sessions.find_one({"conversation_id": cid, "kind": "chat", "status": "active"}, {"_id": 0})
    if not s or (s := await reconcile(s))["status"] != "active":
        raise HTTPException(409, "Messages can be sent only during an active chat session")
    m = {"id": new_id(), "conversation_id": cid, "session_id": s["id"], "sender_id": u["id"], "text": body.text.strip(),
         "client_msg_id": body.client_msg_id, "created_at": now_iso(), "delivered_at": now_iso(), "read_at": None}
    try:
        await db.messages.insert_one(m)
    except DuplicateKeyError:
        m = await db.messages.find_one({"sender_id": u["id"], "client_msg_id": body.client_msg_id}, {"_id": 0})
    m.pop("_id", None)
    return m


class ReportIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)
    block: bool = True


@router.post("/conversations/{cid}/report")
async def report(cid: str, body: ReportIn, u: dict = Depends(current_user)):
    c = await conv_for(cid, u)
    await db.reports.insert_one({"id": new_id(), "conversation_id": cid, "reporter_id": u["id"], "reason": body.reason, "created_at": now_iso()})
    if body.block:
        await db.conversations.update_one({"id": cid}, {"$addToSet": {"blocked_by": u["id"]}})
        for s in await db.live_sessions.find({"conversation_id": cid, "status": {"$in": OPEN}}, {"_id": 0}).to_list(5):
            await settle(s, "blocked")
    return {"ok": True}


# --------------------------------------------------------------------------- Zero Commission plans
class PlanIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    description: str = Field(default="", max_length=400)
    hours: Literal[24, 72, 120, 168]
    price: int = Field(gt=0, le=10000000)
    tax_percent: float = Field(default=18, ge=0, le=100)
    eligible_types: List[Literal["voice", "chat", "booking"]] = ["voice", "chat", "booking"]
    eligibility: str = Field(default="All approved experts", max_length=200)
    active: bool = True


def plan_quote(p: dict) -> dict:
    tax = int(round(p["price"] * p["tax_percent"] / 100))
    return {"base_amount": p["price"], "platform_fee": 0, "platform_fee_rule": {"type": "none", "value": 0}, "tax": tax, "tax_percent": p["tax_percent"],
            "tax_on": "total", "tax_label": "GST", "total_payable": p["price"] + tax, "credit_amount": 0, "cashback_amount": 0}


@router.get("/plans")
async def plans_list(u: dict = Depends(current_user)):
    q = {} if u["role"] == "admin" else {"active": True}
    return [p | {"quote": plan_quote(p)} for p in await db.plans.find(q, {"_id": 0}).sort("hours", 1).to_list(50)]


@router.post("/admin/plans")
async def plan_create(body: PlanIn, admin: dict = Depends(admin_dep)):
    p = {**body.model_dump(), "id": new_id(), "created_at": now_iso()}
    await db.plans.insert_one(p)
    p.pop("_id", None)
    await audit(admin, "plan_create", p["id"], body.model_dump())
    return p


@router.put("/admin/plans/{pid}")
async def plan_update(pid: str, body: PlanIn, admin: dict = Depends(admin_dep)):
    before = await db.plans.find_one({"id": pid}, {"_id": 0})
    if not before:
        raise HTTPException(404, "Plan not found")
    await db.plans.update_one({"id": pid}, {"$set": body.model_dump()})
    await audit(admin, "plan_update", pid, {"before": before, "after": body.model_dump()})
    return await db.plans.find_one({"id": pid}, {"_id": 0})


class PlanOrderIn(BaseModel):
    plan_id: str
    client_request_id: str = Field(min_length=8, max_length=80)


@router.post("/expert/plans/order")
async def plan_order(body: PlanOrderIn, u: dict = Depends(require_role("expert"))):
    old = await db.payments.find_one({"user_id": u["id"], "client_request_id": body.client_request_id}, {"_id": 0})
    if old:
        return {**payment_view(old), "checkout_url": f"/api/payments/checkout/{old['id']}?t={checkout_token(old['id'])}"}
    prof = await db.expert_profiles.find_one({"user_id": u["id"]})
    if not prof or prof.get("status") != "approved":
        raise HTTPException(403, "Only approved experts can buy plans")
    if not rzp:
        raise HTTPException(503, "Payments are not configured yet")
    p = await db.plans.find_one({"id": body.plan_id, "active": True}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Plan not available")
    if await db.plan_subscriptions.find_one({"expert_id": u["id"], "expires_at": {"$gt": utcnow().isoformat()}}):
        raise HTTPException(409, "You already have an active or scheduled plan. Buy a new one after it expires.")
    q = plan_quote(p)
    pid, ref = new_id(), code("PAY", 8)
    try:
        ro = await run_in_threadpool(rzp.order.create, {"amount": q["total_payable"], "currency": "INR", "receipt": ref, "notes": {"payment_id": pid, "plan_id": p["id"]}})
    except Exception as e:
        logger.error(f"plan order failed {e}")
        raise HTTPException(502, "Could not start the payment. Please try again.")
    doc = {"id": pid, "ref": ref, "purpose": "plan", "user_id": u["id"], "user_email": u.get("email") or u.get("phone"), "client_request_id": body.client_request_id,
           "pack_id": p["id"], "pack_name": f"Zero Commission: {p['name']}", "plan_snapshot": p, "quote": q, "razorpay_order_id": ro["id"],
           "status": "created", "settle_state": None, "attempts": [], "created_at": now_iso(), "updated_at": now_iso()}
    await db.payments.insert_one(doc)
    return {**payment_view(doc), "checkout_url": f"/api/payments/checkout/{pid}?t={checkout_token(pid)}"}


@router.get("/expert/monetization")
async def monetization(u: dict = Depends(require_role("expert"))):
    now = utcnow().isoformat()
    subs = await db.plan_subscriptions.find({"expert_id": u["id"]}, {"_id": 0}).sort("activated_at", -1).to_list(100)
    for s in subs:
        s["status"] = "scheduled" if s["activated_at"] > now else "active" if s["expires_at"] > now else "expired"
    pays = await db.payments.find({"user_id": u["id"], "purpose": "plan"}, {"_id": 0}).sort("created_at", -1).to_list(100)
    c = await get_commerce()
    earn = await db.earnings.find({"expert_id": u["id"]}, {"_id": 0}).sort("created_at", -1).to_list(100)
    return {"current": next((s for s in subs if s["status"] == "active"), None), "subscriptions": subs, "payments": [payment_view(p) for p in pays],
            "standard_commission_percent": c["standard_commission_percent"], "commission_types": c["commission_types"], "earnings": earn, "server_time": now}


# --------------------------------------------------------------------------- commerce admin
class CommerceIn(BaseModel):
    standard_commission_percent: int = Field(ge=0, le=100)
    commission_types: List[Literal["voice", "chat", "booking"]]
    min_start_minutes: int = Field(ge=1, le=120)
    billing_increment_seconds: Literal[1, 15, 30, 60]
    rounding: Literal["up", "down", "nearest"]
    ring_timeout_seconds: int = Field(ge=15, le=180)
    low_balance_warn_seconds: int = Field(ge=30, le=900)
    disconnect_grace_seconds: int = Field(ge=20, le=300)


@router.get("/admin/commerce")
async def commerce_get(_: dict = Depends(admin_dep)):
    subs = await db.plan_subscriptions.find({}, {"_id": 0}).sort("activated_at", -1).to_list(300)
    pays = await db.payments.find({"purpose": "plan"}, {"_id": 0}).sort("created_at", -1).to_list(300)
    return {"settings": await get_commerce(), "subscriptions": subs, "plan_payments": [payment_view(p) for p in pays],
            "agora_configured": bool(AGORA_APP_ID and AGORA_APP_CERT)}


@router.put("/admin/commerce")
async def commerce_put(body: CommerceIn, admin: dict = Depends(admin_dep)):
    before = await get_commerce()
    await db.settings.update_one({"key": "commerce"}, {"$set": {**body.model_dump(), "updated_at": now_iso()}}, upsert=True)
    await audit(admin, "commerce_settings_update", "commerce", {"before": before, "after": body.model_dump()})
    return await get_commerce()


class LiveRatesIn(BaseModel):
    call_enabled: bool
    call_rate: float = Field(default=0, ge=0, le=100000)  # ₹ per minute
    chat_enabled: bool
    chat_rate: float = Field(default=0, ge=0, le=100000)


@router.get("/expert/live-rates")
async def get_live_rates(u: dict = Depends(require_role("expert"))):
    p = await db.expert_profiles.find_one({"user_id": u["id"]}, {"_id": 0}) or {}
    return {"call_enabled": p.get("call_enabled", False), "call_rate": (p.get("call_rate_paise") or 0) / 100,
            "chat_enabled": p.get("chat_enabled", False), "chat_rate": (p.get("chat_rate_paise") or 0) / 100}


@router.put("/expert/live-rates")
async def put_live_rates(body: LiveRatesIn, u: dict = Depends(require_role("expert"))):
    if (body.call_enabled and body.call_rate <= 0) or (body.chat_enabled and body.chat_rate <= 0):
        raise HTTPException(422, "Set a per-minute rate above ₹0 for each live option you turn on")
    await db.expert_profiles.update_one({"user_id": u["id"]}, {"$set": {
        "call_enabled": body.call_enabled, "call_rate_paise": int(round(body.call_rate * 100)) or None,
        "chat_enabled": body.chat_enabled, "chat_rate_paise": int(round(body.chat_rate * 100)) or None, "updated_at": now_iso()}})
    return await get_live_rates(u)


async def sessions_startup():
    # One-time migration: per-minute rates used to come from voice/chat services; move them to Live rates.
    async for p in db.expert_profiles.find({"call_rate_paise": {"$exists": False}}, {"_id": 0, "user_id": 1}):
        upd = {}
        for kind, f in RATE_FIELD.items():
            svc = await db.services.find_one({"expert_id": p["user_id"], "service_type": KIND_SERVICE[kind], "status": "published"}, sort=[("price", 1)])
            upd[f] = int(round(svc["price"] * 100)) if svc else None
        await db.expert_profiles.update_one({"user_id": p["user_id"]}, {"$set": upd})
    await db.live_sessions.create_index("id", unique=True)
    await db.live_sessions.create_index([("customer_id", 1), ("client_request_id", 1)], unique=True)
    await db.messages.create_index([("sender_id", 1), ("client_msg_id", 1)], unique=True)
    await db.messages.create_index([("conversation_id", 1), ("created_at", 1)])
    await db.conversations.create_index([("customer_id", 1), ("expert_id", 1)], unique=True)
    await db.plan_subscriptions.create_index("payment_id", unique=True)
    await db.earnings.create_index("session_id", unique=True, partialFilterExpression={"session_id": {"$type": "string"}})
