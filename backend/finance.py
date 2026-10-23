"""Saarthi finance: wallet ledger, Razorpay top-ups, recharge packs, bookings, preliminary expert earnings.

All money is stored as integer paise. Wallet balances are always derived from ledger entries.
"""
import asyncio
import hashlib
import hmac
import json
import math
import os
import secrets
import string
from datetime import datetime, timedelta, timezone
from typing import List, Literal, Optional

import jwt
import razorpay
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field, field_validator
from pymongo.errors import DuplicateKeyError

from server import db, current_user, require_role, now_iso, new_id, logger, JWT_SECRET

router = APIRouter(prefix="/api")
admin_dep = require_role("admin")
customer_dep = require_role("customer")
expert_dep = require_role("expert")

RZP_KEY_ID = os.environ.get("RAZORPAY_KEY_ID", "")
RZP_KEY_SECRET = os.environ.get("RAZORPAY_KEY_SECRET", "")
RZP_WEBHOOK_SECRET = os.environ.get("RAZORPAY_WEBHOOK_SECRET", "")
rzp = razorpay.Client(auth=(RZP_KEY_ID, RZP_KEY_SECRET)) if RZP_KEY_ID and RZP_KEY_SECRET else None
IST = timezone(timedelta(hours=5, minutes=30))
UNIT_MIN = 30

DEFAULT_SETTINGS = {
    "platform_fee_type": "none", "platform_fee_value": 0,  # none | fixed (paise) | percent
    "tax_percent": 18.0, "tax_on": "fee", "tax_label": "GST",  # tax_on: fee | total
    "promo_max_usage_percent": 100, "promo_refund_expiry_days": 30,
    "cancellation_policy": "Full refund to your wallet if you cancel before the expert accepts. After acceptance, "
                           "you can request cancellation and our team will review it under the refund policy.",
}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def code(prefix: str, n: int = 10) -> str:
    return prefix + "".join(secrets.choice(string.ascii_uppercase + string.digits) for _ in range(n))


def parse_dt(v: Optional[str]) -> Optional[datetime]:
    if not v:
        return None
    d = datetime.fromisoformat(v.replace("Z", "+00:00"))
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


async def audit(admin: dict, action: str, target: str, details: dict):
    await db.audit_logs.insert_one({"id": new_id(), "admin_id": admin["id"], "admin_email": admin["email"],
                                    "action": action, "target": target, "details": details, "created_at": now_iso()})


async def get_settings() -> dict:
    s = await db.settings.find_one({"key": "finance"}, {"_id": 0}) or {}
    return {**DEFAULT_SETTINGS, **{k: v for k, v in s.items() if k in DEFAULT_SETTINGS}}


DEFAULT_COMMERCE = {
    "standard_commission_percent": 20, "commission_types": ["voice", "chat", "booking"],
    "min_start_minutes": 5, "billing_increment_seconds": 60, "rounding": "up",  # up | down | nearest
    "ring_timeout_seconds": 45, "low_balance_warn_seconds": 120, "disconnect_grace_seconds": 40,
}


async def get_commerce() -> dict:
    s = await db.settings.find_one({"key": "commerce"}, {"_id": 0}) or {}
    return {**DEFAULT_COMMERCE, **{k: v for k, v in s.items() if k in DEFAULT_COMMERCE}}


async def commission_for(expert_id: str, txn_type: str, at: datetime) -> dict:
    """Commercial terms applicable at the START of a billable transaction (snapshotted on the record)."""
    c = await get_commerce()
    if txn_type not in c["commission_types"]:
        return {"rate": 0, "basis": "not_commissionable", "plan_subscription_id": None}
    sub = await db.plan_subscriptions.find_one({"expert_id": expert_id, "activated_at": {"$lte": at.isoformat()},
                                                "expires_at": {"$gt": at.isoformat()}}, {"_id": 0})
    if sub and txn_type in sub["plan"].get("eligible_types", ["voice", "chat", "booking"]):
        return {"rate": 0, "basis": "zero_commission_plan", "plan_subscription_id": sub["id"], "plan_name": sub["plan"]["name"]}
    return {"rate": int(c["standard_commission_percent"]), "basis": "standard", "plan_subscription_id": None}


async def activate_plan_purchase(pay: dict, rp_payment_id: str, source: str) -> dict:
    """Activate a verified Zero Commission plan. No stacking: starts at max(now, current plan expiry)."""
    now = utcnow()
    cur = await db.plan_subscriptions.find_one({"expert_id": pay["user_id"], "expires_at": {"$gt": now.isoformat()}},
                                               {"_id": 0}, sort=[("expires_at", -1)])
    start = max(now, parse_dt(cur["expires_at"])) if cur else now
    hours = int(pay["plan_snapshot"]["hours"])
    sub = {"id": code("ZC", 8), "expert_id": pay["user_id"], "payment_id": pay["id"], "payment_ref": pay["ref"], "plan": pay["plan_snapshot"],
           "activated_at": start.isoformat(), "expires_at": (start + timedelta(hours=hours)).isoformat(), "created_at": now_iso(),
           "queued_after": cur["id"] if cur else None}
    try:
        await db.plan_subscriptions.insert_one(sub)
    except DuplicateKeyError:
        pass
    await db.payments.update_one({"id": pay["id"]}, {"$set": {"status": "paid", "settle_state": "done", "paid_at": now_iso(), "updated_at": now_iso(),
                                 "settled_by": source, "subscription_id": sub["id"]}})
    return await db.payments.find_one({"id": pay["id"]}, {"_id": 0})


# ---------------------------------------------------------------------------
# Ledger & balance (derived)
# ---------------------------------------------------------------------------
CREDIT_TYPES = {"topup_credit", "cashback_credit", "refund_credit", "admin_adjustment_credit"}
DEBIT_TYPES = {"service_debit", "cashback_expiry", "cashback_reversal", "topup_reversal", "admin_adjustment_debit"}
TYPE_LABELS = {
    "topup_credit": "Wallet top-up (paid credit)", "cashback_credit": "Promotional cashback",
    "service_debit": "Service purchase", "refund_credit": "Refund", "cashback_expiry": "Cashback expired",
    "cashback_reversal": "Cashback reversed", "topup_reversal": "Top-up reversed",
    "admin_adjustment_credit": "Admin adjustment (credit)", "admin_adjustment_debit": "Admin adjustment (debit)",
}


async def post_entry(user_id: str, etype: str, fund: str, amount: int, idem_key: str, description: str,
                     ref_type: str = "", ref_id: str = "", ref_code: str = "", extra: Optional[dict] = None) -> Optional[dict]:
    """Insert a ledger entry exactly once (idem_key unique). Returns the entry or None if it already existed."""
    if amount <= 0:
        return None
    e = {"id": code("TXN"), "user_id": user_id, "type": etype, "direction": "credit" if etype in CREDIT_TYPES else "debit",
         "fund": fund, "amount": int(amount), "idem_key": idem_key, "status": "posted", "description": description,
         "ref_type": ref_type, "ref_id": ref_id, "ref_code": ref_code, "created_at": now_iso(), **(extra or {})}
    try:
        await db.ledger.insert_one(e)
    except DuplicateKeyError:
        return None
    e.pop("_id", None)
    return e


