from fastapi import FastAPI, APIRouter, Depends, HTTPException, UploadFile, File, Query, Header, Request
from fastapi.responses import Response
from fastapi.concurrency import run_in_threadpool
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from dotenv import load_dotenv
from starlette.middleware.cors import CORSMiddleware
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, Field, EmailStr, field_validator
from typing import List, Optional, Literal
from datetime import datetime, timezone, timedelta, date
from pathlib import Path
import os, re, uuid, logging, secrets, string
import bcrypt, jwt, requests

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / '.env')

client = AsyncIOMotorClient(os.environ['MONGO_URL'])
db = client[os.environ['DB_NAME']]
JWT_SECRET = os.environ['JWT_SECRET']
JWT_ALG = "HS256"
TOKEN_DAYS = 30
APP_NAME = os.environ['APP_NAME']

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
logger = logging.getLogger("saarthi")

app = FastAPI(title="Saarthi API")


@app.get("/health", include_in_schema=False)
@app.head("/health", include_in_schema=False)
async def health():
    return {"status": "ok"}


api = APIRouter(prefix="/api")
bearer = HTTPBearer(auto_error=False)

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
Role = Literal["customer", "expert", "admin"]
ExpertStatus = Literal["pending", "approved", "rejected", "suspended"]
ServiceType = Literal["voice_per_min", "chat_per_min", "scheduled", "digital", "other"]
ServiceStatus = Literal["draft", "published", "unpublished", "archived"]


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def hash_pw(p: str) -> str:
    return bcrypt.hashpw(p.encode(), bcrypt.gensalt()).decode()


def verify_pw(p: str, h: str) -> bool:
    try:
        return bcrypt.checkpw(p.encode(), h.encode())
    except Exception:
        return False


DUMMY_HASH = hash_pw("dummy-password-for-timing")


def temp_password() -> str:
    alphabet = string.ascii_letters + string.digits
    core = ''.join(secrets.choice(alphabet) for _ in range(10))
    return f"Saa{core}#9"


def validate_strong(p: str) -> str:
    if len(p) < 8 or not re.search(r"[A-Za-z]", p) or not re.search(r"\d", p):
        raise ValueError("Password must be at least 8 characters and include letters and numbers")
    if len(p) > 128:
        raise ValueError("Password too long")
    return p


def make_token(u: dict) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode({"sub": u["id"], "tv": u.get("token_version", 0), "iat": now,
                       "exp": now + timedelta(days=TOKEN_DAYS)}, JWT_SECRET, algorithm=JWT_ALG)


async def user_from_token(token: Optional[str]) -> Optional[dict]:
    if not token:
        return None
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALG])
    except jwt.InvalidTokenError:
        return None
    u = await db.users.find_one({"id": payload.get("sub")}, {"_id": 0})
    if not u or u.get("token_version", 0) != payload.get("tv") or u.get("account_status") != "active":
        return None
    return u


def public_user(u: dict) -> dict:
    return {"id": u["id"], "email": u.get("email"), "phone": u.get("phone"), "role": u["role"], "full_name": u.get("full_name", ""),
            "must_change_password": u.get("must_change_password", False),
            "account_status": u.get("account_status"), "created_at": u.get("created_at")}


async def current_user_any(creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer)) -> dict:
    u = await user_from_token(creds.credentials if creds else None)
    if not u:
        raise HTTPException(401, "Not authenticated")
    return u


async def current_user(u: dict = Depends(current_user_any)) -> dict:
    if u.get("must_change_password"):
        raise HTTPException(403, "Password change required")
    return u


def require_role(*roles: str):
    async def dep(u: dict = Depends(current_user)):
        if u["role"] not in roles:
            raise HTTPException(403, "Insufficient permissions")
        return u
    return dep


# ---------------------------------------------------------------------------
# Object storage
# ---------------------------------------------------------------------------
STORAGE_BASE = (os.environ.get("INTEGRATION_PROXY_URL") or "").strip() or "https://integrations.emergentagent.com"
STORAGE_URL = STORAGE_BASE.rstrip("/") + "/objstore/api/v1/storage"
EMERGENT_KEY = os.environ.get("EMERGENT_LLM_KEY")
storage_key = None


def init_storage():
    global storage_key
    if storage_key:
        return storage_key
    resp = requests.post(f"{STORAGE_URL}/init", json={"emergent_key": EMERGENT_KEY}, timeout=30)
    resp.raise_for_status()
    storage_key = resp.json()["storage_key"]
    return storage_key


def put_object(path: str, data: bytes, content_type: str) -> dict:
    global storage_key
    key = init_storage()
    resp = requests.put(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key, "Content-Type": content_type},
                        data=data, timeout=120)
    if resp.status_code == 503:
        storage_key = None
        key = init_storage()
        resp = requests.put(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key, "Content-Type": content_type},
                            data=data, timeout=120)
    if resp.status_code == 402:
        raise HTTPException(402, "Storage credits exhausted. Please try again later.")
    resp.raise_for_status()
    return resp.json()


def get_object(path: str):
    key = init_storage()
    resp = requests.get(f"{STORAGE_URL}/objects/{path}", headers={"X-Storage-Key": key}, timeout=60)
    resp.raise_for_status()
    return resp.content, resp.headers.get("Content-Type", "application/octet-stream")


# ---------------------------------------------------------------------------
# Models
# ---------------------------------------------------------------------------
def normalize_phone(v: str) -> str:
    d = re.sub(r"\D", "", v or "")
    if len(d) == 10:
        d = "91" + d
    elif len(d) == 11 and d.startswith("0"):
        d = "91" + d[1:]
    if not 10 <= len(d) <= 15:
        raise ValueError("Enter a valid mobile number")
    return "+" + d


class LoginIn(BaseModel):
    email: str = Field(min_length=3, max_length=120)  # email address OR mobile number
    password: str = Field(min_length=1, max_length=128)


