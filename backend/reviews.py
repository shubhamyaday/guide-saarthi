"""Genuine customer reviews for completed (billed) calls, chats and packages."""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from server import db, current_user, require_role, now_iso, new_id
from finance import audit

router = APIRouter(prefix="/api")


class ReviewIn(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(default="", max_length=500)


def public_name(full_name: str) -> str:
    parts = (full_name or "Customer").split()
    return parts[0] + (f" {parts[-1][0]}." if len(parts) > 1 else "")


def review_view(r: dict, admin: bool = False) -> dict:
    out = {k: r.get(k) for k in ["id", "rating", "comment", "kind", "service_title", "customer_display", "created_at"]}
    if admin:
        out.update({k: r.get(k) for k in ["session_id", "session_ref", "expert_id", "expert_name", "customer_id", "hidden", "hidden_reason"]})
    return out


async def refresh_rating(expert_id: str):
    agg = await db.reviews.aggregate([{"$match": {"expert_id": expert_id, "hidden": {"$ne": True}}},
                                      {"$group": {"_id": None, "avg": {"$avg": "$rating"}, "n": {"$sum": 1}}}]).to_list(1)
    avg, n = (round(agg[0]["avg"], 1), agg[0]["n"]) if agg else (None, 0)
    await db.expert_profiles.update_one({"user_id": expert_id}, {"$set": {"rating_avg": avg, "rating_count": n}})


@router.get("/sessions/{sid}/review")
async def get_session_review(sid: str, u: dict = Depends(current_user)):
    s = await db.live_sessions.find_one({"id": sid}, {"_id": 0, "customer_id": 1, "expert_id": 1, "status": 1, "charge": 1})
    if not s or u["id"] not in (s["customer_id"], s["expert_id"]):
        raise HTTPException(404, "Session not found")
    r = await db.reviews.find_one({"session_id": sid}, {"_id": 0})
    return {"review": review_view(r) if r else None, "can_review": u["id"] == s["customer_id"] and s["status"] == "ended" and (s.get("charge") or 0) > 0 and not r}


@router.post("/sessions/{sid}/review")
async def post_review(sid: str, body: ReviewIn, u: dict = Depends(require_role("customer"))):
    s = await db.live_sessions.find_one({"id": sid, "customer_id": u["id"]}, {"_id": 0})
    if not s:
        raise HTTPException(404, "Session not found")
    if s["status"] != "ended" or (s.get("charge") or 0) <= 0:
        raise HTTPException(409, "Only completed, paid sessions can be reviewed")
    prof = await db.customer_profiles.find_one({"user_id": u["id"]}, {"_id": 0, "full_name": 1}) or {}
    r = {"id": new_id(), "session_id": sid, "session_ref": s.get("ref"), "expert_id": s["expert_id"], "expert_name": s.get("expert_name"),
         "customer_id": u["id"], "customer_display": public_name(prof.get("full_name") or u.get("full_name") or ""), "rating": body.rating,
         "comment": body.comment.strip(), "kind": "package" if s.get("package") else s["kind"], "service_title": s.get("service_title"),
         "hidden": False, "created_at": now_iso()}
    try:
        await db.reviews.insert_one(r)
    except DuplicateKeyError:
        raise HTTPException(409, "You've already reviewed this session")
    await refresh_rating(s["expert_id"])
    return review_view(r)


@router.get("/public/experts/{uid}/reviews")
async def expert_reviews(uid: str, _: dict = Depends(current_user)):
    items = await db.reviews.find({"expert_id": uid, "hidden": {"$ne": True}}, {"_id": 0}).sort("created_at", -1).to_list(50)
    prof = await db.expert_profiles.find_one({"user_id": uid}, {"_id": 0, "rating_avg": 1, "rating_count": 1}) or {}
    dist = {i: 0 for i in range(1, 6)}
    async for x in db.reviews.find({"expert_id": uid, "hidden": {"$ne": True}}, {"rating": 1}):
        dist[x["rating"]] += 1
    return {"avg": prof.get("rating_avg"), "count": prof.get("rating_count", 0), "distribution": dist, "items": [review_view(r) for r in items],
            "note": "Only customers who completed a paid session can leave a review."}


@router.get("/admin/reviews")
async def admin_reviews(q: str = "", _: dict = Depends(require_role("admin"))):
    items = await db.reviews.find({}, {"_id": 0}).sort("created_at", -1).to_list(2000)
    if q:
        ql = q.lower()
        items = [r for r in items if ql in " ".join([r.get("expert_name") or "", r.get("session_ref") or "", r.get("comment") or ""]).lower()]
    return [review_view(r, True) for r in items]


class HideIn(BaseModel):
    hidden: bool
    reason: str = Field(default="", max_length=300)


@router.post("/admin/reviews/{rid}/visibility")
async def review_visibility(rid: str, body: HideIn, admin: dict = Depends(require_role("admin"))):
    if body.hidden and len(body.reason.strip()) < 5:
        raise HTTPException(422, "Give a reason for hiding (at least 5 characters)")
    r = await db.reviews.find_one_and_update({"id": rid}, {"$set": {"hidden": body.hidden, "hidden_reason": body.reason.strip() if body.hidden else "",
                                                                   "moderated_by": admin["email"], "moderated_at": now_iso()}})
    if not r:
        raise HTTPException(404, "Review not found")
    await refresh_rating(r["expert_id"])
    await audit(admin, "review_hide" if body.hidden else "review_unhide", rid, body.model_dump())
    return {"ok": True}


async def reviews_startup():
    await db.reviews.create_index("session_id", unique=True)
    await db.reviews.create_index([("expert_id", 1), ("created_at", -1)])
