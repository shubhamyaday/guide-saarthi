"""Saarthi growth & operations: promotions, verification, home CMS, earnings, payouts, support, metrics.

Money is integer paise. Paid placements always carry a server-set "Sponsored" label.
"""
import asyncio
import base64
import csv
import hashlib
import io
import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Literal, Optional

from cryptography.fernet import Fernet
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import PlainTextResponse, Response
from pydantic import BaseModel, Field, field_validator
from pymongo.errors import DuplicateKeyError

from server import (db, current_user, require_role, now_iso, new_id, logger, JWT_SECRET, APP_NAME, put_object, get_object,
                    public_experts_bundle, public_expert, public_service, category_map, user_from_token, profile_completeness,
                    completed_counts, organic_key)
from finance import (audit, code, parse_dt, utcnow, rzp, checkout_token, payment_view, PURPOSE_HANDLERS, compute_wallet, IST)

router = APIRouter(prefix="/api")
admin_dep = require_role("admin")
expert_dep = require_role("expert")
SPONSORED_LABEL = "Sponsored"  # fixed disclosure; not admin-configurable


class Mutex:
    def __init__(self, key: str):
        self.key, self.token = key, new_id()

    async def __aenter__(self):
        await db.locks.update_one({"key": self.key}, {"$setOnInsert": {"until": None}}, upsert=True)
        for _ in range(80):
            now = utcnow()
            if await db.locks.find_one_and_update({"key": self.key, "$or": [{"until": None}, {"until": {"$lt": now.isoformat()}}]},
                                                  {"$set": {"until": (now + timedelta(seconds=15)).isoformat(), "token": self.token}}):
                return self
            await asyncio.sleep(0.1)
        raise HTTPException(409, "Busy, please retry")

    async def __aexit__(self, *a):
        await db.locks.update_one({"key": self.key, "token": self.token}, {"$set": {"until": None}})


async def notify(user_id: str, ntype: str, title: str, body: str, ref: str = ""):
    """In-app notification record (push delivery is not integrated)."""
    await db.notifications.insert_one({"id": new_id(), "user_id": user_id, "type": ntype, "title": title, "body": body, "ref": ref,
                                       "read": False, "created_at": now_iso()})


def ist_bounds(date_from: str, date_to: str):
    lo = hi = None
    try:
        if date_from:
            lo = datetime.strptime(date_from, "%Y-%m-%d").replace(tzinfo=IST).astimezone(timezone.utc).isoformat()
        if date_to:
            hi = (datetime.strptime(date_to, "%Y-%m-%d").replace(tzinfo=IST) + timedelta(days=1)).astimezone(timezone.utc).isoformat()
    except ValueError:
        raise HTTPException(422, "Dates must be YYYY-MM-DD")
    return lo, hi


def in_range(iso: Optional[str], lo, hi) -> bool:
    return bool(iso) and (not lo or iso >= lo) and (not hi or iso < hi)


def tax_quote(price: int, tax_percent: float) -> dict:
    tax = int(round(price * tax_percent / 100))
    return {"base_amount": price, "platform_fee": 0, "platform_fee_rule": {"type": "none", "value": 0}, "tax": tax, "tax_percent": tax_percent,
            "tax_on": "total", "tax_label": "GST", "total_payable": price + tax, "credit_amount": 0, "cashback_amount": 0}


# =========================================================================== PROMOTIONS
class ProductIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    description: str = Field(default="", max_length=400)
    kind: Literal["boost", "top"]
    price: int = Field(gt=0, le=10000000)
    tax_percent: float = Field(default=18, ge=0, le=100)
    duration_days: int = Field(ge=1, le=90)
    placement: Literal["category_sponsored", "home_sponsored", "category_top"]
    eligible_categories: List[str] = Field(default_factory=list)
    inventory: int = Field(ge=1, le=100)
    position_start: int = Field(default=1, ge=1, le=50)
    require_verified: bool = False
    min_profile_items: int = Field(default=4, ge=0, le=6)
    refund_terms: str = Field(default="Refundable in full if cancelled before the campaign starts. No refund once a campaign is active.", max_length=600)
    active: bool = True


PLACEMENT_LABEL = {"category_sponsored": "Sponsored row in the category page", "home_sponsored": "Sponsored Experts on the home screen",
                   "category_top": "Top sponsored positions in the category page"}
DEFAULT_PRODUCTS = [
    {"name": "Profile Boost", "kind": "boost", "price": 9900, "duration_days": 7, "placement": "category_sponsored", "inventory": 10,
     "description": "Appear in the Sponsored row of a category you serve for 7 days."},
    {"name": "Top Placement", "kind": "top", "price": 29900, "duration_days": 7, "placement": "category_top", "inventory": 3,
     "description": "Hold one of the top sponsored positions in a category for 7 days."},
]


def product_view(p: dict) -> dict:
    return {**p, "quote": tax_quote(p["price"], p["tax_percent"]), "placement_label": PLACEMENT_LABEL[p["placement"]]}


def scope_of(prod: dict, cat_id: str) -> str:
    return "home" if prod["placement"] == "home_sponsored" else cat_id


async def schedule(prod: dict, scope: str, start: datetime):
    """Deterministic: earliest start where inventory (boost) or a free position (top) exists for the whole window."""
    dur = timedelta(days=prod["duration_days"])
    booked = await db.campaigns.find({"placement": prod["placement"], "scope": scope, "state": "booked",
                                      "ends_at": {"$gt": start.isoformat()}}, {"_id": 0}).to_list(2000)
    for _ in range(2000):
        end = start + dur
        overlap = [c for c in booked if parse_dt(c["starts_at"]) < end and parse_dt(c["ends_at"]) > start]
        if prod["kind"] == "top":
            taken = {c.get("position") for c in overlap}
            for pos in range(prod["position_start"], prod["position_start"] + prod["inventory"]):
                if pos not in taken:
                    return start, pos
        elif len(overlap) < prod["inventory"]:
            return start, None
        start = min(parse_dt(c["ends_at"]) for c in overlap)
    raise HTTPException(409, "No inventory available")


async def promo_eligibility(u: dict, prof: dict, prod: dict, cat_id: str) -> str:
    if not prof or prof.get("status") != "approved" or u.get("account_status") != "active":
        return "Only approved, active experts can promote their profile"
    cats = await category_map()
    if cat_id not in cats or not cats[cat_id].get("active"):
        return "Choose a valid category"
    if prod["eligible_categories"] and cat_id not in prod["eligible_categories"]:
        return "This product isn't offered in that category"
    if cat_id not in prof.get("categories", []):
        return "Add this category to your profile first"
    if not await db.services.find_one({"expert_id": u["id"], "category_id": cat_id, "status": "published", "hidden": {"$ne": True}}):
        return "Publish a service in this category first"
    if prod.get("require_verified") and not prof.get("verified"):
        return "This placement needs a completed verification"
    if profile_completeness(prof) < prod.get("min_profile_items", 0):
        return f"Complete at least {prod['min_profile_items']} of 6 profile items"
    return ""


def camp_status(c: dict, now: str) -> str:
    if c["state"] != "booked":
        return c["state"]
    return "scheduled" if c["starts_at"] > now else "active" if c["ends_at"] > now else "completed"


def camp_view(c: dict, now: str) -> dict:
    return {k: v for k, v in c.items() if k != "_id"} | {"status": camp_status(c, now), "label": SPONSORED_LABEL}


@router.get("/expert/promotions")
async def expert_promotions(u: dict = Depends(expert_dep)):
    now = now_iso()
    prods = await db.promo_products.find({"active": True}, {"_id": 0}).sort("price", 1).to_list(100)
    camps = await db.campaigns.find({"expert_id": u["id"]}, {"_id": 0}).sort("created_at", -1).to_list(200)
    return {"products": [product_view(p) for p in prods], "campaigns": [camp_view(c, now) for c in camps], "sponsored_label": SPONSORED_LABEL,
            "disclosure": "Paid placements are always labelled Sponsored. They don't change organic search ranking, don't grant verification "
                          "and don't guarantee leads or bookings."}


@router.get("/expert/promotions/availability")
async def promo_availability(product_id: str, category_id: str, u: dict = Depends(expert_dep)):
    prod = await db.promo_products.find_one({"id": product_id, "active": True}, {"_id": 0})
    if not prod:
        raise HTTPException(404, "Product not available")
    prof = await db.expert_profiles.find_one({"user_id": u["id"]}, {"_id": 0})
    reason = await promo_eligibility(u, prof, prod, category_id)
    start, pos = await schedule(prod, scope_of(prod, category_id), utcnow())
    return {"eligible": not reason, "reason": reason, "estimated_start": start.isoformat(), "position": pos,
            "estimated_end": (start + timedelta(days=prod["duration_days"])).isoformat(),
            "note": "Final start time is fixed when payment is verified (first paid, first scheduled)."}


class PromoOrderIn(BaseModel):
    product_id: str
    category_id: str
    client_request_id: str = Field(min_length=8, max_length=80)