class CustomerDetails(BaseModel):
    full_name: str = Field(min_length=2, max_length=80)
    dob: str  # YYYY-MM-DD
    birth_time: Optional[str] = None  # HH:MM 24h
    birth_time_unknown: bool = False
    sex: Literal["male", "female", "other", "decline"]
    birthplace: str = Field(min_length=2, max_length=120)

    @field_validator("full_name", "birthplace")
    @classmethod
    def strip(cls, v):
        v = v.strip()
        if len(v) < 2:
            raise ValueError("Too short")
        return v

    @field_validator("dob")
    @classmethod
    def valid_dob(cls, v):
        try:
            d = date.fromisoformat(v)
        except ValueError:
            raise ValueError("Date of birth must be a valid date")
        if d > date.today() or d.year < 1900:
            raise ValueError("Date of birth must be in the past")
        return v

    @field_validator("birth_time")
    @classmethod
    def valid_time(cls, v):
        if v in (None, ""):
            return None
        if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v):
            raise ValueError("Birth time must be HH:MM (24h)")
        return v


class RegisterIn(CustomerDetails):
    email: Optional[EmailStr] = None
    phone: Optional[str] = None
    password: str

    @field_validator("email", mode="before")
    @classmethod
    def blank_email(cls, v):
        return v.strip() or None if isinstance(v, str) else v

    @field_validator("phone")
    @classmethod
    def valid_phone(cls, v):
        return normalize_phone(v) if v and v.strip() else None

    @field_validator("password")
    @classmethod
    def pw(cls, v):
        return validate_strong(v)


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str

    @field_validator("new_password")
    @classmethod
    def pw(cls, v):
        return validate_strong(v)


class ExpertProfileIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=80)
    title: str = Field(default="", max_length=100)
    bio: str = Field(default="", max_length=3000)
    languages: List[str] = Field(default_factory=list, max_length=15)
    years_experience: int = Field(default=0, ge=0, le=80)
    specializations: List[str] = Field(default_factory=list, max_length=20)
    categories: List[str] = Field(default_factory=list, max_length=10)
    location: str = Field(default="", max_length=120)
    call_enabled: bool = False
    chat_enabled: bool = False
    available_now: bool = False
    availability_notes: str = Field(default="", max_length=300)
    booking_days: List[int] = Field(default_factory=list)  # 0=Mon..6=Sun (IST)
    booking_start: str = Field(default="10:00")
    booking_end: str = Field(default="18:00")

    @field_validator("booking_days")
    @classmethod
    def days(cls, v):
        if any(d < 0 or d > 6 for d in v):
            raise ValueError("Invalid booking day")
        return sorted(set(v))

    @field_validator("booking_start", "booking_end")
    @classmethod
    def hhmm(cls, v):
        if not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v):
            raise ValueError("Booking hours must be HH:MM")
        return v

    @field_validator("languages", "specializations")
    @classmethod
    def clean_list(cls, v):
        out = []
        for x in v:
            x = x.strip()[:40]
            if x and x.lower() not in [o.lower() for o in out]:
                out.append(x)
        return out


class AvailabilityIn(BaseModel):
    available_now: bool


class FeatureIn(BaseModel):
    featured: bool


class ServiceIn(BaseModel):
    title: str = Field(min_length=3, max_length=100)
    category_id: str
    description: str = Field(min_length=10, max_length=3000)
    price: float = Field(ge=0, le=1000000)
    service_type: ServiceType
    duration_minutes: Optional[int] = Field(default=None, ge=1, le=10000)
    delivery_time: str = Field(default="", max_length=100)
    instructions: str = Field(default="", max_length=2000)
    availability: str = Field(default="", max_length=500)


class ServiceStatusIn(BaseModel):
    status: ServiceStatus


class CreateExpertIn(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=2, max_length=80)
    categories: List[str] = Field(default_factory=list)


class AdminExpertUpdate(BaseModel):
    status: Optional[ExpertStatus] = None
    verified: Optional[bool] = None
    featured: Optional[bool] = None
    categories: Optional[List[str]] = None
    title: Optional[str] = Field(default=None, max_length=100)
    full_name: Optional[str] = Field(default=None, min_length=2, max_length=80)
    admin_notes: Optional[str] = Field(default=None, max_length=1000)


class AccountStatusIn(BaseModel):
    account_status: Literal["active", "suspended"]


class CategoryIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    description: str = Field(default="", max_length=300)
    icon: str = Field(default="sparkles-outline", max_length=60)
    active: bool = True
    order: int = Field(default=100, ge=0, le=10000)


class ModerationIn(BaseModel):
    hidden: bool
    reason: str = Field(default="", max_length=300)


class SettingsIn(BaseModel):
    support_phone: str = Field(default="", max_length=20)
    support_whatsapp: str = Field(default="", max_length=20)
    support_hours: str = Field(default="", max_length=100)

    @field_validator("support_phone", "support_whatsapp")
    @classmethod
    def phone(cls, v):
        v = v.strip()
        if v and not re.fullmatch(r"\+?[0-9 ]{8,18}", v):
            raise ValueError("Enter a valid phone number with country code")
        return v


# ---------------------------------------------------------------------------
# Serialisers
# ---------------------------------------------------------------------------
async def category_map() -> dict:
    cats = await db.categories.find({}, {"_id": 0}).to_list(500)
    return {c["id"]: c for c in cats}


def photo_url_path(p: dict) -> Optional[str]:
    if not p.get("photo_path"):
        return None
    return f"/api/media/expert-photo/{p['user_id']}?v={p.get('photo_version', 1)}"


def public_service(s: dict, cats: dict, expert: Optional[dict] = None) -> dict:
    out = {k: s.get(k) for k in ["id", "title", "category_id", "description", "price", "service_type",
                                  "duration_minutes", "delivery_time", "instructions", "availability",
                                  "created_at", "updated_at"]}
    out["expert_id"] = s["expert_id"]
    out["category_name"] = cats.get(s["category_id"], {}).get("name", "")
    if expert:
        out["expert"] = {"id": expert["user_id"], "full_name": expert.get("full_name"), "title": expert.get("title"),
                         "photo_url": photo_url_path(expert), "verified": expert.get("verified", False),
                         "available_now": expert.get("available_now", False)}
    return out