def replay(entries: List[dict], now: datetime) -> dict:
    """Derive balances from ledger. Promo debits consume lots earliest-expiry-first."""
    paid = 0
    lots: dict = {}
    for e in sorted(entries, key=lambda x: x["created_at"]):
        if e.get("status") != "posted":
            continue
        amt, at = e["amount"], parse_dt(e["created_at"])
        if e["fund"] == "paid":
            paid += amt if e["direction"] == "credit" else -amt
            continue
        if e["direction"] == "credit":
            lots[e["id"]] = {"lot_id": e["id"], "remaining": amt, "expires_at": e.get("expires_at"),
                             "terms": e.get("terms", ""), "created_at": e["created_at"]}
        elif e.get("lot_id") and e["lot_id"] in lots:
            lots[e["lot_id"]]["remaining"] -= amt
        else:
            left = amt
            usable = [lot for lot in lots.values() if lot["remaining"] > 0 and (not lot["expires_at"] or parse_dt(lot["expires_at"]) > at)]
            usable.sort(key=lambda lot: (lot["expires_at"] is None, lot["expires_at"] or "", lot["created_at"]))
            for lot in usable:
                take = min(left, lot["remaining"])
                lot["remaining"] -= take
                left -= take
                if not left:
                    break
    active = [lot for lot in lots.values() if lot["remaining"] > 0 and (not lot["expires_at"] or parse_dt(lot["expires_at"]) > now)]
    expired = [lot for lot in lots.values() if lot["remaining"] > 0 and lot["expires_at"] and parse_dt(lot["expires_at"]) <= now]
    return {"paid": paid, "promo": sum(lot["remaining"] for lot in active), "lots": active, "expired_lots": expired}


async def compute_wallet(user_id: str) -> dict:
    entries = await db.ledger.find({"user_id": user_id}, {"_id": 0}).to_list(20000)
    return replay(entries, utcnow())


async def sweep_expiry(user_id: str):
    w = await compute_wallet(user_id)
    for lot in w["expired_lots"]:
        await post_entry(user_id, "cashback_expiry", "promo", lot["remaining"], f"exp:{lot['lot_id']}",
                         "Promotional cashback expired", "cashback", lot["lot_id"], extra={"lot_id": lot["lot_id"]})


class WalletLock:
    """Per-customer mutex document so concurrent debits cannot overspend."""

    def __init__(self, user_id: str):
        self.user_id, self.token = user_id, new_id()

    async def __aenter__(self):
        await db.wallet_locks.update_one({"user_id": self.user_id}, {"$setOnInsert": {"lock_until": None}}, upsert=True)
        for _ in range(60):
            now = utcnow()
            got = await db.wallet_locks.find_one_and_update(
                {"user_id": self.user_id, "$or": [{"lock_until": None}, {"lock_until": {"$lt": now.isoformat()}}]},
                {"$set": {"lock_until": (now + timedelta(seconds=15)).isoformat(), "token": self.token}})
            if got:
                return self
            await asyncio.sleep(0.1)
        raise HTTPException(409, "Wallet is busy, please retry")

    async def __aexit__(self, *a):
        await db.wallet_locks.update_one({"user_id": self.user_id, "token": self.token}, {"$set": {"lock_until": None}})


async def debit_wallet(user_id: str, amount: int, idem_key: str, description: str, ref_type: str, ref_id: str,
                       ref_code: str, etype: str = "service_debit", promo_allowed: bool = True, exclude_session: Optional[str] = None) -> dict:
    """Atomic debit: promo cashback first (capped by settings), then paid credits. Returns breakdown.
    Funds reserved by other active live sessions are not spendable."""
    existing = await db.ledger.find({"idem_key": {"$in": [f"{idem_key}:promo", f"{idem_key}:paid"]}}, {"_id": 0}).to_list(2)
    if existing:
        return {"promo": sum(e["amount"] for e in existing if e["fund"] == "promo"),
                "paid": sum(e["amount"] for e in existing if e["fund"] == "paid"), "entries": existing, "duplicate": True}
    settings = await get_settings()
    async with WalletLock(user_id):
        await sweep_expiry(user_id)
        w = await compute_wallet(user_id)
        reserved = sum(s.get("reserved", 0) for s in await db.live_sessions.find(
            {"customer_id": user_id, "status": "active", "id": {"$ne": exclude_session}}, {"reserved": 1}).to_list(10))
        take = min(w["promo"], reserved)
        w["promo"] -= take
        w["paid"] -= reserved - take
        cap = amount * int(settings["promo_max_usage_percent"]) // 100 if promo_allowed else 0
        promo_part = min(w["promo"], cap)
        paid_part = amount - promo_part
        if paid_part > w["paid"]:
            raise HTTPException(402, f"Insufficient wallet balance. Available ₹{(w['paid'] + promo_part) / 100:.2f}, required ₹{amount / 100:.2f}")
        entries = []
        for fund, part in (("promo", promo_part), ("paid", paid_part)):
            e = await post_entry(user_id, etype, fund, part, f"{idem_key}:{fund}", description, ref_type, ref_id, ref_code)
            if e:
                entries.append(e)
    return {"promo": promo_part, "paid": paid_part, "entries": entries, "duplicate": False}


def ledger_view(e: dict) -> dict:
    out = {k: e.get(k) for k in ["id", "type", "direction", "fund", "amount", "status", "description", "ref_type",
                                  "ref_id", "ref_code", "created_at", "expires_at", "terms", "user_id"]}
    out["label"] = TYPE_LABELS.get(e["type"], e["type"])
    return out


# ---------------------------------------------------------------------------
# Packs, pricing, eligibility
# ---------------------------------------------------------------------------
class PackIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    description: str = Field(default="", max_length=400)
    base_amount: int = Field(gt=0, le=100000000)  # paise charged before fees/tax
    credit_amount: int = Field(ge=0, le=100000000)  # paise of paid wallet credit
    cashback_type: Literal["none", "fixed", "percent"] = "none"
    cashback_value: float = Field(default=0, ge=0, le=100000000)
    cashback_expiry_days: Optional[int] = Field(default=None, ge=1, le=3650)
    cashback_terms: str = Field(default="", max_length=400)
    offer_type: Literal["regular", "one_time"] = "regular"
    recommended: bool = False
    starts_at: Optional[str] = None
    ends_at: Optional[str] = None
    eligibility: Literal["all", "new_customers", "selected"] = "all"
    eligible_emails: List[str] = Field(default_factory=list, max_length=5000)
    per_user_limit: Optional[int] = Field(default=None, ge=1, le=1000)
    total_limit: Optional[int] = Field(default=None, ge=1, le=10000000)
    use_default_fees: bool = True
    platform_fee_type: Literal["none", "fixed", "percent"] = "none"
    platform_fee_value: float = Field(default=0, ge=0, le=100000000)
    tax_percent: float = Field(default=0, ge=0, le=100)
    tax_on: Literal["fee", "total"] = "fee"
    active: bool = False

    @field_validator("starts_at", "ends_at")
    @classmethod
    def iso(cls, v):
        if v in (None, ""):
            return None
        try:
            parse_dt(v)
        except ValueError:
            raise ValueError("Dates must be ISO timestamps")
        return v

    @field_validator("cashback_value")
    @classmethod
    def pct(cls, v, info):
        if info.data.get("cashback_type") == "percent" and v > 100:
            raise ValueError("Cashback percent cannot exceed 100")
        return v


def quote_pack(p: dict, s: dict) -> dict:
    base = p["base_amount"]
    src = s if p.get("use_default_fees", True) else p
    ft, fv = src["platform_fee_type"], float(src["platform_fee_value"])
    fee = 0 if ft == "none" else int(round(fv)) if ft == "fixed" else int(round(base * fv / 100))
    tax_base = fee if src["tax_on"] == "fee" else base + fee
    tax = int(round(tax_base * float(src["tax_percent"]) / 100))
    cb = 0 if p["cashback_type"] == "none" else int(round(p["cashback_value"])) if p["cashback_type"] == "fixed" \
        else int(round(p["credit_amount"] * p["cashback_value"] / 100))
    return {"base_amount": base, "platform_fee": fee, "platform_fee_rule": {"type": ft, "value": fv}, "tax": tax,
            "tax_percent": float(src["tax_percent"]), "tax_on": src["tax_on"], "tax_label": s["tax_label"],
            "total_payable": base + fee + tax, "credit_amount": p["credit_amount"], "cashback_amount": cb,
            "cashback_expiry_days": p.get("cashback_expiry_days"), "cashback_terms": p.get("cashback_terms", "")}