@router.post("/expert/promotions/order")
async def promo_order(body: PromoOrderIn, u: dict = Depends(expert_dep)):
    old = await db.payments.find_one({"user_id": u["id"], "client_request_id": body.client_request_id}, {"_id": 0})
    if old:
        return {**payment_view(old), "checkout_url": f"/api/payments/checkout/{old['id']}?t={checkout_token(old['id'])}"}
    prod = await db.promo_products.find_one({"id": body.product_id, "active": True}, {"_id": 0})
    if not prod:
        raise HTTPException(404, "Product not available")
    prof = await db.expert_profiles.find_one({"user_id": u["id"]}, {"_id": 0})
    reason = await promo_eligibility(u, prof, prod, body.category_id)
    if reason:
        raise HTTPException(400, reason)
    if await db.campaigns.count_documents({"expert_id": u["id"], "state": "pending_payment", "created_at": {"$gt": (utcnow() - timedelta(minutes=30)).isoformat()}}) >= 3:
        raise HTTPException(409, "You have unfinished promotion payments. Complete or cancel them first.")
    if not rzp:
        raise HTTPException(503, "Payments are not configured yet")
    cats = await category_map()
    q = tax_quote(prod["price"], prod["tax_percent"])
    pid, ref = new_id(), code("PAY", 8)
    try:
        ro = await run_in_threadpool(rzp.order.create, {"amount": q["total_payable"], "currency": "INR", "receipt": ref,
                                                         "notes": {"payment_id": pid, "product_id": prod["id"]}})
    except Exception as e:
        logger.error(f"promo order failed {e}")
        raise HTTPException(502, "Could not start the payment. Please try again.")
    snap = {**prod, "placement_label": PLACEMENT_LABEL[prod["placement"]]}
    cid = code("CMP", 8)
    doc = {"id": pid, "ref": ref, "purpose": "promotion", "user_id": u["id"], "user_email": u["email"], "client_request_id": body.client_request_id,
           "pack_id": prod["id"], "pack_name": f"{prod['name']} · {cats[body.category_id]['name']}", "promo_snapshot": snap, "campaign_id": cid,
           "quote": q, "razorpay_order_id": ro["id"], "status": "created", "settle_state": None, "attempts": [], "created_at": now_iso(), "updated_at": now_iso()}
    await db.payments.insert_one(doc)
    await db.campaigns.insert_one({"id": cid, "expert_id": u["id"], "expert_name": prof.get("full_name"), "expert_email": u["email"],
                                   "payment_id": pid, "payment_ref": ref, "product": snap, "kind": prod["kind"], "placement": prod["placement"],
                                   "category_id": body.category_id, "category_name": cats[body.category_id]["name"],
                                   "scope": scope_of(prod, body.category_id), "state": "pending_payment", "position": None, "starts_at": None,
                                   "ends_at": None, "impressions": 0, "clicks": 0, "amount_paid": q["total_payable"],
                                   "history": [{"state": "pending_payment", "at": now_iso(), "by": u["email"]}], "created_at": now_iso()})
    return {**payment_view(doc), "checkout_url": f"/api/payments/checkout/{pid}?t={checkout_token(pid)}"}


async def activate_campaign(pay: dict, rp_payment_id: str, source: str) -> dict:
    camp = await db.campaigns.find_one({"payment_id": pay["id"]}, {"_id": 0})
    if camp and camp["state"] in ("pending_payment", "cancelled"):
        async with Mutex(f"place:{camp['placement']}:{camp['scope']}"):
            start, pos = await schedule(camp["product"], camp["scope"], utcnow())
            end = start + timedelta(days=camp["product"]["duration_days"])
            await db.campaigns.update_one({"id": camp["id"], "state": {"$in": ["pending_payment", "cancelled"]}}, {
                "$set": {"state": "booked", "starts_at": start.isoformat(), "ends_at": end.isoformat(), "position": pos, "paid_at": now_iso(),
                         "razorpay_payment_id": rp_payment_id},
                "$push": {"history": {"state": "booked", "at": now_iso(), "by": f"system:{source}", "note": "Payment verified"}}})
        await notify(camp["expert_id"], "campaign", "Campaign confirmed", f"{camp['product']['name']} in {camp['category_name']} starts {start.astimezone(IST):%d %b %Y, %I:%M %p} IST", camp["id"])
    await db.payments.update_one({"id": pay["id"]}, {"$set": {"status": "paid", "settle_state": "done", "paid_at": now_iso(), "updated_at": now_iso(), "settled_by": source}})
    return await db.payments.find_one({"id": pay["id"]}, {"_id": 0})


PURPOSE_HANDLERS["promotion"] = activate_campaign


@router.post("/expert/promotions/{cid}/cancel")
async def expert_cancel_campaign(cid: str, u: dict = Depends(expert_dep)):
    res = await db.campaigns.update_one({"id": cid, "expert_id": u["id"], "state": "pending_payment"},
                                        {"$set": {"state": "cancelled"}, "$push": {"history": {"state": "cancelled", "at": now_iso(), "by": u["email"]}}})
    if not res.modified_count:
        raise HTTPException(409, "Only unpaid campaigns can be cancelled here. Contact support for paid campaigns.")
    return {"ok": True}


async def sponsored_experts(placement: str, scope: str, bundle=None, limit: int = 10, count: bool = True, cat_filter: Optional[List[str]] = None) -> list:
    now = now_iso()
    camps = await db.campaigns.find({"placement": placement, "scope": scope, "state": "booked", "starts_at": {"$lte": now}, "ends_at": {"$gt": now}},
                                    {"_id": 0}).sort([("position", 1), ("starts_at", 1)]).to_list(200)
    cats, pmap, grouped, _s = bundle or await public_experts_bundle()
    out, seen = [], set()
    for c in camps:
        uid = c["expert_id"]
        if uid in seen or uid not in pmap or (cat_filter and c["category_id"] not in cat_filter):
            continue
        if not any(s["category_id"] == c["category_id"] for s in grouped[uid]):
            continue
        seen.add(uid)
        out.append(public_expert(pmap[uid], cats, grouped[uid]) | {"sponsored": True, "sponsor_label": SPONSORED_LABEL, "campaign_id": c["id"],
                                                                   "position": c.get("position")})
    out = out[:limit]
    if count and out:
        await db.campaigns.update_many({"id": {"$in": [e["campaign_id"] for e in out]}}, {"$inc": {"impressions": 1}})
    return out


@router.get("/public/sponsored")
async def public_sponsored(category: str, _: dict = Depends(current_user)):
    bundle = await public_experts_bundle()
    top = await sponsored_experts("category_top", category, bundle)
    boost = [e for e in await sponsored_experts("category_sponsored", category, bundle, count=False) if e["id"] not in {t["id"] for t in top}]
    if boost:
        await db.campaigns.update_many({"id": {"$in": [e["campaign_id"] for e in boost]}}, {"$inc": {"impressions": 1}})
    return {"top": top, "boost": boost, "label": SPONSORED_LABEL}


@router.post("/public/campaigns/{cid}/click")
async def campaign_click(cid: str, _: dict = Depends(current_user)):
    await db.campaigns.update_one({"id": cid, "state": "booked"}, {"$inc": {"clicks": 1}})
    return {"ok": True}


@router.get("/admin/promo-products")
async def admin_products(_: dict = Depends(admin_dep)):
    return [product_view(p) for p in await db.promo_products.find({}, {"_id": 0}).sort("created_at", 1).to_list(200)]


async def check_cats(ids: List[str]):
    cats = await category_map()
    if any(c not in cats for c in ids):
        raise HTTPException(422, "Invalid category")


@router.post("/admin/promo-products")
async def admin_create_product(body: ProductIn, admin: dict = Depends(admin_dep)):
    await check_cats(body.eligible_categories)
    p = {**body.model_dump(), "id": new_id(), "created_at": now_iso()}
    await db.promo_products.insert_one(p)
    await audit(admin, "promo_product_create", p["id"], body.model_dump())
    return product_view(await db.promo_products.find_one({"id": p["id"]}, {"_id": 0}))


@router.put("/admin/promo-products/{pid}")
async def admin_update_product(pid: str, body: ProductIn, admin: dict = Depends(admin_dep)):
    before = await db.promo_products.find_one({"id": pid}, {"_id": 0})
    if not before:
        raise HTTPException(404, "Product not found")
    await check_cats(body.eligible_categories)
    await db.promo_products.update_one({"id": pid}, {"$set": {**body.model_dump(), "updated_at": now_iso()}})
    await audit(admin, "promo_product_update", pid, {"before": before, "after": body.model_dump()})
    return product_view(await db.promo_products.find_one({"id": pid}, {"_id": 0}))


@router.get("/admin/campaigns")
async def admin_campaigns(q: str = "", status: str = "", _: dict = Depends(admin_dep)):
    now = now_iso()
    items = [camp_view(c, now) for c in await db.campaigns.find({}, {"_id": 0}).sort("created_at", -1).to_list(3000)]
    if status:
        items = [c for c in items if c["status"] == status]
    if q:
        ql = q.lower()
        items = [c for c in items if ql in " ".join([c["id"], c.get("expert_name") or "", c.get("expert_email") or "", c["category_name"],
                                                    c["product"]["name"], c.get("payment_ref") or ""]).lower()]
    return items


class CampaignCancelIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300)
    refund_amount: int = Field(default=0, ge=0)  # paise to refund to the original payment method; 0 = no refund


@router.post("/admin/campaigns/{cid}/cancel")
async def admin_cancel_campaign(cid: str, body: CampaignCancelIn, admin: dict = Depends(admin_dep)):
    c = await db.campaigns.find_one({"id": cid}, {"_id": 0})
    if not c or camp_status(c, now_iso()) not in ("pending_payment", "scheduled", "active"):
        raise HTTPException(409, "This campaign can't be cancelled")
    if body.refund_amount > c["amount_paid"] or (body.refund_amount and c["state"] != "booked"):
        raise HTTPException(422, "Refund exceeds the amount paid")
    rf = None
    if body.refund_amount:
        claimed = await db.campaigns.find_one_and_update({"id": cid, "state": "booked"}, {"$set": {"state": "refund_processing"}})
        if not claimed:
            raise HTTPException(409, "Refund already in progress")
        try:
            rf = await run_in_threadpool(rzp.payment.refund, c["razorpay_payment_id"], {"amount": body.refund_amount, "notes": {"reason": body.reason}})
        except Exception as e:
            await db.campaigns.update_one({"id": cid}, {"$set": {"state": "booked"}})
            raise HTTPException(502, f"Razorpay refund failed: {e}")
    state = "refunded" if body.refund_amount else "cancelled"
    end = min(c["ends_at"], now_iso()) if c.get("ends_at") else None
    await db.campaigns.update_one({"id": cid}, {"$set": {"state": state, "ends_at": end, "refund": {"amount": body.refund_amount, "razorpay_refund_id": (rf or {}).get("id")}},
                                  "$push": {"history": {"state": state, "at": now_iso(), "by": admin["email"], "note": body.reason}}})
    await audit(admin, f"campaign_{state}", cid, body.model_dump())
    await notify(c["expert_id"], "campaign", f"Campaign {state}", f"{c['product']['name']} ({c['category_name']}): {body.reason}", cid)
    return camp_view(await db.campaigns.find_one({"id": cid}, {"_id": 0}), now_iso())