def public_expert(p: dict, cats: dict, services: List[dict]) -> dict:
    voice = [s["price"] for s in services if s["service_type"] == "voice_per_min"]
    chat = [s["price"] for s in services if s["service_type"] == "chat_per_min"]
    prices = [s["price"] for s in services]
    return {
        "id": p["user_id"], "full_name": p.get("full_name"), "title": p.get("title", ""),
        "photo_url": photo_url_path(p), "bio": p.get("bio", ""), "languages": p.get("languages", []),
        "years_experience": p.get("years_experience", 0), "specializations": p.get("specializations", []),
        "categories": [{"id": c, "name": cats[c]["name"]} for c in p.get("categories", []) if c in cats and cats[c].get("active")],
        "location": p.get("location", ""), "verified": p.get("verified", False),
        "rating_avg": p.get("rating_avg"), "rating_count": p.get("rating_count", 0),
        "available_now": p.get("available_now", False), "call_enabled": p.get("call_enabled", False),
        "chat_enabled": p.get("chat_enabled", False), "availability_notes": p.get("availability_notes", ""),
        "call_rate": p["call_rate_paise"] / 100 if p.get("call_enabled") and p.get("call_rate_paise") else None,
        "chat_rate": p["chat_rate_paise"] / 100 if p.get("chat_enabled") and p.get("chat_rate_paise") else None,
        "starting_price": min(prices) if prices else None, "featured": p.get("featured", False),
        "service_count": len(services),
    }


async def public_service_query(extra: Optional[dict] = None) -> dict:
    cats = await category_map()
    active_cats = [cid for cid, c in cats.items() if c.get("active")]
    q = {"status": "published", "hidden": {"$ne": True}, "category_id": {"$in": active_cats}}
    if extra:
        q.update(extra)
    return q


def profile_completeness(p: dict) -> int:
    return sum([bool(p.get("photo_path")), bool(p.get("title")), len(p.get("bio") or "") >= 30, bool(p.get("languages")),
                bool(p.get("categories")), bool(p.get("specializations"))])


async def completed_counts() -> dict:
    """Genuine completed-service history: completed bookings + billed sessions, per expert and per service."""
    ex: dict = {}
    sv: dict = {}
    async for r in db.bookings.aggregate([{"$match": {"status": "completed"}}, {"$group": {"_id": {"e": "$expert_id", "s": "$service_id"}, "n": {"$sum": 1}}}]):
        ex[r["_id"]["e"]] = ex.get(r["_id"]["e"], 0) + r["n"]
        sv[r["_id"]["s"]] = sv.get(r["_id"]["s"], 0) + r["n"]
    async for r in db.live_sessions.aggregate([{"$match": {"status": "ended", "charge": {"$gt": 0}}}, {"$group": {"_id": {"e": "$expert_id", "s": "$service_id"}, "n": {"$sum": 1}}}]):
        ex[r["_id"]["e"]] = ex.get(r["_id"]["e"], 0) + r["n"]
        if r["_id"].get("s"):
            sv[r["_id"]["s"]] = sv.get(r["_id"]["s"], 0) + r["n"]
    return {"experts": ex, "services": sv}


def organic_key(p: dict, done: dict, relevance: int = 0):
    """Organic ranking only — paid campaigns never affect this order."""
    return (-relevance, not p.get("available_now", False), not p.get("verified", False),
            -(p.get("rating_avg") or 0) if p.get("rating_count", 0) >= 3 else 0, -profile_completeness(p),
            -done["experts"].get(p["user_id"], 0), (p.get("full_name") or "").lower())


async def public_experts_bundle():
    """Return (cats, approved+active expert profiles keyed by user id, published services grouped)."""
    cats = await category_map()
    active_users = await db.users.find({"role": "expert", "account_status": "active"}, {"_id": 0, "id": 1}).to_list(5000)
    active_ids = [u["id"] for u in active_users]
    profiles = await db.expert_profiles.find({"user_id": {"$in": active_ids}, "status": "approved"}, {"_id": 0}).to_list(5000)
    pmap = {p["user_id"]: p for p in profiles}
    sq = await public_service_query({"expert_id": {"$in": list(pmap.keys())}})
    services = await db.services.find(sq, {"_id": 0}).sort("created_at", -1).to_list(10000)
    grouped: dict = {}
    for s in services:
        grouped.setdefault(s["expert_id"], []).append(s)
    pmap = {k: v for k, v in pmap.items() if k in grouped}  # only experts with published services
    return cats, pmap, grouped, [s for s in services if s["expert_id"] in pmap]


# ---------------------------------------------------------------------------
# Auth routes
# ---------------------------------------------------------------------------
async def rate_limit(key: str, limit: int, window_s: int):
    """Fixed-window limiter stored in Mongo (works across workers)."""
    now = datetime.now(timezone.utc)
    win = int(now.timestamp()) // window_s
    from pymongo import ReturnDocument
    from pymongo.errors import DuplicateKeyError
    for _ in range(2):
        try:
            doc = await db.rate_limits.find_one_and_update({"key": key, "win": win}, {"$inc": {"n": 1}, "$setOnInsert": {"at": now}},
                                                           upsert=True, return_document=ReturnDocument.AFTER)
            break
        except DuplicateKeyError:
            continue
    if doc["n"] > limit:
        raise HTTPException(429, "Too many attempts. Please wait a few minutes and try again.")


def client_ip(request: Request) -> str:
    return (request.headers.get("x-forwarded-for") or "").split(",")[0].strip() or (request.client.host if request.client else "?")