def effective_limit(p: dict) -> Optional[int]:
    return p.get("per_user_limit") or (1 if p["offer_type"] == "one_time" else None)


async def pack_eligibility(p: dict, user: dict) -> tuple:
    now = utcnow()
    if not p.get("active"):
        return False, "This pack is not available"
    if p.get("starts_at") and parse_dt(p["starts_at"]) > now:
        return False, "Offer has not started yet"
    if p.get("ends_at") and parse_dt(p["ends_at"]) <= now:
        return False, "Offer has ended"
    if p["eligibility"] == "selected" and (user.get("email") or user.get("phone") or "").lower() not in [e.lower() for e in p.get("eligible_emails", [])]:
        return False, "Not eligible"
    if p["eligibility"] == "new_customers" and await db.payments.count_documents({"user_id": user["id"], "status": "paid"}):
        return False, "Only for first-time recharges"
    used = (await db.pack_redemptions.find_one({"pack_id": p["id"], "user_id": user["id"]}) or {}).get("count", 0)
    lim = effective_limit(p)
    if lim and used >= lim:
        return False, "Redemption limit reached"
    if p.get("total_limit") and (await db.pack_redemptions_total.find_one({"pack_id": p["id"]}) or {}).get("count", 0) >= p["total_limit"]:
        return False, "Offer fully redeemed"
    return True, ""


async def claim_redemption(p: dict, user_id: str) -> bool:
    """Atomically count one redemption against per-user and total limits."""
    lim = effective_limit(p)
    await db.pack_redemptions.update_one({"pack_id": p["id"], "user_id": user_id}, {"$setOnInsert": {"count": 0}}, upsert=True)
    q = {"pack_id": p["id"], "user_id": user_id}
    if lim:
        q["count"] = {"$lt": lim}
    if not await db.pack_redemptions.find_one_and_update(q, {"$inc": {"count": 1}}):
        return False
    if p.get("total_limit"):
        await db.pack_redemptions_total.update_one({"pack_id": p["id"]}, {"$setOnInsert": {"count": 0}}, upsert=True)
        if not await db.pack_redemptions_total.find_one_and_update({"pack_id": p["id"], "count": {"$lt": p["total_limit"]}}, {"$inc": {"count": 1}}):
            await db.pack_redemptions.update_one({"pack_id": p["id"], "user_id": user_id}, {"$inc": {"count": -1}})
            return False
    return True


# ---------------------------------------------------------------------------
# Customer wallet
# ---------------------------------------------------------------------------
@router.get("/wallet")
async def my_wallet(u: dict = Depends(customer_dep)):
    await sweep_expiry(u["id"])
    w = await compute_wallet(u["id"])
    entries = await db.ledger.find({"user_id": u["id"]}, {"_id": 0}).sort("created_at", -1).to_list(200)
    return {"balance": {"paid": w["paid"], "promo": w["promo"], "total": w["paid"] + w["promo"]},
            "promo_lots": w["lots"], "ledger": [ledger_view(e) for e in entries], "debit_order": "Cashback first, then paid credits",
            "settings": {k: (await get_settings())[k] for k in ["promo_max_usage_percent", "cancellation_policy"]}}


@router.get("/wallet/packs")
async def wallet_packs(u: dict = Depends(customer_dep)):
    s = await get_settings()
    packs = await db.packs.find({"active": True}, {"_id": 0}).sort("order", 1).to_list(200)
    out = []
    for p in packs:
        ok, reason = await pack_eligibility(p, u)
        if not ok and (p["offer_type"] == "one_time" or p["eligibility"] != "all"):
            continue  # hide offers the customer can't use
        out.append({k: p.get(k) for k in ["id", "name", "description", "offer_type", "recommended", "starts_at", "ends_at"]}
                   | {"quote": quote_pack(p, s), "eligible": ok, "reason": reason})
    return out


class OrderIn(BaseModel):
    pack_id: str
    client_request_id: str = Field(min_length=8, max_length=80)


def checkout_token(pid: str) -> str:
    return jwt.encode({"pid": pid, "exp": utcnow() + timedelta(minutes=30)}, JWT_SECRET, algorithm="HS256")


PURPOSE_HANDLERS: dict = {}  # purpose -> async settle handler (registered by other modules, e.g. promotions)


def payment_view(p: dict) -> dict:
    return {k: p.get(k) for k in ["id", "ref", "purpose", "pack_id", "pack_name", "quote", "status", "razorpay_order_id", "razorpay_payment_id",
                                  "created_at", "updated_at", "paid_at", "failure_reason", "cashback_granted", "cashback_note",
                                  "ledger_ids", "refunds", "user_id", "user_email"]}