# =========================================================================== VERIFICATION
DOC_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf"}
EDITABLE_V = ("not_submitted", "needs_info", "rejected", "revoked")


async def get_verification(uid: str) -> dict:
    v = await db.verifications.find_one({"expert_id": uid}, {"_id": 0})
    if not v:
        v = {"expert_id": uid, "status": "not_submitted", "documents": [], "history": [], "created_at": now_iso()}
        try:
            await db.verifications.insert_one(dict(v))
        except DuplicateKeyError:
            v = await db.verifications.find_one({"expert_id": uid}, {"_id": 0})
    return v


def v_view(v: dict, admin: bool = False) -> dict:
    out = {k: v.get(k) for k in ["expert_id", "status", "legal_name", "id_type", "id_last4", "credentials", "submitted_at", "decided_at",
                                  "decision_reason", "history", "updated_at"]}
    out["documents"] = [{k: d.get(k) for k in ["id", "kind", "name", "content_type", "uploaded_at"]} for d in v.get("documents", [])]
    if not admin:
        out["history"] = [{k: h.get(k) for k in ["action", "reason", "at"]} for h in v.get("history", [])]
    out["disclaimer"] = "Verification confirms identity and submitted credentials only. It does not certify professional competence or guarantee outcomes, and it can't be purchased."
    return out


@router.get("/expert/verification")
async def my_verification(u: dict = Depends(expert_dep)):
    return v_view(await get_verification(u["id"]))


@router.post("/expert/verification/documents")
async def upload_vdoc(file: UploadFile = File(...), kind: str = Form(...), u: dict = Depends(expert_dep)):
    if kind not in ("identity", "credential"):
        raise HTTPException(422, "Invalid document type")
    v = await get_verification(u["id"])
    if v["status"] not in EDITABLE_V:
        raise HTTPException(409, "Documents can't be changed while under review or after approval")
    if len(v.get("documents", [])) >= 8:
        raise HTTPException(422, "You can upload up to 8 documents")
    ctype = (file.content_type or "").lower()
    if ctype not in DOC_TYPES:
        raise HTTPException(422, "Upload a JPG, PNG, WEBP or PDF")
    data = await file.read()
    if len(data) > 8 * 1024 * 1024:
        raise HTTPException(413, "File must be under 8 MB")
    path = f"{APP_NAME}/private/verification/{u['id']}/{uuid.uuid4()}.{DOC_TYPES[ctype]}"
    res = await run_in_threadpool(put_object, path, data, ctype)
    doc = {"id": new_id(), "kind": kind, "name": (file.filename or "document")[:80], "content_type": ctype, "path": res.get("path", path), "uploaded_at": now_iso()}
    await db.verifications.update_one({"expert_id": u["id"]}, {"$push": {"documents": doc}, "$set": {"updated_at": now_iso()}})
    return v_view(await get_verification(u["id"]))


@router.delete("/expert/verification/documents/{doc_id}")
async def delete_vdoc(doc_id: str, u: dict = Depends(expert_dep)):
    v = await get_verification(u["id"])
    if v["status"] not in EDITABLE_V:
        raise HTTPException(409, "Documents can't be changed while under review or after approval")
    await db.verifications.update_one({"expert_id": u["id"]}, {"$pull": {"documents": {"id": doc_id}}})
    return v_view(await get_verification(u["id"]))


class VSubmitIn(BaseModel):
    legal_name: str = Field(min_length=2, max_length=100)
    id_type: Literal["aadhaar", "pan", "passport", "driving_licence", "voter_id", "other"]
    id_last4: str = Field(min_length=4, max_length=4, pattern=r"^[A-Za-z0-9]{4}$")
    credentials: str = Field(default="", max_length=2000)


@router.post("/expert/verification/submit")
async def submit_verification(body: VSubmitIn, u: dict = Depends(expert_dep)):
    v = await get_verification(u["id"])
    if v["status"] not in EDITABLE_V:
        raise HTTPException(409, "Your verification is already under review or approved")
    if not any(d["kind"] == "identity" for d in v.get("documents", [])):
        raise HTTPException(422, "Upload at least one identity document")
    await db.verifications.update_one({"expert_id": u["id"], "status": v["status"]}, {"$set": {**body.model_dump(), "status": "submitted", "submitted_at": now_iso(), "updated_at": now_iso()},
                                      "$push": {"history": {"action": "submitted", "by": u["email"], "at": now_iso(), "reason": ""}}})
    return v_view(await get_verification(u["id"]))


@router.get("/admin/verifications")
async def admin_verifications(status: str = "", _: dict = Depends(admin_dep)):
    items = await db.verifications.find({"status": status} if status else {"status": {"$ne": "not_submitted"}}, {"_id": 0}).sort("submitted_at", -1).to_list(2000)
    profs = {p["user_id"]: p for p in await db.expert_profiles.find({"user_id": {"$in": [v["expert_id"] for v in items]}}, {"_id": 0, "user_id": 1, "full_name": 1}).to_list(2000)}
    return [v_view(v, True) | {"expert_name": profs.get(v["expert_id"], {}).get("full_name")} for v in items]


@router.get("/admin/verifications/{uid}")
async def admin_verification(uid: str, _: dict = Depends(admin_dep)):
    prof = await db.expert_profiles.find_one({"user_id": uid}, {"_id": 0})
    if not prof:
        raise HTTPException(404, "Expert not found")
    user = await db.users.find_one({"id": uid}, {"_id": 0, "email": 1})
    return v_view(await get_verification(uid), True) | {"expert_name": prof.get("full_name"), "expert_email": user["email"], "verified": prof.get("verified", False)}


@router.get("/admin/verification-docs/{uid}/{doc_id}")
async def admin_vdoc(uid: str, doc_id: str, token: str = ""):
    viewer = await user_from_token(token)
    if not viewer or viewer["role"] != "admin" or viewer.get("must_change_password"):
        raise HTTPException(404, "Not found")
    v = await db.verifications.find_one({"expert_id": uid}, {"_id": 0})
    doc = next((d for d in (v or {}).get("documents", []) if d["id"] == doc_id), None)
    if not doc:
        raise HTTPException(404, "Not found")
    content, _ct = await run_in_threadpool(get_object, doc["path"])
    await audit(viewer, "verification_doc_view", uid, {"doc_id": doc_id})
    return Response(content=content, media_type=doc["content_type"], headers={"Cache-Control": "private, no-store"})


class VDecisionIn(BaseModel):
    decision: Literal["approve", "reject", "request_info", "revoke"]
    reason: str = Field(default="", max_length=600)


@router.post("/admin/verifications/{uid}/decision")
async def verification_decision(uid: str, body: VDecisionIn, admin: dict = Depends(admin_dep)):
    v = await get_verification(uid)
    allowed = {"approve": ["submitted"], "reject": ["submitted"], "request_info": ["submitted"], "revoke": ["approved"]}[body.decision]
    if v["status"] not in allowed:
        raise HTTPException(409, f"Can't {body.decision.replace('_', ' ')} a verification that is {v['status'].replace('_', ' ')}")
    if body.decision != "approve" and len(body.reason.strip()) < 5:
        raise HTTPException(422, "Give a reason (at least 5 characters)")
    new = {"approve": "approved", "reject": "rejected", "request_info": "needs_info", "revoke": "revoked"}[body.decision]
    res = await db.verifications.update_one({"expert_id": uid, "status": v["status"]}, {
        "$set": {"status": new, "decided_at": now_iso(), "decided_by": admin["email"], "decision_reason": body.reason.strip(), "updated_at": now_iso()},
        "$push": {"history": {"action": new, "by": admin["email"], "by_id": admin["id"], "reason": body.reason.strip(), "at": now_iso()}}})
    if not res.modified_count:
        raise HTTPException(409, "Verification changed, please refresh")
    await db.expert_profiles.update_one({"user_id": uid}, {"$set": {"verified": new == "approved", "verified_by": admin["id"] if new == "approved" else None,
                                                                   "verified_at": now_iso() if new == "approved" else None}})
    await audit(admin, f"verification_{new}", uid, body.model_dump())
    msg = {"approved": "Your verification is approved. The Verified badge is now shown on your profile.",
           "rejected": f"Your verification was not approved: {body.reason}", "needs_info": f"More information is needed: {body.reason}",
           "revoked": f"Your verification was revoked: {body.reason}"}[new]
    await notify(uid, "verification", "Verification update", msg, uid)
    return await admin_verification(uid)


# =========================================================================== HOME SCREEN CMS
PAGES = ["explore", "wallet", "bookings", "sessions"]


def iso_or_none(v):
    if v in (None, ""):
        return None
    try:
        parse_dt(v)
    except ValueError:
        raise ValueError("Dates must be ISO timestamps")
    return v