@api.post("/auth/register")
async def register(body: RegisterIn, request: Request):
    await rate_limit(f"reg:{client_ip(request)}", 30, 3600)
    email = body.email.lower() if body.email else None
    if not email and not body.phone:
        raise HTTPException(422, "Enter an email address or a mobile number")
    if email and await db.users.find_one({"email": email}):
        raise HTTPException(409, "An account with this email already exists")
    if body.phone and await db.users.find_one({"phone": body.phone}):
        raise HTTPException(409, "An account with this mobile number already exists")
    if body.birth_time_unknown:
        body.birth_time = None
    elif not body.birth_time:
        raise HTTPException(422, "Enter birth time or mark it as unknown")
    u = {"id": new_id(), "email": email, "phone": body.phone, "password_hash": hash_pw(body.password), "role": "customer",
         "full_name": body.full_name, "account_status": "active", "must_change_password": False,
         "token_version": 0, "created_at": now_iso()}
    await db.users.insert_one(u)
    prof = body.model_dump(exclude={"email", "phone", "password"})
    prof.update({"user_id": u["id"], "updated_at": now_iso()})
    await db.customer_profiles.insert_one(prof)
    return {"token": make_token(u), "user": public_user(u)}


@api.post("/auth/login")
async def login(body: LoginIn, request: Request):
    ident = body.email.strip().lower()
    await rate_limit(f"login:{ident}", 20, 900)
    await rate_limit(f"login-ip:{client_ip(request)}", 300, 900)
    u = None
    if "@" in ident:
        u = await db.users.find_one({"email": ident}, {"_id": 0})
    else:
        try:
            u = await db.users.find_one({"phone": normalize_phone(ident)}, {"_id": 0})
        except ValueError:
            u = None
    ok = verify_pw(body.password, u["password_hash"] if u else DUMMY_HASH)
    if not u or not ok:
        raise HTTPException(401, "Incorrect email/mobile number or password")
    if u.get("account_status") != "active":
        raise HTTPException(403, "This account is suspended. Please contact support.")
    await db.users.update_one({"id": u["id"]}, {"$set": {"last_login_at": now_iso()}})
    return {"token": make_token(u), "user": public_user(u)}


@api.get("/auth/me")
async def me(u: dict = Depends(current_user_any)):
    return public_user(u)


@api.post("/auth/change-password")
async def change_password(body: ChangePasswordIn, u: dict = Depends(current_user_any)):
    await rate_limit(f"pw:{u['id']}", 10, 900)
    if not verify_pw(body.current_password, u["password_hash"]):
        raise HTTPException(400, "Current password is incorrect")
    if body.current_password == body.new_password:
        raise HTTPException(400, "New password must be different")
    tv = u.get("token_version", 0) + 1
    await db.users.update_one({"id": u["id"]}, {"$set": {"password_hash": hash_pw(body.new_password),
                              "must_change_password": False, "token_version": tv, "password_changed_at": now_iso()}})
    u.update({"token_version": tv, "must_change_password": False})
    return {"token": make_token(u), "user": public_user(u)}


@api.get("/public/support")
async def support_info():
    s = await db.settings.find_one({"key": "support"}, {"_id": 0}) or {}
    return {"support_phone": s.get("support_phone", ""), "support_whatsapp": s.get("support_whatsapp", ""),
            "support_hours": s.get("support_hours", "")}


# ---------------------------------------------------------------------------
# Customer
# ---------------------------------------------------------------------------
@api.get("/customer/profile")
async def get_customer_profile(u: dict = Depends(require_role("customer"))):
    p = await db.customer_profiles.find_one({"user_id": u["id"]}, {"_id": 0}) or {}
    p["email"] = u["email"]
    return p


@api.put("/customer/profile")
async def update_customer_profile(body: CustomerDetails, u: dict = Depends(require_role("customer"))):
    data = body.model_dump()
    if data["birth_time_unknown"]:
        data["birth_time"] = None
    elif not data["birth_time"]:
        raise HTTPException(422, "Enter birth time or mark it as unknown")
    data["updated_at"] = now_iso()
    await db.customer_profiles.update_one({"user_id": u["id"]}, {"$set": data}, upsert=True)
    await db.users.update_one({"id": u["id"]}, {"$set": {"full_name": data["full_name"]}})
    return await get_customer_profile(u)


# ---------------------------------------------------------------------------
# Expert self-service
# ---------------------------------------------------------------------------
EXPERT_PRIVATE_FIELDS = ["user_id", "full_name", "title", "bio", "languages", "years_experience", "specializations",
                         "categories", "location", "call_enabled", "chat_enabled", "available_now", "availability_notes",
                         "booking_days", "booking_start", "booking_end",
                         "status", "verified", "featured", "photo_version", "profile_submitted_at", "updated_at", "created_at"]


def expert_self_view(p: dict) -> dict:
    out = {k: p.get(k) for k in EXPERT_PRIVATE_FIELDS}
    out["photo_url"] = photo_url_path(p)
    return out