@router.post("/wallet/orders")
async def create_order(body: OrderIn, u: dict = Depends(customer_dep)):
    old = await db.payments.find_one({"user_id": u["id"], "client_request_id": body.client_request_id}, {"_id": 0})
    if old:
        return {**payment_view(old), "checkout_url": f"/api/payments/checkout/{old['id']}?t={checkout_token(old['id'])}"}
    if not rzp:
        raise HTTPException(503, "Payments are not configured yet")
    p = await db.packs.find_one({"id": body.pack_id}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Pack not found")
    ok, reason = await pack_eligibility(p, u)
    if not ok:
        raise HTTPException(400, reason)
    lim = effective_limit(p)
    if lim:
        recent = (utcnow() - timedelta(minutes=30)).isoformat()
        open_n = await db.payments.count_documents({"user_id": u["id"], "pack_id": p["id"], "status": {"$in": ["created", "pending"]}, "created_at": {"$gt": recent}})
        used = (await db.pack_redemptions.find_one({"pack_id": p["id"], "user_id": u["id"]}) or {}).get("count", 0)
        if used + open_n >= lim:
            raise HTTPException(409, "You already have a payment in progress for this offer")
    q = quote_pack(p, await get_settings())
    pid, ref = new_id(), code("PAY", 8)
    try:
        ro = await run_in_threadpool(rzp.order.create, {"amount": q["total_payable"], "currency": "INR", "receipt": ref,
                                                         "notes": {"payment_id": pid, "user_id": u["id"], "pack_id": p["id"]}})
    except Exception as e:
        logger.error(f"Razorpay order create failed: {e}")
        raise HTTPException(502, "Could not start the payment. Please try again.")
    doc = {"id": pid, "ref": ref, "user_id": u["id"], "user_email": u.get("email") or u.get("phone"), "client_request_id": body.client_request_id,
           "pack_id": p["id"], "pack_name": p["name"], "pack_snapshot": p, "quote": q, "razorpay_order_id": ro["id"],
           "status": "created", "settle_state": None, "attempts": [], "created_at": now_iso(), "updated_at": now_iso()}
    await db.payments.insert_one(doc)
    return {**payment_view(doc), "checkout_url": f"/api/payments/checkout/{pid}?t={checkout_token(pid)}"}


async def settle_payment(pay: dict, rp_payment_id: str, source: str) -> dict:
    """Idempotently credit a verified, captured payment."""
    claimed = await db.payments.find_one_and_update({"id": pay["id"], "settle_state": None},
                                                    {"$set": {"settle_state": "settling", "razorpay_payment_id": rp_payment_id}})
    if not claimed:
        return await db.payments.find_one({"id": pay["id"]}, {"_id": 0})
    if pay.get("purpose") == "plan":
        return await activate_plan_purchase(pay, rp_payment_id, source)
    if pay.get("purpose") in PURPOSE_HANDLERS:
        return await PURPOSE_HANDLERS[pay["purpose"]](pay, rp_payment_id, source)
    q, p = pay["quote"], pay["pack_snapshot"]
    ids = []
    e = await post_entry(pay["user_id"], "topup_credit", "paid", q["credit_amount"], f"pay:{pay['id']}:paid",
                         f"Top-up: {pay['pack_name']}", "payment", pay["id"], pay["ref"], {"razorpay_payment_id": rp_payment_id})
    if e:
        ids.append(e["id"])
    cb_granted, cb_note = False, ""
    if q["cashback_amount"] > 0:
        if await claim_redemption(p, pay["user_id"]):
            exp = (utcnow() + timedelta(days=q["cashback_expiry_days"])).isoformat() if q.get("cashback_expiry_days") else None
            e = await post_entry(pay["user_id"], "cashback_credit", "promo", q["cashback_amount"], f"pay:{pay['id']}:promo",
                                 f"Cashback: {pay['pack_name']}", "payment", pay["id"], pay["ref"],
                                 {"expires_at": exp, "terms": q.get("cashback_terms", "")})
            if e:
                ids.append(e["id"])
            cb_granted = True
        else:
            cb_note = "Cashback not applied: offer redemption limit reached"
    elif effective_limit(p):
        await claim_redemption(p, pay["user_id"])
    await db.payments.update_one({"id": pay["id"]}, {"$set": {"status": "paid", "settle_state": "done", "paid_at": now_iso(),
                                 "updated_at": now_iso(), "ledger_ids": ids, "cashback_granted": cb_granted, "cashback_note": cb_note,
                                 "settled_by": source}})
    return await db.payments.find_one({"id": pay["id"]}, {"_id": 0})


async def confirm_with_razorpay(pay: dict, rp_payment_id: str, source: str) -> dict:
    """Fetch the payment from Razorpay and credit only if captured for the exact order and amount."""
    try:
        rp = await run_in_threadpool(rzp.payment.fetch, rp_payment_id)
    except Exception as e:
        logger.warning(f"Razorpay fetch failed for {rp_payment_id}: {e}")
        raise HTTPException(502, "Could not confirm the payment with Razorpay yet")
    if rp.get("order_id") != pay["razorpay_order_id"] or int(rp.get("amount", 0)) != pay["quote"]["total_payable"]:
        raise HTTPException(400, "Payment does not match the order")
    if rp["status"] == "authorized":
        try:
            rp = await run_in_threadpool(rzp.payment.capture, rp_payment_id, pay["quote"]["total_payable"])
        except Exception as e:
            logger.warning(f"capture failed {e}")
    if rp["status"] == "captured":
        return await settle_payment(pay, rp_payment_id, source)
    if rp["status"] == "failed" and pay["status"] != "paid":
        await db.payments.update_one({"id": pay["id"], "status": {"$ne": "paid"}}, {"$set": {"status": "failed", "updated_at": now_iso(),
                                     "failure_reason": rp.get("error_description") or "Payment failed"}})
    elif pay["status"] in ("created", "cancelled", "failed"):
        await db.payments.update_one({"id": pay["id"], "status": {"$ne": "paid"}}, {"$set": {"status": "pending", "updated_at": now_iso()}})
    return await db.payments.find_one({"id": pay["id"]}, {"_id": 0})


async def reconcile(pay: dict) -> dict:
    if pay["status"] == "paid" or not rzp:
        return pay
    try:
        res = await run_in_threadpool(rzp.order.payments, pay["razorpay_order_id"])
    except Exception as e:
        logger.warning(f"reconcile failed {e}")
        return pay
    items = res.get("items", [])
    for it in items:
        if it["status"] in ("captured", "authorized"):
            return await confirm_with_razorpay(pay, it["id"], "reconcile")
    if items and all(it["status"] == "failed" for it in items) and pay["status"] != "failed":
        await db.payments.update_one({"id": pay["id"], "status": {"$ne": "paid"}}, {"$set": {"status": "failed", "updated_at": now_iso(),
                                     "failure_reason": items[0].get("error_description") or "Payment failed"}})
    return await db.payments.find_one({"id": pay["id"]}, {"_id": 0})


@router.get("/wallet/orders/{pid}")
async def order_status(pid: str, u: dict = Depends(current_user)):
    pay = await db.payments.find_one({"id": pid}, {"_id": 0})
    if not pay or (pay["user_id"] != u["id"] and u["role"] != "admin"):
        raise HTTPException(404, "Payment not found")
    if pay["status"] != "paid":
        pay = await reconcile(pay)
    return payment_view(pay)


@router.get("/wallet/payments")
async def my_payments(u: dict = Depends(customer_dep)):
    items = await db.payments.find({"user_id": u["id"]}, {"_id": 0}).sort("created_at", -1).to_list(200)
    return [payment_view(p) for p in items]


CHECKOUT_HTML = """<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Saarthi Payment</title><style>body{margin:0;background:#FFF8EA;color:#29233A;font-family:sans-serif;display:flex;
min-height:100vh;align-items:center;justify-content:center;text-align:center}.c{padding:24px;max-width:360px}
button{background:#F4C45E;color:#29233A;border:0;border-radius:999px;padding:14px 28px;font-size:16px;margin-top:16px}</style>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script></head><body><div class="c"><h2>Saarthi</h2>
<p id="m">Opening secure payment for __AMOUNT__...</p><button id="b" onclick="go()">Pay __AMOUNT__</button></div><script>
var D=__DATA__;function send(t,x){var s=JSON.stringify({type:t,detail:x||null});
try{window.ReactNativeWebView&&window.ReactNativeWebView.postMessage(s)}catch(e){}try{window.opener&&window.opener.postMessage(s,'*')}catch(e){}}
function ev(e,x){fetch('/api/payments/client-event',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({t:D.t,event:e,detail:x||''})})}
function msg(t){document.getElementById('m').innerText=t}
var rz=new Razorpay({key:D.key,amount:D.amount,currency:'INR',name:'Saarthi',description:D.desc,order_id:D.order,
prefill:{email:D.email},theme:{color:'#2456A6'},handler:function(r){msg('Verifying payment...');
fetch('/api/payments/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.assign({t:D.t},r))})
.then(function(x){return x.json().then(function(j){if(x.ok&&j.status==='paid'){msg('Payment verified. Returning to Saarthi...');send('paid')}
else{msg('Payment received, confirmation pending. You can return to the app.');send('pending')}})}).catch(function(){msg('Could not confirm yet. Return to the app to check status.');send('pending')})},
modal:{ondismiss:function(){ev('cancelled');msg('Payment cancelled. You can return to the app.');send('cancelled')}}});
rz.on('payment.failed',function(r){ev('failed',(r.error&&r.error.description)||'');msg('Payment failed: '+((r.error&&r.error.description)||'')+'. You can retry.')});
function go(){rz.open()}setTimeout(go,300);</script></body></html>"""


@router.get("/payments/checkout/{pid}", response_class=HTMLResponse)
async def checkout_page(pid: str, t: str):
    try:
        if jwt.decode(t, JWT_SECRET, algorithms=["HS256"]).get("pid") != pid:
            raise ValueError
    except Exception:
        raise HTTPException(403, "Checkout link expired. Please start again from the app.")
    pay = await db.payments.find_one({"id": pid}, {"_id": 0})
    if not pay or pay["status"] == "paid":
        return HTMLResponse("<body style='background:#FFF8EA;color:#29233A;font-family:sans-serif;text-align:center;padding:40px'>This payment is already complete. Return to Saarthi.</body>")
    amt = f"₹{pay['quote']['total_payable'] / 100:,.2f}"
    data = {"key": RZP_KEY_ID, "amount": pay["quote"]["total_payable"], "order": pay["razorpay_order_id"], "t": t,
            "desc": pay["pack_name"], "email": pay["user_email"]}
    return HTMLResponse(CHECKOUT_HTML.replace("__AMOUNT__", amt).replace("__DATA__", json.dumps(data)))


class VerifyIn(BaseModel):
    t: str
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


def pid_from_token(t: str) -> str:
    try:
        return jwt.decode(t, JWT_SECRET, algorithms=["HS256"])["pid"]
    except Exception:
        raise HTTPException(403, "Invalid checkout session")


@router.post("/payments/verify")
async def verify_payment(body: VerifyIn):
    pay = await db.payments.find_one({"id": pid_from_token(body.t)}, {"_id": 0})
    if not pay or pay["razorpay_order_id"] != body.razorpay_order_id:
        raise HTTPException(404, "Unknown order")
    expected = hmac.new(RZP_KEY_SECRET.encode(), f"{pay['razorpay_order_id']}|{body.razorpay_payment_id}".encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, body.razorpay_signature):
        await db.payments.update_one({"id": pay["id"]}, {"$push": {"attempts": {"event": "bad_signature", "at": now_iso()}}})
        raise HTTPException(400, "Invalid payment signature")
    pay = await confirm_with_razorpay(pay, body.razorpay_payment_id, "checkout")
    return {"status": pay["status"]}


class ClientEventIn(BaseModel):
    t: str
    event: Literal["failed", "cancelled"]
    detail: str = Field(default="", max_length=300)


@router.post("/payments/client-event")
async def client_event(body: ClientEventIn):
    pid = pid_from_token(body.t)
    upd = {"$push": {"attempts": {"event": body.event, "detail": body.detail, "at": now_iso()}}, "$set": {"updated_at": now_iso()}}
    await db.payments.update_one({"id": pid}, upd)
    # informational only: a later verified capture still wins
    await db.payments.update_one({"id": pid, "status": "created"}, {"$set": {"status": body.event, "failure_reason": body.detail or body.event}})
    return {"ok": True}


@router.post("/payments/webhook")
async def razorpay_webhook(request: Request, x_razorpay_signature: str = Header(""), x_razorpay_event_id: str = Header("")):
    raw = await request.body()
    if not RZP_WEBHOOK_SECRET or not hmac.compare_digest(hmac.new(RZP_WEBHOOK_SECRET.encode(), raw, hashlib.sha256).hexdigest(), x_razorpay_signature):
        raise HTTPException(400, "Invalid webhook signature")
    data = json.loads(raw)
    event_id = x_razorpay_event_id or hashlib.sha256(raw).hexdigest()
    try:
        await db.webhook_events.insert_one({"event_id": event_id, "event": data.get("event"), "received_at": now_iso()})
    except DuplicateKeyError:
        return {"ok": True, "duplicate": True}
    ent = (data.get("payload", {}).get("payment") or {}).get("entity") or {}
    order_id = ent.get("order_id") or ((data.get("payload", {}).get("order") or {}).get("entity") or {}).get("id")
    pay = await db.payments.find_one({"razorpay_order_id": order_id}, {"_id": 0}) if order_id else None
    if pay and ent.get("id"):
        try:
            if data.get("event") in ("payment.captured", "order.paid", "payment.authorized"):
                await confirm_with_razorpay(pay, ent["id"], "webhook")
        except HTTPException:
            await db.webhook_events.delete_one({"event_id": event_id})  # allow Razorpay retry
            raise
        if data.get("event") == "payment.failed":
            await db.payments.update_one({"id": pay["id"], "status": {"$ne": "paid"}}, {"$set": {"status": "failed", "updated_at": now_iso(),
                                         "failure_reason": ent.get("error_description") or "Payment failed"}})
    return {"ok": True}


# ---------------------------------------------------------------------------
# Bookings
# ---------------------------------------------------------------------------
BOOKABLE = {"scheduled", "digital", "other"}


async def public_service_doc(sid: str):
    s = await db.services.find_one({"id": sid, "status": "published", "hidden": {"$ne": True}}, {"_id": 0})
    if not s:
        return None, None
    cat = await db.categories.find_one({"id": s["category_id"], "active": True})
    prof = await db.expert_profiles.find_one({"user_id": s["expert_id"], "status": "approved"}, {"_id": 0})
    user = await db.users.find_one({"id": s["expert_id"], "account_status": "active"})
    if not cat or not prof or not user:
        return None, None
    return s, prof


def slot_len(s: dict) -> int:
    return max(UNIT_MIN, math.ceil((s.get("duration_minutes") or 60) / UNIT_MIN) * UNIT_MIN)


def units(start: datetime, minutes: int) -> List[str]:
    return [(start + timedelta(minutes=i)).isoformat() for i in range(0, minutes, UNIT_MIN)]


@router.get("/public/services/{sid}/slots")
async def service_slots(sid: str, date: str, _: dict = Depends(current_user)):
    s, prof = await public_service_doc(sid)
    if not s or s["service_type"] != "scheduled":
        raise HTTPException(404, "Service not found")
    try:
        day = datetime.strptime(date, "%Y-%m-%d").replace(tzinfo=IST)
    except ValueError:
        raise HTTPException(422, "Invalid date")
    if not prof.get("booking_days") or day.weekday() not in prof["booking_days"]:
        return {"slots": [], "slot_minutes": slot_len(s), "reason": "Expert is not available on this day"}
    sh, sm = map(int, prof.get("booking_start", "10:00").split(":"))
    eh, em = map(int, prof.get("booking_end", "18:00").split(":"))
    start, end, L = day.replace(hour=sh, minute=sm), day.replace(hour=eh, minute=em), slot_len(s)
    taken = {d["unit_start"] for d in await db.slot_locks.find({"expert_id": s["expert_id"]}, {"_id": 0, "unit_start": 1}).to_list(10000)}
    out, t, earliest = [], start, utcnow() + timedelta(hours=1)
    while t + timedelta(minutes=L) <= end:
        tu = t.astimezone(timezone.utc)
        if tu > earliest and not any(x in taken for x in units(tu, L)):
            out.append(tu.isoformat())
        t += timedelta(minutes=UNIT_MIN)
    return {"slots": out, "slot_minutes": L}


class BookingIn(BaseModel):
    service_id: str
    slot_start: Optional[str] = None
    notes: str = Field(default="", max_length=2000)
    client_request_id: str = Field(min_length=8, max_length=80)


def booking_view(b: dict, role: str) -> dict:
    out = {k: b.get(k) for k in ["id", "ref", "service_id", "service", "expert_id", "expert_name", "status", "prev_status",
                                  "payment_status", "amount", "debit", "refunded_amount", "refunds", "slot_start", "slot_end", "notes",
                                  "cancellation_policy", "timeline", "ledger_ids", "created_at", "updated_at"]}
    if role != "expert":
        out["customer_id"] = b["customer_id"]
    out["customer_name"] = b.get("customer_name")
    if role == "admin":
        out["customer_email"] = b.get("customer_email")
    return out


@router.post("/bookings")
async def create_booking(body: BookingIn, u: dict = Depends(customer_dep)):
    old = await db.bookings.find_one({"customer_id": u["id"], "client_request_id": body.client_request_id}, {"_id": 0})
    if old:
        return booking_view(old, "customer")
    s, prof = await public_service_doc(body.service_id)
    if not s:
        raise HTTPException(404, "Service is not available")
    if s["service_type"] not in BOOKABLE:
        raise HTTPException(400, "Live call and chat sessions open in the next update")
    amount = int(round(s["price"] * 100))
    slot_start = slot_end = None
    if s["service_type"] == "scheduled":
        if not body.slot_start:
            raise HTTPException(422, "Choose a time slot")
        st = parse_dt(body.slot_start)
        day = st.astimezone(IST).strftime("%Y-%m-%d")
        if st.isoformat() not in (await service_slots(s["id"], day, u))["slots"]:
            raise HTTPException(409, "This slot is no longer available. Please pick another time.")
        slot_start, slot_end = st.isoformat(), (st + timedelta(minutes=slot_len(s))).isoformat()
    settings = await get_settings()
    bid, ref = new_id(), code("SB", 8)
    b = {"id": bid, "ref": ref, "customer_id": u["id"], "customer_name": u.get("full_name"), "customer_email": u.get("email") or u.get("phone"),
         "client_request_id": body.client_request_id, "expert_id": s["expert_id"], "expert_name": prof.get("full_name"),
         "service_id": s["id"], "service": {k: s.get(k) for k in ["title", "service_type", "category_id", "duration_minutes", "delivery_time",
                                                                  "instructions", "availability", "price"]},
         "amount": amount, "slot_start": slot_start, "slot_end": slot_end, "notes": body.notes.strip(), "status": "pending_payment",
         "payment_status": "pending", "refunded_amount": 0, "refunds": [], "cancellation_policy": settings["cancellation_policy"],
         "timeline": [{"status": "pending_payment", "at": now_iso(), "by": "customer"}], "created_at": now_iso(), "updated_at": now_iso()}
    try:
        await db.bookings.insert_one(b)
    except DuplicateKeyError:
        return booking_view(await db.bookings.find_one({"customer_id": u["id"], "client_request_id": body.client_request_id}, {"_id": 0}), "customer")

    async def fail(note: str, status_code: int):
        await db.bookings.update_one({"id": bid}, {"$set": {"status": "cancelled", "payment_status": "failed", "updated_at": now_iso()},
                                     "$push": {"timeline": {"status": "cancelled", "at": now_iso(), "by": "system", "note": note}}})
        raise HTTPException(status_code, note)

    locked = []
    if slot_start:
        try:
            for un in units(parse_dt(slot_start), slot_len(s)):
                await db.slot_locks.insert_one({"expert_id": s["expert_id"], "unit_start": un, "booking_id": bid})
                locked.append(un)
        except DuplicateKeyError:
            await db.slot_locks.delete_many({"booking_id": bid})
            await fail("This slot was just booked by someone else. Please pick another time.", 409)
    try:
        d = await debit_wallet(u["id"], amount, f"book:{bid}", f"Booking {ref}: {s['title']}", "booking", bid, ref)
    except HTTPException as e:
        await db.slot_locks.delete_many({"booking_id": bid})
        await fail(e.detail, e.status_code)
    await db.bookings.update_one({"id": bid}, {"$set": {"status": "confirmed", "payment_status": "paid", "updated_at": now_iso(),
                                 "debit": {"promo": d["promo"], "paid": d["paid"]}, "ledger_ids": [e["id"] for e in d["entries"]]},
                                 "$push": {"timeline": {"status": "confirmed", "at": now_iso(), "by": "system", "note": "Paid from wallet"}}})
    cm = await commission_for(s["expert_id"], "booking", utcnow())
    camt = amount * cm["rate"] // 100
    await db.earnings.insert_one({"id": new_id(), "expert_id": s["expert_id"], "booking_id": bid, "booking_ref": ref, "source": "booking",
                                  "service_title": s["title"], "gross": amount, "funded": {"promo": d["promo"], "paid": d["paid"]},
                                  "commission": {**cm, "amount": camt}, "deductions": [], "net": amount - camt,
                                  "status": "awaiting_completion", "payout_status": "not_paid",
                                  "created_at": now_iso(), "updated_at": now_iso()})
    return booking_view(await db.bookings.find_one({"id": bid}, {"_id": 0}), "customer")


async def get_booking_for(bid: str, u: dict) -> dict:
    b = await db.bookings.find_one({"id": bid}, {"_id": 0})
    if not b or not (u["role"] == "admin" or b["customer_id"] == u["id"] or b["expert_id"] == u["id"]):
        raise HTTPException(404, "Booking not found")
    return b


@router.get("/bookings")
async def list_bookings(status: str = "", q: str = "", u: dict = Depends(current_user)):
    query: dict = {}
    if u["role"] == "customer":
        query["customer_id"] = u["id"]
    elif u["role"] == "expert":
        query["expert_id"] = u["id"]
        query["status"] = {"$ne": "pending_payment"}
    if status:
        query["status"] = status
    items = await db.bookings.find(query, {"_id": 0}).sort("created_at", -1).to_list(1000)
    if q:
        ql = q.lower()
        items = [b for b in items if ql in " ".join([b["ref"], b["service"]["title"], b.get("expert_name") or "", b.get("customer_name") or "",
                                                   b.get("customer_email") if u["role"] == "admin" else ""]).lower()]
    return [booking_view(b, u["role"]) for b in items]


@router.get("/bookings/{bid}")
async def booking_detail(bid: str, u: dict = Depends(current_user)):
    b = await get_booking_for(bid, u)
    v = booking_view(b, u["role"])
    if u["role"] != "expert":
        v["ledger"] = [ledger_view(e) for e in await db.ledger.find({"ref_id": bid}, {"_id": 0}).sort("created_at", 1).to_list(50)]
    if u["role"] != "customer":
        v["earning"] = await db.earnings.find_one({"booking_id": bid}, {"_id": 0})
    return v


async def refund_booking(b: dict, amount: int, note: str, by: str) -> dict:
    """Refund to wallet: paid credits first (up to what was paid), then promo. Atomic against over-refund."""
    if amount <= 0:
        raise HTTPException(422, "Refund amount must be positive")
    rid = code("RF", 8)
    upd = await db.bookings.find_one_and_update(
        {"id": b["id"], "payment_status": {"$in": ["paid", "partially_refunded"]}, "refunded_amount": {"$lte": b["amount"] - amount}},
        {"$inc": {"refunded_amount": amount}, "$push": {"refunds": {"id": rid, "amount": amount, "note": note, "by": by, "at": now_iso()}}},
        return_document=True)
    if not upd:
        raise HTTPException(409, "Refund exceeds the refundable amount or was already processed")
    debit = b.get("debit") or {"paid": b["amount"], "promo": 0}
    prev_paid_refunded = sum(r.get("paid", 0) for r in b.get("refunds", []))
    paid_part = min(amount, max(0, debit["paid"] - prev_paid_refunded))
    promo_part = amount - paid_part
    s = await get_settings()
    ids = []
    e = await post_entry(b["customer_id"], "refund_credit", "paid", paid_part, f"refund:{rid}:paid", f"Refund {b['ref']}: {note}", "booking", b["id"], b["ref"])
    if e:
        ids.append(e["id"])
    e = await post_entry(b["customer_id"], "refund_credit", "promo", promo_part, f"refund:{rid}:promo", f"Cashback refund {b['ref']}: {note}",
                         "booking", b["id"], b["ref"], {"expires_at": (utcnow() + timedelta(days=int(s["promo_refund_expiry_days"]))).isoformat(),
                                                         "terms": "Refunded promotional credit"})
    if e:
        ids.append(e["id"])
    full = upd["refunded_amount"] >= b["amount"]
    await db.bookings.update_one({"id": b["id"], "refunds.id": rid}, {"$set": {"refunds.$.paid": paid_part, "refunds.$.promo": promo_part,
                                 "refunds.$.ledger_ids": ids, "payment_status": "refunded" if full else "partially_refunded", "updated_at": now_iso()},
                                 "$push": {"ledger_ids": {"$each": ids}}})
    er = await db.earnings.find_one({"booking_id": b["id"]})
    if er:
        remaining = max(0, er["gross"] - upd["refunded_amount"])
        rate = (er.get("commission") or {}).get("rate", 0)
        net = remaining - remaining * rate // 100
        if er.get("payout_status") == "paid":
            # Already settled: keep the paid record intact and carry a traceable clawback into the next payout.
            await db.earnings.insert_one({"id": new_id(), "expert_id": er["expert_id"], "source": "adjustment", "booking_ref": er.get("booking_ref"),
                                          "service_title": f"Refund adjustment: {er.get('service_title')}", "gross": 0, "commission": {"rate": 0, "basis": "adjustment", "amount": 0},
                                          "deductions": [{"type": "customer_refund", "amount": amount, "ref": rid, "at": now_iso()}], "net": net - er["net"],
                                          "related_earning_id": er["id"], "status": "preliminary", "payout_status": "not_paid", "earned_at": now_iso(),
                                          "created_at": now_iso(), "updated_at": now_iso()})
        else:
            await db.earnings.update_one({"booking_id": b["id"]}, {"$push": {"deductions": {"type": "customer_refund", "amount": amount, "ref": rid, "at": now_iso()}},
                                         "$set": {"net": net, "commission.amount": remaining * rate // 100, "status": "reversed" if remaining == 0 else er["status"], "updated_at": now_iso()}})
            if er.get("payout_id"):
                total = sum(e["net"] for e in await db.earnings.find({"payout_id": er["payout_id"]}, {"net": 1}).to_list(5000))
                await db.payouts.update_one({"id": er["payout_id"]}, {"$set": {"amount": total, "updated_at": now_iso()},
                                            "$push": {"history": {"status": "amount_adjusted", "at": now_iso(), "by": "system", "reason": f"Customer refund {rid} on {b['ref']}"}}})
    return await db.bookings.find_one({"id": b["id"]}, {"_id": 0})


async def transition(b: dict, frm: List[str], to: str, by: str, note: str = "", extra: Optional[dict] = None) -> dict:
    res = await db.bookings.find_one_and_update({"id": b["id"], "status": {"$in": frm}},
                                                {"$set": {"status": to, "updated_at": now_iso(), **(extra or {})},
                                                 "$push": {"timeline": {"status": to, "at": now_iso(), "by": by, "note": note}}}, return_document=True)
    if not res:
        raise HTTPException(409, "This action is no longer available for the booking")
    if to in ("cancelled", "rejected"):
        await db.slot_locks.delete_many({"booking_id": b["id"]})
    if to == "completed":
        await db.earnings.update_one({"booking_id": b["id"], "status": "awaiting_completion"}, {"$set": {"status": "preliminary", "earned_at": now_iso(), "updated_at": now_iso()}})
    res.pop("_id", None)
    return res


class ActionIn(BaseModel):
    action: Literal["cancel", "request_cancellation", "accept", "reject", "start", "complete"]
    note: str = Field(default="", max_length=500)


@router.post("/bookings/{bid}/action")
async def booking_action(bid: str, body: ActionIn, u: dict = Depends(current_user)):
    b = await get_booking_for(bid, u)
    role = "customer" if b["customer_id"] == u["id"] else "expert" if b["expert_id"] == u["id"] else None
    a = body.action
    if role == "customer" and a == "cancel":
        b2 = await transition(b, ["confirmed"], "cancelled", "customer", body.note or "Cancelled by customer before acceptance")
        b2 = await refund_booking(b2, b["amount"] - b.get("refunded_amount", 0), "Cancelled before acceptance", "system")
    elif role == "customer" and a == "request_cancellation":
        b2 = await transition(b, ["accepted", "in_progress"], "cancellation_requested", "customer", body.note, {"prev_status": b["status"]})
    elif role == "expert" and a == "accept":
        b2 = await transition(b, ["confirmed"], "accepted", "expert", body.note)
    elif role == "expert" and a == "reject":
        b2 = await transition(b, ["confirmed"], "rejected", "expert", body.note or "Rejected by expert")
        b2 = await refund_booking(b2, b["amount"] - b.get("refunded_amount", 0), "Rejected by expert", "system")
    elif role == "expert" and a == "start":
        b2 = await transition(b, ["accepted"], "in_progress", "expert", body.note)
    elif role == "expert" and a == "complete":
        b2 = await transition(b, ["accepted", "in_progress"], "completed", "expert", body.note)
    else:
        raise HTTPException(403, "You can't perform this action")
    return booking_view(b2, role)


class ResolveIn(BaseModel):
    decision: Literal["refund", "deny"]
    amount: Optional[int] = Field(default=None, ge=1)  # paise; default = remaining refundable
    cancel_booking: bool = True
    note: str = Field(min_length=3, max_length=500)


@router.post("/admin/bookings/{bid}/resolve")
async def admin_resolve(bid: str, body: ResolveIn, admin: dict = Depends(admin_dep)):
    b = await get_booking_for(bid, admin)
    if body.decision == "deny":
        if b["status"] != "cancellation_requested":
            raise HTTPException(409, "No pending cancellation request")
        b2 = await transition(b, ["cancellation_requested"], b.get("prev_status") or "accepted", "admin", f"Cancellation declined: {body.note}")
    else:
        amount = body.amount or (b["amount"] - b.get("refunded_amount", 0))
        b2 = await refund_booking(b, amount, body.note, f"admin:{admin['email']}")
        if body.cancel_booking and b2["status"] not in ("cancelled", "rejected", "completed"):
            b2 = await transition(b2, [b2["status"]], "cancelled", "admin", body.note)
    await audit(admin, f"booking_{body.decision}", b["ref"], body.model_dump())
    return booking_view(b2, "admin")


# ---------------------------------------------------------------------------
# Admin finance
# ---------------------------------------------------------------------------
class FinanceSettingsIn(BaseModel):
    platform_fee_type: Literal["none", "fixed", "percent"]
    platform_fee_value: float = Field(ge=0, le=100000000)
    tax_percent: float = Field(ge=0, le=100)
    tax_on: Literal["fee", "total"]
    tax_label: str = Field(min_length=1, max_length=20)
    promo_max_usage_percent: int = Field(ge=0, le=100)
    promo_refund_expiry_days: int = Field(ge=1, le=3650)
    cancellation_policy: str = Field(min_length=10, max_length=1500)


@router.get("/admin/finance/settings")
async def admin_finance_settings(_: dict = Depends(admin_dep)):
    return await get_settings()


@router.put("/admin/finance/settings")
async def admin_put_finance(body: FinanceSettingsIn, admin: dict = Depends(admin_dep)):
    before = await get_settings()
    await db.settings.update_one({"key": "finance"}, {"$set": {**body.model_dump(), "updated_at": now_iso()}}, upsert=True)
    await audit(admin, "finance_settings_update", "finance", {"before": before, "after": body.model_dump()})
    return await get_settings()


@router.get("/admin/finance/razorpay-status")
async def razorpay_status(_: dict = Depends(admin_dep)):
    mode = "live" if RZP_KEY_ID.startswith("rzp_live") else "test" if RZP_KEY_ID.startswith("rzp_test") else "unknown"
    last = await db.webhook_events.find_one({}, {"_id": 0}, sort=[("received_at", -1)])
    return {"configured": bool(rzp), "mode": mode, "key_id_masked": (RZP_KEY_ID[:9] + "••••" + RZP_KEY_ID[-4:]) if RZP_KEY_ID else "",
            "webhook_secret_configured": bool(RZP_WEBHOOK_SECRET), "webhook_path": "/api/payments/webhook",
            "webhook_events": ["payment.captured", "payment.failed", "order.paid"], "last_webhook_at": (last or {}).get("received_at")}


@router.get("/admin/packs")
async def admin_packs(_: dict = Depends(admin_dep)):
    s = await get_settings()
    packs = await db.packs.find({}, {"_id": 0}).sort("order", 1).to_list(500)
    for p in packs:
        p["quote"] = quote_pack(p, s)
        p["redemptions"] = (await db.pack_redemptions_total.find_one({"pack_id": p["id"]}) or {}).get("count") or \
            sum(d["count"] for d in await db.pack_redemptions.find({"pack_id": p["id"]}).to_list(100000))
    return packs


@router.post("/admin/packs")
async def admin_create_pack(body: PackIn, admin: dict = Depends(admin_dep)):
    last = await db.packs.find_one({}, sort=[("order", -1)])
    p = {**body.model_dump(), "id": new_id(), "order": (last or {}).get("order", 0) + 1, "created_at": now_iso(), "updated_at": now_iso()}
    await db.packs.insert_one(p)
    p.pop("_id", None)
    await audit(admin, "pack_create", p["id"], body.model_dump())
    return p


@router.put("/admin/packs/{pack_id}")
async def admin_update_pack(pack_id: str, body: PackIn, admin: dict = Depends(admin_dep)):
    before = await db.packs.find_one({"id": pack_id}, {"_id": 0})
    if not before:
        raise HTTPException(404, "Pack not found")
    await db.packs.update_one({"id": pack_id}, {"$set": {**body.model_dump(), "updated_at": now_iso()}})
    await audit(admin, "pack_update", pack_id, {"before": before, "after": body.model_dump()})
    return await db.packs.find_one({"id": pack_id}, {"_id": 0})


class ReorderIn(BaseModel):
    ids: List[str]


@router.post("/admin/packs/reorder")
async def admin_reorder(body: ReorderIn, admin: dict = Depends(admin_dep)):
    for i, pid in enumerate(body.ids):
        await db.packs.update_one({"id": pid}, {"$set": {"order": i + 1}})
    await audit(admin, "pack_reorder", "packs", {"ids": body.ids})
    return {"ok": True}


@router.get("/admin/payments")
async def admin_payments(q: str = "", status: str = "", _: dict = Depends(admin_dep)):
    query: dict = {"status": status} if status else {}
    items = await db.payments.find(query, {"_id": 0}).sort("created_at", -1).to_list(2000)
    if q:
        ql = q.lower()
        items = [p for p in items if ql in " ".join([p["ref"], p.get("user_email", ""), p.get("razorpay_order_id") or "",
                                                   p.get("razorpay_payment_id") or "", p["pack_name"]]).lower()]
    return [payment_view(p) for p in items]


@router.get("/admin/ledger")
async def admin_ledger(q: str = "", type: str = "", _: dict = Depends(admin_dep)):
    query: dict = {"type": type} if type else {}
    if q:
        user = await db.users.find_one({"email": q.lower().strip()})
        query["$or"] = [{"id": q.strip().upper()}, {"ref_code": q.strip().upper()}, {"ref_id": q.strip()}] + ([{"user_id": user["id"]}] if user else [])
    items = await db.ledger.find(query, {"_id": 0}).sort("created_at", -1).to_list(500)
    emails = {u["id"]: u["email"] for u in await db.users.find({"id": {"$in": list({e["user_id"] for e in items})}}, {"_id": 0, "id": 1, "email": 1}).to_list(5000)}
    out = [ledger_view(e) | {"user_email": emails.get(e["user_id"])} for e in items]
    bal = None
    if q and query.get("$or") and len(query["$or"]) == 4:
        w = await compute_wallet(query["$or"][3]["user_id"])
        bal = {"paid": w["paid"], "promo": w["promo"], "total": w["paid"] + w["promo"], "email": q.lower().strip()}
    return {"entries": out, "wallet": bal}


class AdjustIn(BaseModel):
    email: str
    direction: Literal["credit", "debit"]
    fund: Literal["paid", "promo"]
    amount: int = Field(gt=0, le=10000000)
    reason: str = Field(min_length=5, max_length=300)
    client_request_id: str = Field(min_length=8, max_length=80)
    expiry_days: Optional[int] = Field(default=None, ge=1, le=3650)


@router.post("/admin/wallet/adjust")
async def admin_adjust(body: AdjustIn, admin: dict = Depends(admin_dep)):
    ident = body.email.lower().strip()
    if "@" not in ident:
        from server import normalize_phone
        try:
            ident = normalize_phone(ident)
        except ValueError:
            pass
    user = await db.users.find_one({"$or": [{"email": ident}, {"phone": ident}], "role": "customer"}, {"_id": 0})
    if not user:
        raise HTTPException(404, "Customer not found")
    idem = f"adj:{admin['id']}:{body.client_request_id}"
    desc = f"Admin adjustment: {body.reason}"
    if body.direction == "credit":
        extra = {"created_by": admin["id"]}
        if body.fund == "promo" and body.expiry_days:
            extra["expires_at"] = (utcnow() + timedelta(days=body.expiry_days)).isoformat()
        e = await post_entry(user["id"], "admin_adjustment_credit", body.fund, body.amount, idem, desc, "adjustment", "", "", extra)
        entries = [e] if e else []
    else:
        async with WalletLock(user["id"]):
            await sweep_expiry(user["id"])
            w = await compute_wallet(user["id"])
            if body.amount > w[body.fund]:
                raise HTTPException(402, "Adjustment would make the balance negative")
            e = await post_entry(user["id"], "admin_adjustment_debit", body.fund, body.amount, idem, desc, "adjustment", "", "", {"created_by": admin["id"]})
            entries = [e] if e else []
    await audit(admin, "wallet_adjust", user["email"], body.model_dump())
    return {"entries": [ledger_view(x) for x in entries], "duplicate": not entries}


class PaymentRefundIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300)


@router.post("/admin/payments/{pid}/refund")
async def admin_refund_topup(pid: str, body: PaymentRefundIn, admin: dict = Depends(admin_dep)):
    """Refund an unused top-up to the original payment method and reverse the related wallet credits."""
    pay = await db.payments.find_one({"id": pid}, {"_id": 0})
    if not pay or pay["status"] != "paid":
        raise HTTPException(409, "Only paid top-ups can be refunded")
    q = pay["quote"]
    async with WalletLock(pay["user_id"]):
        w = await compute_wallet(pay["user_id"])
        if w["paid"] < q["credit_amount"]:
            raise HTTPException(409, "Top-up credit has already been used; it can't be fully refunded")
        claimed = await db.payments.find_one_and_update({"id": pid, "status": "paid"}, {"$set": {"status": "refund_processing"}})
        if not claimed:
            raise HTTPException(409, "Refund already in progress")
        try:
            rf = await run_in_threadpool(rzp.payment.refund, pay["razorpay_payment_id"], {"amount": q["total_payable"], "notes": {"reason": body.reason}})
        except Exception as e:
            await db.payments.update_one({"id": pid}, {"$set": {"status": "paid"}})
            raise HTTPException(502, f"Razorpay refund failed: {e}")
        await post_entry(pay["user_id"], "topup_reversal", "paid", q["credit_amount"], f"payrefund:{pid}:paid", f"Top-up refunded: {body.reason}", "payment", pid, pay["ref"])
        lot = next((lot for lot in w["lots"] if lot["lot_id"] in (pay.get("ledger_ids") or [])), None)
        if lot:
            await post_entry(pay["user_id"], "cashback_reversal", "promo", lot["remaining"], f"payrefund:{pid}:promo", "Cashback reversed with top-up refund",
                             "payment", pid, pay["ref"], {"lot_id": lot["lot_id"]})
    await db.payments.update_one({"id": pid}, {"$set": {"status": "refunded", "updated_at": now_iso()},
                                 "$push": {"refunds": {"razorpay_refund_id": rf.get("id"), "amount": q["total_payable"], "reason": body.reason, "at": now_iso()}}})
    await audit(admin, "topup_refund", pay["ref"], {"reason": body.reason, "refund_id": rf.get("id")})
    return payment_view(await db.payments.find_one({"id": pid}, {"_id": 0}))


@router.get("/admin/audit")
async def admin_audit(_: dict = Depends(admin_dep)):
    return await db.audit_logs.find({}, {"_id": 0}).sort("created_at", -1).to_list(300)


async def finance_startup():
    await db.ledger.create_index("idem_key", unique=True)
    await db.ledger.create_index([("user_id", 1), ("created_at", 1)])
    await db.payments.create_index("id", unique=True)
    await db.payments.create_index([("user_id", 1), ("client_request_id", 1)], unique=True)
    await db.payments.create_index("razorpay_order_id")
    await db.webhook_events.create_index("event_id", unique=True)
    await db.bookings.create_index("id", unique=True)
    await db.bookings.create_index([("customer_id", 1), ("client_request_id", 1)], unique=True)
    await db.slot_locks.create_index([("expert_id", 1), ("unit_start", 1)], unique=True)
    await db.pack_redemptions.create_index([("pack_id", 1), ("user_id", 1)], unique=True)
    await db.wallet_locks.create_index("user_id", unique=True)
    await db.earnings.create_index("booking_id", unique=True, partialFilterExpression={"booking_id": {"$type": "string"}}, name="booking_id_partial")