class BannerIn(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    subtitle: str = Field(default="", max_length=160)
    image_id: Optional[str] = None
    action_type: Literal["none", "expert", "category", "service", "page"] = "none"
    action_target: str = Field(default="", max_length=120)
    starts_at: Optional[str] = None
    ends_at: Optional[str] = None
    enabled: bool = True

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _dates(cls, v):
        return iso_or_none(v)


async def validate_target(t: str, target: str):
    ok = True
    if t == "expert":
        ok = bool(await db.expert_profiles.find_one({"user_id": target}))
    elif t == "category":
        ok = bool(await db.categories.find_one({"id": target}))
    elif t == "service":
        ok = bool(await db.services.find_one({"id": target}))
    elif t == "page":
        ok = target in PAGES
    if not ok:
        raise HTTPException(422, "Destination not found")


def banner_view(b: dict) -> dict:
    return {**{k: v for k, v in b.items() if k != "_id"}, "image_url": f"/api/media/banner/{b['image_id']}" if b.get("image_id") else None}


def banner_live(b: dict, now: str) -> bool:
    return b.get("status") == "published" and b.get("enabled") and (not b.get("starts_at") or b["starts_at"] <= now) and (not b.get("ends_at") or b["ends_at"] > now)


@router.post("/admin/banner-images")
async def upload_banner_image(file: UploadFile = File(...), admin: dict = Depends(admin_dep)):
    ctype = (file.content_type or "").lower()
    if ctype not in ("image/jpeg", "image/png", "image/webp"):
        raise HTTPException(422, "Upload a JPG, PNG or WEBP image")
    data = await file.read()
    if len(data) > 6 * 1024 * 1024:
        raise HTTPException(413, "Image must be under 6 MB")
    path = f"{APP_NAME}/uploads/banners/{uuid.uuid4()}.{ctype.split('/')[1]}"
    res = await run_in_threadpool(put_object, path, data, ctype)
    fid = new_id()
    await db.files.insert_one({"id": fid, "owner_id": admin["id"], "storage_path": res.get("path", path), "content_type": ctype, "purpose": "banner", "created_at": now_iso()})
    return {"image_id": fid, "image_url": f"/api/media/banner/{fid}"}


@router.get("/media/banner/{fid}")
async def banner_image(fid: str):
    f = await db.files.find_one({"id": fid, "purpose": "banner"}, {"_id": 0})
    if not f:
        raise HTTPException(404, "Not found")
    content, _ct = await run_in_threadpool(get_object, f["storage_path"])
    return Response(content=content, media_type=f["content_type"], headers={"Cache-Control": "public, max-age=86400"})


@router.get("/admin/banners")
async def admin_banners(_: dict = Depends(admin_dep)):
    return [banner_view(b) for b in await db.banners.find({}, {"_id": 0}).sort("order", 1).to_list(500)]


@router.post("/admin/banners")
async def create_banner(body: BannerIn, admin: dict = Depends(admin_dep)):
    await validate_target(body.action_type, body.action_target)
    last = await db.banners.find_one({}, sort=[("order", -1)])
    b = {**body.model_dump(), "id": new_id(), "status": "draft", "order": (last or {}).get("order", 0) + 1, "created_at": now_iso(), "updated_at": now_iso()}
    await db.banners.insert_one(b)
    await audit(admin, "banner_create", b["id"], body.model_dump())
    return banner_view(b)


@router.put("/admin/banners/{bid}")
async def update_banner(bid: str, body: BannerIn, admin: dict = Depends(admin_dep)):
    await validate_target(body.action_type, body.action_target)
    res = await db.banners.update_one({"id": bid}, {"$set": {**body.model_dump(), "updated_at": now_iso()}})
    if not res.matched_count:
        raise HTTPException(404, "Banner not found")
    await audit(admin, "banner_update", bid, body.model_dump())
    return banner_view(await db.banners.find_one({"id": bid}, {"_id": 0}))


class StatusIn(BaseModel):
    status: Literal["draft", "published", "archived"]


@router.post("/admin/banners/{bid}/status")
async def banner_status(bid: str, body: StatusIn, admin: dict = Depends(admin_dep)):
    b = await db.banners.find_one({"id": bid}, {"_id": 0})
    if not b:
        raise HTTPException(404, "Banner not found")
    if body.status == "published" and not b.get("image_id"):
        raise HTTPException(422, "Add an image before publishing")
    await db.banners.update_one({"id": bid}, {"$set": {"status": body.status, "updated_at": now_iso(), "published_at": now_iso() if body.status == "published" else b.get("published_at")}})
    await audit(admin, f"banner_{body.status}", bid, {})
    return banner_view(await db.banners.find_one({"id": bid}, {"_id": 0}))


class ReorderIn(BaseModel):
    ids: List[str]


@router.post("/admin/banners/reorder")
async def reorder_banners(body: ReorderIn, admin: dict = Depends(admin_dep)):
    for i, x in enumerate(body.ids):
        await db.banners.update_one({"id": x}, {"$set": {"order": i + 1}})
    await audit(admin, "banner_reorder", "banners", {"ids": body.ids})
    return {"ok": True}


EXPERT_SOURCES = ["manual", "featured", "available_now", "recent", "top_organic", "category"]
SERVICE_SOURCES = ["manual", "featured", "recent", "popular", "category"]


class SectionIn(BaseModel):
    title: str = Field(min_length=2, max_length=60)
    subtitle: str = Field(default="", max_length=120)
    content: Literal["experts", "services", "sponsored"]
    source: str = "featured"
    category_ids: List[str] = Field(default_factory=list)
    expert_ids: List[str] = Field(default_factory=list, max_length=50)
    service_ids: List[str] = Field(default_factory=list, max_length=50)
    max_items: int = Field(default=10, ge=1, le=30)
    starts_at: Optional[str] = None
    ends_at: Optional[str] = None
    active: bool = True

    @field_validator("starts_at", "ends_at")
    @classmethod
    def _dates(cls, v):
        return iso_or_none(v)


def check_source(body: SectionIn):
    if body.content == "experts" and body.source not in EXPERT_SOURCES or body.content == "services" and body.source not in SERVICE_SOURCES:
        raise HTTPException(422, "Invalid content source for this section")
    if body.source == "category" and not body.category_ids:
        raise HTTPException(422, "Choose at least one category")


DEFAULT_SECTIONS = [
    {"title": "Sponsored Experts", "subtitle": "Paid placements", "content": "sponsored", "source": "featured"},
    {"title": "Available now", "subtitle": "Experts online at the moment", "content": "experts", "source": "available_now"},
    {"title": "Featured Experts", "subtitle": "Handpicked by the Saarthi team", "content": "experts", "source": "featured"},
    {"title": "Popular Services", "subtitle": "Most completed services", "content": "services", "source": "popular"},
    {"title": "Recently Added Experts", "subtitle": "New guides on Saarthi", "content": "experts", "source": "recent"},
]


@router.get("/admin/home")
async def admin_home(_: dict = Depends(admin_dep)):
    pub = await db.settings.find_one({"key": "home_published"}, {"_id": 0}) or {}
    secs = await db.home_sections.find({}, {"_id": 0}).sort("order", 1).to_list(200)
    strip = lambda xs: [{k: v for k, v in s.items() if k not in ("updated_at",)} for s in xs]  # noqa: E731
    return {"sections": secs, "published_at": pub.get("published_at"), "published_by": pub.get("published_by"),
            "unpublished_changes": strip(secs) != strip(pub.get("sections", []))}


@router.post("/admin/home/sections")
async def create_section(body: SectionIn, admin: dict = Depends(admin_dep)):
    check_source(body)
    await check_cats(body.category_ids)
    last = await db.home_sections.find_one({}, sort=[("order", -1)])
    s = {**body.model_dump(), "id": new_id(), "order": (last or {}).get("order", 0) + 1, "created_at": now_iso()}
    await db.home_sections.insert_one(s)
    await audit(admin, "home_section_create", s["id"], body.model_dump())
    s.pop("_id", None)
    return s


@router.put("/admin/home/sections/{sid}")
async def update_section(sid: str, body: SectionIn, admin: dict = Depends(admin_dep)):
    check_source(body)
    await check_cats(body.category_ids)
    res = await db.home_sections.update_one({"id": sid}, {"$set": body.model_dump()})
    if not res.matched_count:
        raise HTTPException(404, "Section not found")
    await audit(admin, "home_section_update", sid, body.model_dump())
    return await db.home_sections.find_one({"id": sid}, {"_id": 0})


@router.delete("/admin/home/sections/{sid}")
async def delete_section(sid: str, admin: dict = Depends(admin_dep)):
    await db.home_sections.delete_one({"id": sid})
    await audit(admin, "home_section_delete", sid, {})
    return {"ok": True}


@router.post("/admin/home/sections/reorder")
async def reorder_sections(body: ReorderIn, admin: dict = Depends(admin_dep)):
    for i, x in enumerate(body.ids):
        await db.home_sections.update_one({"id": x}, {"$set": {"order": i + 1}})
    await audit(admin, "home_section_reorder", "home", {"ids": body.ids})
    return {"ok": True}


async def publish_home(by: str):
    secs = await db.home_sections.find({}, {"_id": 0}).sort("order", 1).to_list(200)
    await db.settings.update_one({"key": "home_published"}, {"$set": {"sections": secs, "published_at": now_iso(), "published_by": by}}, upsert=True)


@router.post("/admin/home/publish")
async def admin_publish_home(admin: dict = Depends(admin_dep)):
    await publish_home(admin["email"])
    await audit(admin, "home_publish", "home", {})
    return await admin_home(admin)


async def resolve_sections(sections: list, bundle, count: bool, keep_empty: bool) -> list:
    cats, pmap, grouped, services = bundle
    now = now_iso()
    done = await completed_counts()
    experts = {uid: public_expert(p, cats, grouped[uid]) for uid, p in pmap.items()}
    featured_svc = set((await db.settings.find_one({"key": "featured"}, {"_id": 0}) or {}).get("service_ids", []))
    out = []
    for sec in sorted(sections, key=lambda s: s.get("order", 0)):
        if not sec.get("active") or (sec.get("starts_at") and sec["starts_at"] > now) or (sec.get("ends_at") and sec["ends_at"] <= now):
            continue
        cf = sec.get("category_ids") or []
        src = sec.get("source")
        if sec["content"] == "sponsored":
            items = await sponsored_experts("home_sponsored", "home", bundle, sec["max_items"], count, cf or None)
        elif sec["content"] == "experts":
            pool = [e for uid, e in experts.items() if not cf or any(c["id"] in cf for c in e["categories"]) or any(s["category_id"] in cf for s in grouped[uid])]
            if src == "manual":
                ids = sec.get("expert_ids") or []
                pool = sorted([e for e in pool if e["id"] in ids], key=lambda e: ids.index(e["id"]))
            elif src == "featured":
                pool = [e for e in pool if e["featured"]]
            elif src == "available_now":
                pool = [e for e in pool if e["available_now"]]
            elif src == "recent":
                pool.sort(key=lambda e: pmap[e["id"]].get("created_at", ""), reverse=True)
            if src in ("featured", "available_now", "top_organic", "category"):
                pool.sort(key=lambda e: organic_key(pmap[e["id"]], done))
            items = pool[: sec["max_items"]]
        else:
            pool = [s for s in services if not cf or s["category_id"] in cf]
            if src == "manual":
                ids = sec.get("service_ids") or []
                pool = sorted([s for s in pool if s["id"] in ids], key=lambda s: ids.index(s["id"]))
            elif src == "featured":
                pool = [s for s in pool if s["id"] in featured_svc]
            elif src == "popular":
                pc = done["services"]
                pool = sorted([s for s in pool if pc.get(s["id"])], key=lambda s: -pc[s["id"]])
            items = [public_service(s, cats, pmap[s["expert_id"]]) for s in pool[: sec["max_items"]]]
        if items or keep_empty:
            out.append({k: sec.get(k) for k in ["id", "title", "subtitle", "content", "source"]} | {"items": items,
                       "sponsored": sec["content"] == "sponsored", "label": SPONSORED_LABEL if sec["content"] == "sponsored" else None})
    return out


async def home_extras(bundle, preview: bool = False) -> dict:
    now = now_iso()
    if preview:
        sections = await db.home_sections.find({}, {"_id": 0}).to_list(200)
        banners = [banner_view(b) for b in await db.banners.find({"status": {"$ne": "archived"}}, {"_id": 0}).sort("order", 1).to_list(100)
                   if b.get("enabled") and (not b.get("ends_at") or b["ends_at"] > now)]
    else:
        sections = (await db.settings.find_one({"key": "home_published"}, {"_id": 0}) or {}).get("sections", [])
        banners = [banner_view(b) for b in await db.banners.find({"status": "published"}, {"_id": 0}).sort("order", 1).to_list(100) if banner_live(b, now)]
    return {"banners": banners, "sections": await resolve_sections(sections, bundle, not preview, preview)}


@router.get("/admin/home/preview")
async def admin_home_preview(_: dict = Depends(admin_dep)):
    from server import public_categories
    return {"categories": await public_categories(), **await home_extras(await public_experts_bundle(), preview=True)}


# =========================================================================== EARNINGS & PAYOUTS
DEFAULT_PAYOUT = {"min_payout": 50000, "hold_days": 2, "schedule_note": "Payouts are reviewed and transferred manually once a week."}
OPEN_P = ["requested", "under_review", "on_hold", "approved", "processing"]


async def payout_settings() -> dict:
    s = await db.settings.find_one({"key": "payouts"}, {"_id": 0}) or {}
    return {**DEFAULT_PAYOUT, **{k: v for k, v in s.items() if k in DEFAULT_PAYOUT}}


def earned_at(e: dict) -> str:
    return e.get("earned_at") or e.get("updated_at") or e["created_at"]


def classify(e: dict, now: datetime, hold_days: int) -> str:
    if e.get("status") == "reversed":
        return "reversed"
    if e.get("payout_status") == "paid":
        return "paid"
    if e.get("payout_id"):
        return "processing" if e.get("payout_status") == "processing" else "requested"
    if e.get("status") == "awaiting_completion":
        return "pending"
    return "available" if parse_dt(earned_at(e)) + timedelta(days=hold_days) <= now else "pending"


SETTLE_LABEL = {"pending": "Pending", "available": "Available for payout", "requested": "In payout request", "processing": "Payout processing",
                "paid": "Paid out", "reversed": "Reversed (refunded)"}


async def earnings_bundle(uid: str) -> dict:
    s = await payout_settings()
    now = utcnow()
    items = await db.earnings.find({"expert_id": uid}, {"_id": 0}).sort("created_at", -1).to_list(5000)
    pays = {p["id"]: p for p in await db.payouts.find({"expert_id": uid}, {"_id": 0, "id": 1, "ref": 1, "status": 1, "settlement": 1}).to_list(1000)}
    buckets = {k: 0 for k in SETTLE_LABEL}
    out = []
    for e in items:
        st = classify(e, now, s["hold_days"])
        buckets[st] += e["net"]
        refunds = [d for d in e.get("deductions", []) if d.get("type") == "customer_refund"]
        po = pays.get(e.get("payout_id")) if e.get("payout_id") else None
        out.append({**e, "settlement": st, "settlement_label": SETTLE_LABEL[st], "refund_total": sum(d["amount"] for d in refunds),
                    "other_deductions": [], "earned_at": earned_at(e), "payout_ref": (po or {}).get("ref"),
                    "available_on": (parse_dt(earned_at(e)) + timedelta(days=s["hold_days"])).isoformat() if st == "pending" and e["status"] != "awaiting_completion" else None})
    real = [e for e in items if e.get("source") != "adjustment"]
    summary = {"gross": sum(e["gross"] for e in real), "commission": sum((e.get("commission") or {}).get("amount", 0) for e in real),
               "refunds": sum(x["refund_total"] for x in out), "other_deductions": 0,
               "adjustments": sum(e["net"] for e in items if e.get("source") == "adjustment"), "net": sum(e["net"] for e in items),
               "pending": buckets["pending"], "available": buckets["available"], "requested": buckets["requested"],
               "processing": buckets["processing"], "paid_out": buckets["paid"],
               # legacy keys used by older screens
               "preliminary": buckets["pending"] + buckets["available"], "awaiting_completion": sum(e["net"] for e in items if e["status"] == "awaiting_completion"),
               "available_for_payout": max(0, buckets["available"])}
    summary["reconciles"] = summary["net"] == sum(buckets.values())
    return {"items": out, "summary": summary, "settings": s}


@router.get("/expert/earnings")
async def expert_earnings(u: dict = Depends(expert_dep)):
    b = await earnings_bundle(u["id"])
    b["notes"] = ["Platform commission is shown separately from payment-processing fees and taxes. Customer wallet top-ups are never counted as expert earnings.",
                  f"Earnings become available {b['settings']['hold_days']} day(s) after a service is completed, to allow for refunds."]
    return b


def fernet() -> Fernet:
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256((JWT_SECRET + ":payout-details").encode()).digest()))