async def get_expert_profile_doc(uid: str) -> dict:
    p = await db.expert_profiles.find_one({"user_id": uid}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Expert profile not found")
    return p


@api.get("/expert/profile")
async def expert_profile(u: dict = Depends(require_role("expert"))):
    p = await get_expert_profile_doc(u["id"])
    v = expert_self_view(p)
    v["email"] = u["email"]
    return v


@api.put("/expert/profile")
async def update_expert_profile(body: ExpertProfileIn, u: dict = Depends(require_role("expert"))):
    cats = await category_map()
    for c in body.categories:
        if c not in cats or not cats[c].get("active"):
            raise HTTPException(422, "One or more categories are invalid")
    data = body.model_dump()
    data["updated_at"] = now_iso()
    data["profile_submitted_at"] = now_iso()
    await db.expert_profiles.update_one({"user_id": u["id"]}, {"$set": data})
    await db.users.update_one({"id": u["id"]}, {"$set": {"full_name": data["full_name"]}})
    return await expert_profile(u)


@api.put("/expert/availability")
async def update_availability(body: AvailabilityIn, u: dict = Depends(require_role("expert"))):
    await db.expert_profiles.update_one({"user_id": u["id"]}, {"$set": {"available_now": body.available_now, "updated_at": now_iso()}})
    return {"available_now": body.available_now}


ALLOWED_IMG = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic"}


@api.post("/expert/photo")
async def upload_photo(file: UploadFile = File(...), u: dict = Depends(require_role("expert"))):
    ctype = (file.content_type or "").lower()
    if ctype not in ALLOWED_IMG:
        raise HTTPException(422, "Upload a JPG, PNG or WEBP image")
    data = await file.read()
    if len(data) > 6 * 1024 * 1024:
        raise HTTPException(413, "Image must be under 6 MB")
    path = f"{APP_NAME}/uploads/{u['id']}/{uuid.uuid4()}.{ALLOWED_IMG[ctype]}"
    res = await run_in_threadpool(put_object, path, data, ctype)
    p = await get_expert_profile_doc(u["id"])
    await db.files.insert_one({"id": new_id(), "owner_id": u["id"], "storage_path": res.get("path", path),
                               "content_type": ctype, "purpose": "expert_photo", "created_at": now_iso()})
    await db.expert_profiles.update_one({"user_id": u["id"]}, {"$set": {
        "photo_path": res.get("path", path), "photo_type": ctype, "photo_version": p.get("photo_version", 0) + 1,
        "updated_at": now_iso()}})
    return await expert_profile(u)


@api.get("/media/expert-photo/{user_id}")
async def expert_photo(user_id: str, token: Optional[str] = None,
                       creds: Optional[HTTPAuthorizationCredentials] = Depends(bearer)):
    p = await db.expert_profiles.find_one({"user_id": user_id}, {"_id": 0})
    if not p or not p.get("photo_path"):
        raise HTTPException(404, "Not found")
    owner = await db.users.find_one({"id": user_id}, {"_id": 0})
    is_public = p.get("status") == "approved" and owner and owner.get("account_status") == "active"
    if not is_public:
        viewer = await user_from_token(token or (creds.credentials if creds else None))
        if not viewer or (viewer["id"] != user_id and viewer["role"] != "admin"):
            raise HTTPException(404, "Not found")
    try:
        content, ctype = await run_in_threadpool(get_object, p["photo_path"])
    except Exception:
        raise HTTPException(404, "Not found")
    return Response(content=content, media_type=p.get("photo_type") or ctype,
                    headers={"Cache-Control": "public, max-age=86400" if is_public else "private, max-age=300"})


async def require_approved_expert(u: dict = Depends(require_role("expert"))) -> dict:
    p = await get_expert_profile_doc(u["id"])
    if p.get("status") != "approved":
        raise HTTPException(403, "Service management is available after your profile is approved")
    u["_profile"] = p
    return u


@api.get("/expert/services")
async def my_services(u: dict = Depends(require_role("expert"))):
    cats = await category_map()
    items = await db.services.find({"expert_id": u["id"]}, {"_id": 0}).sort("updated_at", -1).to_list(500)
    out = []
    for s in items:
        v = public_service(s, cats)
        v.update({"status": s["status"], "hidden": s.get("hidden", False), "moderation_reason": s.get("moderation_reason", "")})
        out.append(v)
    return out


async def validate_service(body: ServiceIn, profile: dict):
    cats = await category_map()
    c = cats.get(body.category_id)
    if not c or not c.get("active"):
        raise HTTPException(422, "Choose a valid category")
    if body.category_id not in profile.get("categories", []):
        raise HTTPException(422, "Add this category to your profile before creating services in it")


async def get_own_service(sid: str, uid: str) -> dict:
    s = await db.services.find_one({"id": sid, "expert_id": uid}, {"_id": 0})
    if not s:
        raise HTTPException(404, "Service not found")
    return s


@api.get("/expert/services/{sid}")
async def my_service(sid: str, u: dict = Depends(require_role("expert"))):
    s = await get_own_service(sid, u["id"])
    v = public_service(s, await category_map())
    v.update({"status": s["status"], "hidden": s.get("hidden", False), "moderation_reason": s.get("moderation_reason", "")})
    return v


@api.post("/expert/services")
async def create_service(body: ServiceIn, u: dict = Depends(require_approved_expert)):
    await validate_service(body, u["_profile"])
    s = body.model_dump()
    s.update({"id": new_id(), "expert_id": u["id"], "status": "draft", "hidden": False,
              "created_at": now_iso(), "updated_at": now_iso()})
    await db.services.insert_one(s)
    return await my_service(s["id"], u)


@api.put("/expert/services/{sid}")
async def update_service(sid: str, body: ServiceIn, u: dict = Depends(require_approved_expert)):
    s = await get_own_service(sid, u["id"])
    if s["status"] == "archived":
        raise HTTPException(400, "Archived services cannot be edited")
    await validate_service(body, u["_profile"])
    await db.services.update_one({"id": sid}, {"$set": {**body.model_dump(), "updated_at": now_iso()}})
    return await my_service(sid, u)


@api.post("/expert/services/{sid}/status")
async def set_service_status(sid: str, body: ServiceStatusIn, u: dict = Depends(require_approved_expert)):
    s = await get_own_service(sid, u["id"])
    if s["status"] == "archived":
        raise HTTPException(400, "Archived services cannot be changed")
    if body.status == "draft":
        raise HTTPException(400, "Invalid status")
    await db.services.update_one({"id": sid}, {"$set": {"status": body.status, "updated_at": now_iso()}})
    return await my_service(sid, u)


# ---------------------------------------------------------------------------
# Public marketplace (requires any logged-in user)
# ---------------------------------------------------------------------------
@api.get("/public/categories")
async def public_categories():
    cats = await db.categories.find({"active": True}, {"_id": 0}).sort("order", 1).to_list(200)
    return [{k: c.get(k) for k in ["id", "name", "slug", "description", "icon"]} for c in cats]


def matches_text(q: str, *values) -> bool:
    q = q.lower()
    return any(q in (v or "").lower() for v in values)


@api.get("/public/experts")
async def list_experts(q: str = "", category: str = "", language: str = "", max_price: Optional[float] = None,
                       available: bool = False, _: dict = Depends(current_user)):
    cats, pmap, grouped, _s = await public_experts_bundle()
    done = await completed_counts()
    out, keys = [], {}
    for uid, p in pmap.items():
        svcs = grouped[uid]
        e = public_expert(p, cats, svcs)
        if category and category not in [c["id"] for c in e["categories"]] and category not in [s["category_id"] for s in svcs]:
            continue
        if language and language.lower() not in [lang.lower() for lang in e["languages"]]:
            continue
        if max_price is not None and (e["starting_price"] is None or e["starting_price"] > max_price):
            continue
        if available and not e["available_now"]:
            continue
        if q and not (matches_text(q, e["full_name"], e["title"], *e["specializations"], *[c["name"] for c in e["categories"]])
                      or any(matches_text(q, s["title"], cats.get(s["category_id"], {}).get("name")) for s in svcs)):
            continue
        rel = 0
        if q:
            rel = 3 if matches_text(q, e["full_name"], e["title"]) else 2 if matches_text(q, *e["specializations"], *[c["name"] for c in e["categories"]]) else 1
        e["completed_services"] = done["experts"].get(uid, 0)
        keys[uid] = organic_key(p, done, rel)
        out.append(e)
    out.sort(key=lambda e: keys[e["id"]])
    return out


@api.get("/public/services")
async def list_services(q: str = "", category: str = "", max_price: Optional[float] = None, service_type: str = "",
                        _: dict = Depends(current_user)):
    cats, pmap, grouped, services = await public_experts_bundle()
    out = []
    for s in services:
        if category and s["category_id"] != category:
            continue
        if service_type and s["service_type"] != service_type:
            continue
        if max_price is not None and s["price"] > max_price:
            continue
        p = pmap[s["expert_id"]]
        if q and not matches_text(q, s["title"], s["description"], cats.get(s["category_id"], {}).get("name"), p.get("full_name")):
            continue
        out.append(public_service(s, cats, p))
    return out


@api.get("/public/languages")
async def list_languages(_: dict = Depends(current_user)):
    cats, pmap, grouped, _s = await public_experts_bundle()
    langs = sorted({lang for p in pmap.values() for lang in p.get("languages", [])}, key=str.lower)
    return langs


@api.get("/public/home")
async def home(_: dict = Depends(current_user)):
    cats, pmap, grouped, services = await public_experts_bundle()
    experts = [public_expert(p, cats, grouped[uid]) for uid, p in pmap.items()]
    experts.sort(key=lambda e: (e["full_name"] or "").lower())
    featured_svc_ids = (await db.settings.find_one({"key": "featured"}, {"_id": 0}) or {}).get("service_ids", [])
    from growth import home_extras
    return {
        **await home_extras((cats, pmap, grouped, services)),
        "categories": await public_categories(),
        "available_now": [e for e in experts if e["available_now"]][:12],
        "featured_experts": [e for e in experts if e["featured"]][:12],
        "experts": experts[:20],
        "featured_services": [public_service(s, cats, pmap[s["expert_id"]]) for s in services if s["id"] in featured_svc_ids][:10],
        "latest_services": [public_service(s, cats, pmap[s["expert_id"]]) for s in services][:10],
        "total_experts": len(experts),
    }


@api.get("/public/experts/{uid}")
async def expert_detail(uid: str, _: dict = Depends(current_user)):
    cats, pmap, grouped, _s = await public_experts_bundle()
    if uid not in pmap:
        raise HTTPException(404, "Expert not found")
    e = public_expert(pmap[uid], cats, grouped[uid])
    e["services"] = [public_service(s, cats) for s in grouped[uid]]
    return e


@api.get("/public/services/{sid}")
async def service_detail(sid: str, _: dict = Depends(current_user)):
    cats, pmap, grouped, services = await public_experts_bundle()
    s = next((x for x in services if x["id"] == sid), None)
    if not s:
        raise HTTPException(404, "Service not found")
    return public_service(s, cats, pmap[s["expert_id"]])


# ---------------------------------------------------------------------------
# Admin
# ---------------------------------------------------------------------------
admin_dep = require_role("admin")


async def admin_audit(admin: dict, action: str, target: str, details: dict):
    await db.audit_logs.insert_one({"id": new_id(), "admin_id": admin["id"], "admin_email": admin["email"], "action": action,
                                    "target": target, "details": details, "created_at": now_iso()})


@api.get("/admin/summary")
async def admin_summary(_: dict = Depends(admin_dep)):
    counts = {}
    for st in ["pending", "approved", "rejected", "suspended"]:
        counts[st] = await db.expert_profiles.count_documents({"status": st})
    return {
        "customers": await db.users.count_documents({"role": "customer"}),
        "customers_suspended": await db.users.count_documents({"role": "customer", "account_status": "suspended"}),
        "experts": await db.users.count_documents({"role": "expert"}),
        "expert_status": counts,
        "services_published": await db.services.count_documents({"status": "published", "hidden": {"$ne": True}}),
        "services_hidden": await db.services.count_documents({"hidden": True}),
        "categories": await db.categories.count_documents({}),
        "generated_at": now_iso(),
    }


async def admin_expert_view(p: dict, cats: dict) -> dict:
    u = await db.users.find_one({"id": p["user_id"]}, {"_id": 0}) or {}
    v = expert_self_view(p)
    v.update({"id": p["user_id"], "email": u.get("email"), "account_status": u.get("account_status"),
              "must_change_password": u.get("must_change_password"), "last_login_at": u.get("last_login_at"),
              "admin_notes": p.get("admin_notes", ""),
              "category_names": [cats[c]["name"] for c in p.get("categories", []) if c in cats],
              "service_count": await db.services.count_documents({"expert_id": p["user_id"], "status": {"$ne": "archived"}})})
    return v


@api.get("/admin/experts")
async def admin_experts(status: str = "", q: str = "", _: dict = Depends(admin_dep)):
    query = {}
    if status:
        query["status"] = status
    profs = await db.expert_profiles.find(query, {"_id": 0}).sort("created_at", -1).to_list(2000)
    cats = await category_map()
    out = [await admin_expert_view(p, cats) for p in profs]
    if q:
        out = [e for e in out if matches_text(q, e["full_name"], e["email"], e["title"])]
    return out


@api.post("/admin/experts")
async def admin_create_expert(body: CreateExpertIn, admin: dict = Depends(admin_dep)):
    email = body.email.lower()
    if await db.users.find_one({"email": email}):
        raise HTTPException(409, "An account with this email already exists")
    cats = await category_map()
    for c in body.categories:
        if c not in cats:
            raise HTTPException(422, "Invalid category")
    pw = temp_password()
    u = {"id": new_id(), "email": email, "password_hash": hash_pw(pw), "role": "expert", "full_name": body.full_name.strip(),
         "account_status": "active", "must_change_password": True, "token_version": 0, "created_at": now_iso(),
         "created_by": admin["id"]}
    await db.users.insert_one(u)
    await db.expert_profiles.insert_one({
        "user_id": u["id"], "full_name": u["full_name"], "title": "", "bio": "", "languages": [], "years_experience": 0,
        "specializations": [], "categories": body.categories, "location": "", "call_enabled": False, "chat_enabled": False,
        "available_now": False, "availability_notes": "", "status": "pending", "verified": False, "featured": False,
        "photo_version": 0, "created_at": now_iso(), "updated_at": now_iso()})
    p = await db.expert_profiles.find_one({"user_id": u["id"]}, {"_id": 0})
    await admin_audit(admin, "expert_create", email, {"categories": body.categories})
    return {"expert": await admin_expert_view(p, cats), "temporary_password": pw}


@api.get("/admin/experts/{uid}")
async def admin_expert(uid: str, _: dict = Depends(admin_dep)):
    p = await db.expert_profiles.find_one({"user_id": uid}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Expert not found")
    cats = await category_map()
    v = await admin_expert_view(p, cats)
    svcs = await db.services.find({"expert_id": uid}, {"_id": 0}).sort("updated_at", -1).to_list(500)
    v["services"] = [{**public_service(s, cats), "status": s["status"], "hidden": s.get("hidden", False)} for s in svcs]
    return v


@api.put("/admin/experts/{uid}")
async def admin_update_expert(uid: str, body: AdminExpertUpdate, admin: dict = Depends(admin_dep)):
    p = await db.expert_profiles.find_one({"user_id": uid}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Expert not found")
    data = {k: v for k, v in body.model_dump().items() if v is not None}
    if "verified" in data:
        raise HTTPException(400, "Use the verification review to approve or revoke the Verified badge")
    if "categories" in data:
        cats = await category_map()
        if any(c not in cats for c in data["categories"]):
            raise HTTPException(422, "Invalid category")
    if data.get("status") in ("rejected", "suspended", "pending"):
        data.setdefault("featured", False)
    if "verified" in data:
        data["verified_by"] = admin["id"] if data["verified"] else None
        data["verified_at"] = now_iso() if data["verified"] else None
    data["updated_at"] = now_iso()
    await db.expert_profiles.update_one({"user_id": uid}, {"$set": data})
    await admin_audit(admin, "expert_update", uid, {"before": {k: p.get(k) for k in data}, "after": data})
    if "full_name" in data:
        await db.users.update_one({"id": uid}, {"$set": {"full_name": data["full_name"]}})
    return await admin_expert(uid)


@api.post("/admin/users/{uid}/reset-password")
async def admin_reset_password(uid: str, admin: dict = Depends(admin_dep)):
    u = await db.users.find_one({"id": uid}, {"_id": 0})
    if not u or u["role"] == "admin":
        raise HTTPException(404, "User not found")
    pw = temp_password()
    await db.users.update_one({"id": uid}, {"$set": {"password_hash": hash_pw(pw), "must_change_password": True,
                              "token_version": u.get("token_version", 0) + 1, "password_reset_at": now_iso(),
                              "password_reset_by": admin["id"]}})
    await admin_audit(admin, "password_reset", u["email"], {})
    return {"temporary_password": pw, "email": u["email"]}


@api.post("/admin/users/{uid}/account-status")
async def admin_account_status(uid: str, body: AccountStatusIn, admin: dict = Depends(admin_dep)):
    u = await db.users.find_one({"id": uid}, {"_id": 0})
    if not u or u["role"] == "admin":
        raise HTTPException(404, "User not found")
    upd = {"account_status": body.account_status}
    if body.account_status == "suspended":
        upd["token_version"] = u.get("token_version", 0) + 1
    await db.users.update_one({"id": uid}, {"$set": upd})
    await admin_audit(admin, f"account_{body.account_status}", u["email"], {"role": u["role"]})
    if u["role"] == "expert":
        if body.account_status == "suspended":
            await db.expert_profiles.update_one({"user_id": uid}, {"$set": {"status": "suspended", "featured": False}})
    return {"id": uid, "account_status": body.account_status}


@api.get("/admin/customers")
async def admin_customers(q: str = "", _: dict = Depends(admin_dep)):
    users = await db.users.find({"role": "customer"}, {"_id": 0, "password_hash": 0}).sort("created_at", -1).to_list(5000)
    out = [{"id": x["id"], "email": x.get("email"), "phone": x.get("phone"), "full_name": x.get("full_name", ""), "account_status": x.get("account_status"),
            "created_at": x.get("created_at"), "last_login_at": x.get("last_login_at")} for x in users]
    if q:
        out = [c for c in out if matches_text(q, c["full_name"], c["email"], c["phone"])]
    return out


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


@api.get("/admin/categories")
async def admin_categories(_: dict = Depends(admin_dep)):
    return await db.categories.find({}, {"_id": 0}).sort("order", 1).to_list(500)


@api.post("/admin/categories")
async def admin_create_category(body: CategoryIn, _: dict = Depends(admin_dep)):
    slug = slugify(body.name)
    if await db.categories.find_one({"slug": slug}):
        raise HTTPException(409, "Category already exists")
    c = {**body.model_dump(), "id": new_id(), "slug": slug, "created_at": now_iso()}
    await db.categories.insert_one(c)
    c.pop("_id", None)
    return c


@api.put("/admin/categories/{cid}")
async def admin_update_category(cid: str, body: CategoryIn, _: dict = Depends(admin_dep)):
    res = await db.categories.update_one({"id": cid}, {"$set": body.model_dump()})
    if res.matched_count != 1:
        raise HTTPException(404, "Category not found")
    return await db.categories.find_one({"id": cid}, {"_id": 0})


@api.get("/admin/services")
async def admin_services(status: str = "", q: str = "", _: dict = Depends(admin_dep)):
    query = {}
    if status == "hidden":
        query["hidden"] = True
    elif status:
        query["status"] = status
    cats = await category_map()
    svcs = await db.services.find(query, {"_id": 0}).sort("updated_at", -1).to_list(5000)
    profs = {p["user_id"]: p for p in await db.expert_profiles.find({}, {"_id": 0}).to_list(5000)}
    out = []
    for s in svcs:
        v = public_service(s, cats)
        v.update({"status": s["status"], "hidden": s.get("hidden", False), "moderation_reason": s.get("moderation_reason", ""),
                  "expert_name": profs.get(s["expert_id"], {}).get("full_name", "")})
        out.append(v)
    if q:
        out = [s for s in out if matches_text(q, s["title"], s["expert_name"], s["category_name"])]
    return out


@api.post("/admin/services/{sid}/moderation")
async def admin_moderate(sid: str, body: ModerationIn, _: dict = Depends(admin_dep)):
    res = await db.services.update_one({"id": sid}, {"$set": {"hidden": body.hidden, "moderation_reason": body.reason,
                                                              "moderated_at": now_iso()}})
    if res.matched_count != 1:
        raise HTTPException(404, "Service not found")
    return {"id": sid, "hidden": body.hidden}


@api.post("/admin/services/{sid}/feature")
async def admin_feature_service(sid: str, body: FeatureIn, _: dict = Depends(admin_dep)):
    if not await db.services.find_one({"id": sid}):
        raise HTTPException(404, "Service not found")
    op = "$addToSet" if body.featured else "$pull"
    await db.settings.update_one({"key": "featured"}, {op: {"service_ids": sid}}, upsert=True)
    return {"id": sid, "featured": body.featured}


@api.get("/admin/settings")
async def admin_get_settings(_: dict = Depends(admin_dep)):
    s = await support_info()
    s["featured_service_ids"] = (await db.settings.find_one({"key": "featured"}, {"_id": 0}) or {}).get("service_ids", [])
    return s


@api.put("/admin/settings")
async def admin_put_settings(body: SettingsIn, _: dict = Depends(admin_dep)):
    await db.settings.update_one({"key": "support"}, {"$set": {**body.model_dump(), "updated_at": now_iso()}}, upsert=True)
    return await admin_get_settings()


# ---------------------------------------------------------------------------
# Startup / seed
# ---------------------------------------------------------------------------
DEFAULT_CATEGORIES = [
    ("Astrology", "planet-outline", "Vedic & western birth chart guidance"),
    ("Tarot", "albums-outline", "Card readings for clarity and direction"),
    ("Numerology", "keypad-outline", "Insights from the numbers in your life"),
    ("Vastu", "compass-outline", "Harmonise your home and workspace"),
    ("Pandit and Puja Services", "flame-outline", "Rituals, pujas and ceremonies"),
    ("Counselling", "chatbubbles-outline", "Professional emotional support"),
    ("Companionship and Friendly Listening", "heart-outline", "A kind ear when you need one"),
]


@app.on_event("startup")
async def startup():
    info = await db.users.index_information()
    if "email_1" in info and not info["email_1"].get("partialFilterExpression"):
        await db.users.drop_index("email_1")
    await db.users.create_index("email", unique=True, partialFilterExpression={"email": {"$type": "string"}})
    await db.users.create_index("phone", unique=True, partialFilterExpression={"phone": {"$type": "string"}})
    await db.users.create_index("id", unique=True)
    await db.expert_profiles.create_index("user_id", unique=True)
    await db.customer_profiles.create_index("user_id", unique=True)
    await db.services.create_index("id", unique=True)
    await db.categories.create_index("slug", unique=True)
    await db.rate_limits.create_index([("key", 1), ("win", 1)], unique=True)
    await db.rate_limits.create_index("at", expireAfterSeconds=7200)
    email = os.environ["ADMIN_EMAIL"].lower()
    if not await db.users.find_one({"email": email}):
        await db.users.insert_one({"id": new_id(), "email": email, "password_hash": hash_pw(os.environ["ADMIN_PASSWORD"]),
                                   "role": "admin", "full_name": "Saarthi Admin", "account_status": "active",
                                   "must_change_password": False, "token_version": 0, "created_at": now_iso()})
        logger.info("Seeded admin account")
    for i, (name, icon, desc) in enumerate(DEFAULT_CATEGORIES):
        slug = slugify(name)
        if not await db.categories.find_one({"slug": slug}):
            await db.categories.insert_one({"id": new_id(), "name": name, "slug": slug, "icon": icon, "description": desc,
                                            "active": True, "order": i, "created_at": now_iso()})
    try:
        await run_in_threadpool(init_storage)
        logger.info("Object storage ready")
    except Exception as e:
        logger.error(f"Storage init failed: {e}")


from finance import router as finance_router, finance_startup  # noqa: E402
from sessions import router as sessions_router, sessions_startup  # noqa: E402
from growth import router as growth_router, growth_startup  # noqa: E402
from push import router as push_router  # noqa: E402
from reviews import router as reviews_router, reviews_startup  # noqa: E402

app.include_router(api)
app.include_router(finance_router)
app.include_router(sessions_router)
app.include_router(growth_router)
app.include_router(push_router)
app.include_router(reviews_router)
app.add_event_handler("startup", reviews_startup)
app.add_event_handler("startup", finance_startup)
app.add_event_handler("startup", sessions_startup)
app.add_event_handler("startup", growth_startup)
app.add_middleware(CORSMiddleware, allow_credentials=False, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.on_event("shutdown")
async def shutdown_db_client():
    client.close()