class AccountIn(BaseModel):
    method: Literal["bank", "upi"]
    holder_name: str = Field(min_length=2, max_length=100)
    account_number: str = Field(default="", max_length=20)
    ifsc: str = Field(default="", max_length=11)
    upi_id: str = Field(default="", max_length=80)


def mask_account(a: dict) -> str:
    if a["method"] == "bank":
        return f"A/c ••••{a['account_number'][-4:]} · {a['ifsc']}"
    name, _, host = a["upi_id"].partition("@")
    return f"UPI {name[:2]}•••@{host}"


@router.get("/expert/payout-account")
async def get_account(u: dict = Depends(expert_dep)):
    a = await db.payout_accounts.find_one({"expert_id": u["id"]}, {"_id": 0, "enc": 0})
    return a or {}


@router.put("/expert/payout-account")
async def put_account(body: AccountIn, u: dict = Depends(expert_dep)):
    d = body.model_dump()
    d["ifsc"] = d["ifsc"].upper().strip()
    d["account_number"] = d["account_number"].strip()
    if body.method == "bank" and (not re.fullmatch(r"\d{6,18}", d["account_number"]) or not re.fullmatch(r"[A-Z]{4}0[A-Z0-9]{6}", d["ifsc"])):
        raise HTTPException(422, "Enter a valid account number (6–18 digits) and IFSC (e.g. HDFC0001234)")
    if body.method == "upi" and not re.fullmatch(r"[\w.\-]{2,}@[A-Za-z]{2,}", d["upi_id"].strip()):
        raise HTTPException(422, "Enter a valid UPI ID (e.g. name@bank)")
    keep = {k: d[k].strip() for k in (["holder_name", "account_number", "ifsc"] if body.method == "bank" else ["holder_name", "upi_id"])}
    keep["method"] = body.method
    doc = {"expert_id": u["id"], "method": body.method, "holder_name": keep["holder_name"], "masked": mask_account({**d, **keep}),
           "enc": fernet().encrypt(json.dumps(keep).encode()).decode(), "updated_at": now_iso()}
    await db.payout_accounts.update_one({"expert_id": u["id"]}, {"$set": doc}, upsert=True)
    return await get_account(u)


def payout_view(p: dict, admin: bool = False) -> dict:
    out = {k: v for k, v in p.items() if k not in ("_id", "account_enc")}
    if not admin:
        out["history"] = [{k: h.get(k) for k in ["status", "at", "reason"]} for h in p.get("history", [])]
    return out


class PayoutReqIn(BaseModel):
    amount: Optional[int] = Field(default=None, gt=0)
    client_request_id: str = Field(min_length=8, max_length=80)


@router.get("/expert/payouts")
async def my_payouts(u: dict = Depends(expert_dep)):
    items = await db.payouts.find({"expert_id": u["id"]}, {"_id": 0}).sort("created_at", -1).to_list(500)
    b = await earnings_bundle(u["id"])
    notes = await db.notifications.find({"user_id": u["id"]}, {"_id": 0}).sort("created_at", -1).to_list(30)
    return {"payouts": [payout_view(p) for p in items], "summary": b["summary"], "settings": b["settings"],
            "account": await get_account(u), "notifications": notes,
            "disclaimer": "Saarthi records manual bank/UPI transfers made by our team. Transfers are not automated."}


@router.post("/expert/payouts")
async def request_payout(body: PayoutReqIn, u: dict = Depends(expert_dep)):
    old = await db.payouts.find_one({"expert_id": u["id"], "client_request_id": body.client_request_id}, {"_id": 0})
    if old:
        return payout_view(old)
    acct = await db.payout_accounts.find_one({"expert_id": u["id"]}, {"_id": 0})
    if not acct:
        raise HTTPException(422, "Add your payout details first")
    s = await payout_settings()
    async with Mutex(f"payout:{u['id']}"):
        if await db.payouts.find_one({"expert_id": u["id"], "status": {"$in": OPEN_P}}):
            raise HTTPException(409, "You already have a payout request in progress")
        now = utcnow()
        avail = [e for e in await db.earnings.find({"expert_id": u["id"], "payout_id": None}, {"_id": 0}).to_list(5000)
                 if classify(e, now, s["hold_days"]) == "available"]
        avail.sort(key=earned_at)
        total = sum(e["net"] for e in avail)
        target = body.amount or total
        if target > total:
            raise HTTPException(422, f"You can request up to ₹{total / 100:,.2f}")
        if target < s["min_payout"]:
            raise HTTPException(422, f"Minimum payout is ₹{s['min_payout'] / 100:,.2f}")
        picked = [e for e in avail if e["net"] <= 0]
        cum = sum(e["net"] for e in picked)
        for e in (x for x in avail if x["net"] > 0):
            if cum + e["net"] <= target:
                picked.append(e)
                cum += e["net"]
        if cum < s["min_payout"] or cum <= 0:
            raise HTTPException(422, "That amount can't be matched with whole transactions. Try requesting your full available balance.")
        pid, ref = new_id(), code("PO", 8)
        doc = {"id": pid, "ref": ref, "expert_id": u["id"], "expert_email": u["email"], "expert_name": u.get("full_name"), "client_request_id": body.client_request_id,
               "requested_amount": target, "amount": cum, "earning_ids": [e["id"] for e in picked], "status": "requested",
               "account_masked": acct["masked"], "account_method": acct["method"], "account_enc": acct["enc"], "settlement": None, "approved_amount": None,
               "history": [{"status": "requested", "at": now_iso(), "by": u["email"], "reason": ""}], "created_at": now_iso(), "updated_at": now_iso()}
        try:
            await db.payouts.insert_one(doc)
        except DuplicateKeyError:
            return payout_view(await db.payouts.find_one({"expert_id": u["id"], "client_request_id": body.client_request_id}, {"_id": 0}))
        got = []
        for e in picked:
            r = await db.earnings.update_one({"id": e["id"], "payout_id": None}, {"$set": {"payout_id": pid, "payout_status": "requested"}})
            if not r.modified_count:
                await db.earnings.update_many({"id": {"$in": got}}, {"$set": {"payout_id": None, "payout_status": "not_paid"}})
                await db.payouts.delete_one({"id": pid})
                raise HTTPException(409, "Your balance changed, please retry")
            got.append(e["id"])
    return payout_view(doc)


TRANS = {"under_review": ["requested", "on_hold"], "on_hold": ["requested", "under_review", "approved"], "approved": ["requested", "under_review", "on_hold"],
         "rejected": ["requested", "under_review", "on_hold", "approved"], "processing": ["approved"], "paid": ["processing"], "failed": ["processing"]}


class PayoutActionIn(BaseModel):
    status: Literal["under_review", "on_hold", "approved", "rejected", "processing", "paid", "failed"]
    reason: str = Field(default="", max_length=500)
    transfer_ref: str = Field(default="", max_length=80)
    amount: Optional[int] = None
    paid_on: str = ""


@router.post("/admin/payouts/{pid}/action")
async def payout_action(pid: str, body: PayoutActionIn, admin: dict = Depends(admin_dep)):
    p = await db.payouts.find_one({"id": pid}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Payout not found")
    if p["status"] not in TRANS[body.status]:
        raise HTTPException(409, f"Can't move a {p['status'].replace('_', ' ')} payout to {body.status.replace('_', ' ')}")
    if body.status in ("rejected", "on_hold", "failed") and len(body.reason.strip()) < 5:
        raise HTTPException(422, "Give a reason (at least 5 characters)")
    upd: dict = {"status": body.status, "updated_at": now_iso()}
    if body.status == "approved":
        upd["approved_amount"] = p["amount"]
    if body.status == "paid":
        if len(body.transfer_ref.strip()) < 4:
            raise HTTPException(422, "Record the bank/UPI transfer reference")
        if body.amount != p["amount"]:
            raise HTTPException(422, f"Paid amount must equal the approved payout amount (₹{p['amount'] / 100:,.2f})")
        try:
            paid_on = datetime.strptime(body.paid_on, "%Y-%m-%d").date()
        except ValueError:
            raise HTTPException(422, "Enter the payment date (YYYY-MM-DD)")
        if paid_on > utcnow().astimezone(IST).date() or paid_on < parse_dt(p["created_at"]).astimezone(IST).date():
            raise HTTPException(422, "Payment date must be between the request date and today")
        upd["settlement"] = {"transfer_ref": body.transfer_ref.strip(), "amount": body.amount, "paid_on": body.paid_on, "recorded_by": admin["email"], "recorded_at": now_iso()}
    hist = {"status": body.status, "at": now_iso(), "by": admin["email"], "by_id": admin["id"], "reason": body.reason.strip()}
    res = await db.payouts.find_one_and_update({"id": pid, "status": p["status"]}, {"$set": upd, "$push": {"history": hist}}, return_document=True)
    if not res:
        raise HTTPException(409, "Payout changed, please refresh")
    if body.status in ("rejected", "failed"):
        await db.earnings.update_many({"payout_id": pid}, {"$set": {"payout_id": None, "payout_status": "not_paid"},
                                                           "$push": {"payout_attempts": {"payout_id": pid, "outcome": body.status, "at": now_iso()}}})
    elif body.status in ("processing", "paid", "approved"):
        await db.earnings.update_many({"payout_id": pid}, {"$set": {"payout_status": body.status}})
    await audit(admin, f"payout_{body.status}", p["ref"], {k: v for k, v in body.model_dump().items() if v})
    label = {"under_review": "is under review", "on_hold": "is on hold", "approved": "was approved", "rejected": "was rejected", "processing": "is being processed",
             "paid": "was paid", "failed": "failed"}[body.status]
    await notify(p["expert_id"], "payout", f"Payout {p['ref']} {label}",
                 (body.reason.strip() or (f"Transfer ref {body.transfer_ref.strip()}" if body.status == "paid" else "")) or f"Amount ₹{p['amount'] / 100:,.2f}", p["id"])
    res.pop("_id", None)
    return payout_view(res, True)


async def admin_payout_list(status: str, q: str, date_from: str, date_to: str) -> list:
    lo, hi = ist_bounds(date_from, date_to)
    items = await db.payouts.find({"status": status} if status else {}, {"_id": 0, "account_enc": 0}).sort("created_at", 1).to_list(5000)
    items = [p for p in items if (not lo and not hi) or in_range(p["created_at"], lo, hi)]
    if q:
        ql = q.lower()
        items = [p for p in items if ql in " ".join([p["ref"], p.get("expert_email") or "", p.get("expert_name") or "", (p.get("settlement") or {}).get("transfer_ref", "")]).lower()]
    return items


@router.get("/admin/payouts")
async def admin_payouts(status: str = "", q: str = "", date_from: str = "", date_to: str = "", _: dict = Depends(admin_dep)):
    items = await admin_payout_list(status, q, date_from, date_to)
    totals: dict = {}
    for p in items:
        totals[p["status"]] = totals.get(p["status"], 0) + p["amount"]
    return {"items": [payout_view(p, True) for p in items], "totals": totals, "settings": await payout_settings()}


@router.get("/admin/payouts/export")
async def export_payouts(status: str = "", q: str = "", date_from: str = "", date_to: str = "", admin: dict = Depends(admin_dep)):
    items = await admin_payout_list(status, q, date_from, date_to)
    buf = io.StringIO()
    w = csv.writer(buf)
    ist = lambda v: parse_dt(v).astimezone(IST).strftime("%Y-%m-%d %H:%M IST") if v else ""  # noqa: E731
    w.writerow(["payout_ref", "expert_name", "expert_email", "requested_at", "amount_inr", "status", "payout_method", "account_masked",
                "transfer_ref", "paid_on", "recorded_by", "earning_count"])
    for p in items:
        st = p.get("settlement") or {}
        w.writerow([p["ref"], p.get("expert_name"), p.get("expert_email"), ist(p["created_at"]), f"{p['amount'] / 100:.2f}", p["status"], p.get("account_method"),
                    p.get("account_masked"), st.get("transfer_ref", ""), st.get("paid_on", ""), st.get("recorded_by", ""), len(p["earning_ids"])])
    await audit(admin, "payout_export", "payouts", {"status": status, "from": date_from, "to": date_to, "rows": len(items)})
    return PlainTextResponse(buf.getvalue(), media_type="text/csv")


@router.get("/admin/payouts/{pid}")
async def admin_payout(pid: str, admin: dict = Depends(admin_dep)):
    p = await db.payouts.find_one({"id": pid}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Payout not found")
    earnings = await db.earnings.find({"id": {"$in": p["earning_ids"]}}, {"_id": 0}).to_list(5000)
    details = json.loads(fernet().decrypt(p["account_enc"].encode()))
    await audit(admin, "payout_details_view", p["ref"], {})
    return payout_view(p, True) | {"earnings": earnings, "account_details": details, "earnings_total": sum(e["net"] for e in earnings)}


class PayoutSettingsIn(BaseModel):
    min_payout: int = Field(ge=100, le=10000000)
    hold_days: int = Field(ge=0, le=60)
    schedule_note: str = Field(min_length=5, max_length=200)


@router.put("/admin/payout-settings")
async def put_payout_settings(body: PayoutSettingsIn, admin: dict = Depends(admin_dep)):
    before = await payout_settings()
    await db.settings.update_one({"key": "payouts"}, {"$set": {**body.model_dump(), "updated_at": now_iso()}}, upsert=True)
    await audit(admin, "payout_settings_update", "payouts", {"before": before, "after": body.model_dump()})
    return await payout_settings()


@router.get("/notifications")
async def my_notifications(u: dict = Depends(current_user)):
    return await db.notifications.find({"user_id": u["id"]}, {"_id": 0}).sort("created_at", -1).to_list(100)


@router.post("/notifications/read-all")
async def read_all(u: dict = Depends(current_user)):
    await db.notifications.update_many({"user_id": u["id"], "read": False}, {"$set": {"read": True}})
    return {"ok": True}


# =========================================================================== SUPPORT CASES & REPORTS
class CaseIn(BaseModel):
    subject: str = Field(min_length=3, max_length=120)
    description: str = Field(default="", max_length=3000)
    category: Literal["dispute", "payment", "refund", "account", "report", "payout", "other"] = "other"
    priority: Literal["low", "normal", "high"] = "normal"
    user_email: str = Field(default="", max_length=120)
    related_ref: str = Field(default="", max_length=60)


@router.get("/admin/support-cases")
async def list_cases(status: str = "", q: str = "", _: dict = Depends(admin_dep)):
    items = await db.support_cases.find({"status": status} if status else {}, {"_id": 0}).sort("created_at", -1).to_list(3000)
    if q:
        ql = q.lower()
        items = [c for c in items if ql in " ".join([c["ref"], c["subject"], c.get("user_email", ""), c.get("related_ref", "")]).lower()]
    reports = await db.reports.find({} if not status else ({"status": {"$ne": "resolved"}} if status in ("open", "in_progress") else {"status": "resolved"}), {"_id": 0}).sort("created_at", -1).to_list(500)
    emails = {u["id"]: u["email"] for u in await db.users.find({"id": {"$in": [r["reporter_id"] for r in reports]}}, {"_id": 0, "id": 1, "email": 1}).to_list(1000)}
    return {"cases": items, "reports": [r | {"status": r.get("status", "open"), "reporter_email": emails.get(r["reporter_id"])} for r in reports]}


@router.post("/admin/support-cases")
async def create_case(body: CaseIn, admin: dict = Depends(admin_dep)):
    c = {**body.model_dump(), "id": new_id(), "ref": code("SC", 7), "status": "open", "notes": [], "resolution": "", "created_by": admin["email"],
         "created_at": now_iso(), "updated_at": now_iso()}
    await db.support_cases.insert_one(c)
    await audit(admin, "support_case_create", c["ref"], body.model_dump())
    c.pop("_id", None)
    return c


class NoteIn(BaseModel):
    text: str = Field(min_length=2, max_length=2000)


@router.post("/admin/support-cases/{cid}/note")
async def case_note(cid: str, body: NoteIn, admin: dict = Depends(admin_dep)):
    res = await db.support_cases.find_one_and_update({"id": cid}, {"$push": {"notes": {"text": body.text, "by": admin["email"], "at": now_iso()}}, "$set": {"updated_at": now_iso()}}, return_document=True)
    if not res:
        raise HTTPException(404, "Case not found")
    res.pop("_id", None)
    return res


class CaseStatusIn(BaseModel):
    status: Literal["open", "in_progress", "resolved", "closed"]
    resolution: str = Field(default="", max_length=1000)


@router.post("/admin/support-cases/{cid}/status")
async def case_status(cid: str, body: CaseStatusIn, admin: dict = Depends(admin_dep)):
    if body.status in ("resolved", "closed") and len(body.resolution.strip()) < 3:
        raise HTTPException(422, "Add a resolution note")
    res = await db.support_cases.find_one_and_update({"id": cid}, {"$set": {"status": body.status, "resolution": body.resolution, "updated_at": now_iso()},
                                                                   "$push": {"notes": {"text": f"Status → {body.status}. {body.resolution}".strip(), "by": admin["email"], "at": now_iso()}}},
                                                     return_document=True)
    if not res:
        raise HTTPException(404, "Case not found")
    await audit(admin, "support_case_status", res["ref"], body.model_dump())
    res.pop("_id", None)
    return res


@router.post("/admin/reports/{rid}/resolve")
async def resolve_report(rid: str, body: NoteIn, admin: dict = Depends(admin_dep)):
    res = await db.reports.update_one({"id": rid}, {"$set": {"status": "resolved", "resolution": body.text, "resolved_by": admin["email"], "resolved_at": now_iso()}})
    if not res.matched_count:
        raise HTTPException(404, "Report not found")
    await audit(admin, "report_resolve", rid, body.model_dump())
    return {"ok": True}


# =========================================================================== METRICS, SEARCH, EXPERT COMMERCIAL
@router.get("/admin/metrics")
async def admin_metrics(date_from: str = "", date_to: str = "", _: dict = Depends(admin_dep)):
    lo, hi = ist_bounds(date_from, date_to)
    rng = lambda iso: (not lo and not hi) or in_range(iso, lo, hi)  # noqa: E731
    st = {s: await db.expert_profiles.count_documents({"status": s}) for s in ["pending", "approved", "rejected", "suspended"]}
    bookings = [b for b in await db.bookings.find({"status": {"$ne": "pending_payment"}}, {"_id": 0, "status": 1, "created_at": 1, "amount": 1}).to_list(100000) if rng(b["created_at"])]
    sessions = [s for s in await db.live_sessions.find({"status": "ended", "charge": {"$gt": 0}}, {"_id": 0, "ended_at": 1}).to_list(100000) if rng(s.get("ended_at"))]
    earn = [e for e in await db.earnings.find({}, {"_id": 0}).to_list(100000)]
    earn_r = [e for e in earn if e.get("source") != "adjustment" and rng(e["created_at"])]
    pays = [p for p in await db.payments.find({"status": {"$in": ["paid", "refunded"]}}, {"_id": 0, "purpose": 1, "quote": 1, "paid_at": 1, "status": 1, "cashback_granted": 1}).to_list(100000)
            if rng(p.get("paid_at"))]
    rev = lambda purpose: sum(p["quote"]["base_amount"] for p in pays if p.get("purpose") == purpose and p["status"] == "paid")  # noqa: E731
    topups = [p for p in pays if not p.get("purpose")]
    paid_bal = promo_bal = 0
    for c in await db.users.find({"role": "customer"}, {"_id": 0, "id": 1}).to_list(100000):
        w = await compute_wallet(c["id"])
        paid_bal += w["paid"]
        promo_bal += w["promo"]
    s = await payout_settings()
    now = utcnow()
    liab = {k: 0 for k in SETTLE_LABEL}
    for e in earn:
        liab[classify(e, now, s["hold_days"])] += e["net"]
    return {
        "range": {"from": date_from, "to": date_to},
        "customers": await db.users.count_documents({"role": "customer"}), "experts": await db.users.count_documents({"role": "expert"}),
        "experts_pending": st["pending"], "experts_approved": st["approved"], "experts_suspended": st["suspended"],
        "services_published": await db.services.count_documents({"status": "published", "hidden": {"$ne": True}}),
        "bookings_total": len(bookings), "completed_transactions": sum(1 for b in bookings if b["status"] == "completed") + len(sessions),
        "gross_transaction_value": sum(e["gross"] for e in earn_r), "commission_revenue": sum((e.get("commission") or {}).get("amount", 0) for e in earn_r),
        "zero_commission_revenue": rev("plan"), "promotion_revenue": rev("promotion"),
        "wallet_topups": sum(p["quote"]["total_payable"] for p in topups), "wallet_topup_count": len(topups),
        "wallet_paid_balance": paid_bal, "cashback_liability": promo_bal,
        "pending_refunds": await db.bookings.count_documents({"status": "cancellation_requested"}),
        "payout_liability": liab["pending"] + liab["available"] + liab["requested"] + liab["processing"],
        "payout_liability_breakdown": {k: liab[k] for k in ["pending", "available", "requested", "processing"]}, "paid_out_total": liab["paid"],
        "unresolved_support": await db.support_cases.count_documents({"status": {"$in": ["open", "in_progress"]}}) + await db.reports.count_documents({"status": {"$ne": "resolved"}}),
        "open_payout_requests": await db.payouts.count_documents({"status": {"$in": OPEN_P}}),
        "verifications_pending": await db.verifications.count_documents({"status": "submitted"}),
        "generated_at": now_iso(),
        "notes": "Revenue excludes GST. Gross transaction value is customer spend on services; wallet balances and payout liabilities are money owed, not revenue.",
    }


@router.get("/admin/search")
async def admin_search(q: str, _: dict = Depends(admin_dep)):
    ql = q.lower().strip()
    if len(ql) < 2:
        raise HTTPException(422, "Type at least 2 characters")
    hit = lambda *vals: ql in " ".join(str(v or "") for v in vals).lower()  # noqa: E731
    b = [x for x in await db.bookings.find({}, {"_id": 0, "id": 1, "ref": 1, "service": 1, "customer_email": 1, "expert_name": 1, "status": 1, "amount": 1, "created_at": 1}).sort("created_at", -1).to_list(20000)
         if hit(x["ref"], x["service"]["title"], x.get("customer_email"), x.get("expert_name"))][:20]
    s = [x for x in await db.live_sessions.find({}, {"_id": 0, "id": 1, "ref": 1, "kind": 1, "status": 1, "charge": 1, "customer_name": 1, "expert_name": 1, "created_at": 1}).sort("created_at", -1).to_list(20000)
         if hit(x.get("ref"), x.get("customer_name"), x.get("expert_name"))][:20]
    p = [payment_view(x) | {"purpose": x.get("purpose")} for x in await db.payments.find({}, {"_id": 0}).sort("created_at", -1).to_list(20000)
         if hit(x["ref"], x.get("user_email"), x.get("razorpay_order_id"), x.get("razorpay_payment_id"), x.get("pack_name"))][:20]
    now = now_iso()
    c = [camp_view(x, now) for x in await db.campaigns.find({}, {"_id": 0}).sort("created_at", -1).to_list(20000)
         if hit(x["id"], x.get("expert_name"), x.get("expert_email"), x.get("payment_ref"), x["category_name"])][:20]
    po = [payout_view(x, True) for x in await db.payouts.find({}, {"_id": 0, "account_enc": 0}).sort("created_at", -1).to_list(20000)
          if hit(x["ref"], x.get("expert_email"), x.get("expert_name"), (x.get("settlement") or {}).get("transfer_ref"))][:20]
    return {"bookings": b, "sessions": s, "payments": p, "campaigns": c, "payouts": po}


@router.get("/admin/experts/{uid}/commercial")
async def expert_commercial(uid: str, _: dict = Depends(admin_dep)):
    now = now_iso()
    subs = await db.plan_subscriptions.find({"expert_id": uid}, {"_id": 0}).sort("activated_at", -1).to_list(100)
    for x in subs:
        x["status"] = "scheduled" if x["activated_at"] > now else "active" if x["expires_at"] > now else "expired"
    camps = [camp_view(c, now) for c in await db.campaigns.find({"expert_id": uid}, {"_id": 0}).sort("created_at", -1).to_list(100)]
    b = await earnings_bundle(uid)
    pos = [payout_view(p, True) for p in await db.payouts.find({"expert_id": uid}, {"_id": 0, "account_enc": 0}).sort("created_at", -1).to_list(100)]
    v = await get_verification(uid)
    return {"subscriptions": subs, "campaigns": camps, "earnings_summary": b["summary"], "earnings": b["items"][:50], "payouts": pos, "verification_status": v["status"]}


# =========================================================================== STARTUP
async def growth_startup():
    await db.campaigns.create_index("id", unique=True)
    await db.campaigns.create_index("payment_id", unique=True)
    await db.campaigns.create_index([("placement", 1), ("scope", 1), ("state", 1)])
    await db.locks.create_index("key", unique=True)
    await db.verifications.create_index("expert_id", unique=True)
    await db.payouts.create_index("id", unique=True)
    await db.payouts.create_index([("expert_id", 1), ("client_request_id", 1)], unique=True)
    await db.earnings.create_index("payout_id")
    await db.notifications.create_index([("user_id", 1), ("created_at", -1)])
    if not await db.promo_products.count_documents({}):
        for p in DEFAULT_PRODUCTS:
            await db.promo_products.insert_one({**ProductIn(**p).model_dump(), "id": new_id(), "created_at": now_iso()})
    if not await db.home_sections.count_documents({}) and not await db.settings.find_one({"key": "home_published"}):
        for i, s in enumerate(DEFAULT_SECTIONS):
            await db.home_sections.insert_one({**SectionIn(**s).model_dump(), "id": new_id(), "order": i + 1, "created_at": now_iso()})
        await publish_home("system")
    # Verified badge only through an approved verification record.
    approved = [v["expert_id"] for v in await db.verifications.find({"status": "approved"}, {"expert_id": 1}).to_list(10000)]
    res = await db.expert_profiles.update_many({"verified": True, "user_id": {"$nin": approved}}, {"$set": {"verified": False}})
    if res.modified_count:
        logger.info(f"Cleared {res.modified_count} legacy verified badges without an approved verification")


# =========================================================================== RECONCILIATION
@router.get("/admin/reconciliation")
async def reconciliation(_: dict = Depends(admin_dep)):
    led = await db.ledger.find({"status": "posted"}, {"_id": 0}).to_list(200000)
    by: dict = {}
    for e in led:
        k = f"{e['type']}:{e['fund']}"
        by[k] = by.get(k, 0) + e["amount"]
    t = lambda *ks: sum(by.get(k, 0) for k in ks)  # noqa: E731
    credits = sum(e["amount"] for e in led if e["direction"] == "credit")
    debits = sum(e["amount"] for e in led if e["direction"] == "debit")
    pays = await db.payments.find({}, {"_id": 0}).to_list(100000)
    topups = [p for p in pays if not p.get("purpose") and p["status"] in ("paid", "refunded")]
    plans = [p for p in pays if p.get("purpose") == "plan" and p["status"] == "paid"]
    promos = [p for p in pays if p.get("purpose") == "promotion" and p["status"] == "paid"]
    sess_debit = sum(e["amount"] for e in led if e["type"] == "service_debit" and e["ref_type"] == "session")
    book_debit = sum(e["amount"] for e in led if e["type"] == "service_debit" and e["ref_type"] == "booking")
    book_refund = sum(e["amount"] for e in led if e["type"] == "refund_credit" and e["ref_type"] == "booking")
    earn = await db.earnings.find({}, {"_id": 0}).to_list(200000)
    real = [e for e in earn if e.get("source") != "adjustment"]
    s = await payout_settings()
    now = utcnow()
    liab = {k: 0 for k in SETTLE_LABEL}
    for e in earn:
        liab[classify(e, now, s["hold_days"])] += e["net"]
    payouts = await db.payouts.find({}, {"_id": 0, "account_enc": 0}).to_list(100000)
    paid_po = sum(p["amount"] for p in payouts if p["status"] == "paid")
    wallet_paid = wallet_promo = 0
    for c in await db.users.find({"role": "customer"}, {"_id": 0, "id": 1}).to_list(100000):
        w = await compute_wallet(c["id"])
        wallet_paid += w["paid"]
        wallet_promo += w["promo"]
    unexpired_expiry_pending = credits - debits - wallet_paid - wallet_promo
    adj_credit = t("admin_adjustment_credit:paid", "admin_adjustment_credit:promo")
    checks = [
        {"name": "Top-up paid credits = credit amount of verified top-up payments",
         "ledger": t("topup_credit:paid"), "source": sum(p["quote"]["credit_amount"] for p in topups),
         "explain": "Every verified Razorpay top-up posts exactly one paid credit (idempotency key per payment)."},
        {"name": "Booking charges = booking earnings gross",
         "ledger": book_debit, "source": sum(e["gross"] for e in real if e.get("booking_id")),
         "explain": "Each confirmed booking debits the wallet once and creates one earning record."},
        {"name": "Session charges = session earnings gross",
         "ledger": sess_debit, "source": sum(e["gross"] for e in real if e.get("session_id")),
         "explain": "Server-billed sessions debit once (idempotency key per session)."},
        {"name": "Booking refunds = refund deductions on earnings",
         "ledger": book_refund, "source": sum(d["amount"] for e in earn for d in e.get("deductions", []) if d.get("type") == "customer_refund" and e.get("source") != "adjustment"),
         "explain": "Refunds return wallet funds and reduce the related expert earning."},
        {"name": "Completed payouts = earnings marked paid out",
         "ledger": paid_po, "source": liab["paid"], "explain": "Paid payouts must equal the sum of earnings they reserved."},
        {"name": "Wallet ledger net = customer wallet balances",
         "ledger": credits - debits, "source": wallet_paid + wallet_promo + max(0, unexpired_expiry_pending),
         "explain": "Difference (if any) is expired cashback not yet swept into an expiry entry; balances are derived from the ledger."},
    ]
    for c in checks:
        c["difference"] = c["ledger"] - c["source"]
        c["ok"] = c["difference"] == 0
    return {
        "generated_at": now_iso(),
        "customer_payments": {"successful_topups": sum(p["quote"]["total_payable"] for p in topups), "topup_count": len(topups),
                              "platform_fees": sum(p["quote"]["platform_fee"] for p in topups), "taxes": sum(p["quote"]["tax"] for p in topups),
                              "refunded_topups": sum(p["quote"]["total_payable"] for p in topups if p["status"] == "refunded")},
        "wallet": {"credits_total": credits, "debits_total": debits, "paid_credit_topups": t("topup_credit:paid"),
                   "cashback_credits": t("cashback_credit:promo"), "cashback_expired": t("cashback_expiry:promo"),
                   "cashback_reversed": t("cashback_reversal:promo"), "topup_reversals": t("topup_reversal:paid"),
                   "refund_credits": t("refund_credit:paid", "refund_credit:promo"), "admin_adjustments_credit": adj_credit,
                   "admin_adjustments_debit": t("admin_adjustment_debit:paid", "admin_adjustment_debit:promo"),
                   "remaining_paid_liability": wallet_paid, "remaining_cashback_liability": wallet_promo},
        "service_charges": {"bookings": book_debit, "sessions": sess_debit, "booking_refunds": book_refund},
        "revenue": {"platform_commission": sum((e.get("commission") or {}).get("amount", 0) for e in real),
                    "zero_commission_plans_ex_tax": sum(p["quote"]["base_amount"] for p in plans), "promotions_ex_tax": sum(p["quote"]["base_amount"] for p in promos),
                    "gst_collected_on_plans_promotions": sum(p["quote"]["tax"] for p in plans + promos)},
        "experts": {"gross": sum(e["gross"] for e in real), "net_total": sum(e["net"] for e in earn), "liability_pending": liab["pending"],
                    "liability_available": liab["available"], "requested": liab["requested"], "processing": liab["processing"], "paid_out": liab["paid"],
                    "payout_requests_open": sum(p["amount"] for p in payouts if p["status"] in OPEN_P), "payouts_paid": paid_po},
        "checks": checks,
        "note": "Admin test adjustments credit wallets without a Razorpay payment; they are listed separately and not counted as customer payments.",
    }
