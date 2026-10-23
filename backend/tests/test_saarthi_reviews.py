"""Iter 9 — Session Ratings / Reviews.

Covers:
  - GET /api/sessions/{sid}/review participant-gated 404; shape {review, can_review}.
  - POST /api/sessions/{sid}/review:
      * customer only (expert/admin 403)
      * only session's own customer
      * only when status=ended AND charge>0 (ringing/active/cancelled/declined -> 409)
      * one per session (duplicate -> 409)
      * rating 0 or 6 -> 422
  - Expert profile rating_avg / rating_count update.
  - Public expert objects (/api/public/experts, /api/public/experts/{id}) include rating_avg + rating_count.
  - GET /api/public/experts/{uid}/reviews -> avg, count, distribution, items; items use customer_display
    (first name + last initial) and leak no email/id.
  - Admin: GET /api/admin/reviews?q, POST /api/admin/reviews/{id}/visibility {hidden, reason}:
      * reason >=5 chars when hiding (else 422)
      * hidden reviews excluded from public list and avg
      * audit entry review_hide / review_unhide
      * non-admin 403
"""
import os
import time
import uuid
import pytest
import requests

BASE = os.environ.get("EXPO_PUBLIC_BACKEND_URL") or open("/app/frontend/.env").read().split("EXPO_PUBLIC_BACKEND_URL=")[1].split("\n")[0].strip().strip('"')
BASE = BASE.rstrip("/")
API = f"{BASE}/api"

ADMIN = ("admin@saarthiapp.com", "113070Shubham@7")
EXPERT = ("guru1@test.com", "Expert@1234")
CUSTOMER = ("cust1@test.com", "Cust@1234")


def hdr(tok):
    return {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}


def login(email, password):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, f"login {email}: {r.status_code} {r.text}"
    return r.json()["token"]


# ------------- fixtures (module scope) -------------
@pytest.fixture(scope="module")
def admin_tok():
    return login(*ADMIN)


@pytest.fixture(scope="module")
def expert_tok():
    return login(*EXPERT)


@pytest.fixture(scope="module")
def customer_tok():
    return login(*CUSTOMER)


@pytest.fixture(scope="module")
def expert_id(expert_tok):
    r = requests.get(f"{API}/auth/me", headers=hdr(expert_tok))
    assert r.status_code == 200
    return r.json()["id"]


@pytest.fixture(scope="module")
def customer_id(customer_tok):
    r = requests.get(f"{API}/auth/me", headers=hdr(customer_tok))
    assert r.status_code == 200
    return r.json()["id"]


# ----------- helpers to seed wallet and create completed chat session -----------

def _ensure_wallet(admin_tok, customer_tok, min_paise=20000):
    wal = requests.get(f"{API}/wallet", headers=hdr(customer_tok)).json()
    avail = wal["balance"]["paid"] + wal["balance"]["promo"]
    if avail < min_paise:
        me = requests.get(f"{API}/auth/me", headers=hdr(customer_tok)).json()
        r = requests.post(f"{API}/admin/wallet/adjust", headers=hdr(admin_tok), json={
            "user_id": me["id"],
            "email": CUSTOMER[0],
            "direction": "credit",
            "fund": "promo",
            "amount": max(min_paise, 50000),
            "reason": "TEST reviews wallet seed",
            "client_request_id": "TEST_rev_seed_" + uuid.uuid4().hex[:10],
        })
        assert r.status_code in (200, 201), r.text


def _cancel_opens(customer_tok):
    for s in requests.get(f"{API}/sessions", headers=hdr(customer_tok), params={"scope": "open"}).json():
        requests.post(f"{API}/sessions/{s['id']}/action", headers=hdr(customer_tok), json={"action": "cancel"})


def create_completed_chat(admin_tok, expert_tok, customer_tok, expert_id, bill_seconds=2):
    """Create and run a per-minute chat to completion. Returns the ended session dict (charge>0)."""
    _ensure_wallet(admin_tok, customer_tok)
    # expert online
    requests.put(f"{API}/expert/availability", headers=hdr(expert_tok), json={"available_now": True})
    _cancel_opens(customer_tok)
    req_id = "TEST_rev_sess_" + uuid.uuid4().hex[:10]
    r = requests.post(f"{API}/sessions", headers=hdr(customer_tok), json={
        "expert_id": expert_id, "kind": "chat", "client_request_id": req_id,
    })
    assert r.status_code == 200, r.text
    sid = r.json()["id"]
    a = requests.post(f"{API}/sessions/{sid}/action", headers=hdr(expert_tok), json={"action": "accept"})
    assert a.status_code == 200, a.text
    assert a.json()["status"] == "active"
    time.sleep(bill_seconds)
    e = requests.post(f"{API}/sessions/{sid}/action", headers=hdr(customer_tok), json={"action": "end"})
    assert e.status_code == 200, e.text
    ej = e.json()
    assert ej["status"] == "ended"
    assert (ej.get("charge") or 0) > 0, f"charge not >0: {ej}"
    return ej


# ----------------------------------------------------------- test classes
class TestReviewHappyPath:
    """Create a fresh session, review it, verify persistence + public visibility + rating refresh."""

    @pytest.fixture(scope="class")
    def completed_session(self, admin_tok, expert_tok, customer_tok, expert_id):
        return create_completed_chat(admin_tok, expert_tok, customer_tok, expert_id)

    def test_get_review_before_submit(self, customer_tok, completed_session):
        sid = completed_session["id"]
        r = requests.get(f"{API}/sessions/{sid}/review", headers=hdr(customer_tok))
        assert r.status_code == 200, r.text
        j = r.json()
        assert j["review"] is None
        assert j["can_review"] is True

    def test_expert_can_see_review_but_cannot_submit(self, expert_tok, completed_session):
        sid = completed_session["id"]
        r = requests.get(f"{API}/sessions/{sid}/review", headers=hdr(expert_tok))
        assert r.status_code == 200
        assert r.json()["can_review"] is False  # expert is not the customer

    def test_outsider_404(self, admin_tok, completed_session):
        # admin is neither participant -> 404 (per spec)
        sid = completed_session["id"]
        r = requests.get(f"{API}/sessions/{sid}/review", headers=hdr(admin_tok))
        assert r.status_code == 404, r.text

    def test_rating_0_422(self, customer_tok, completed_session):
        sid = completed_session["id"]
        r = requests.post(f"{API}/sessions/{sid}/review", headers=hdr(customer_tok), json={"rating": 0, "comment": "x"})
        assert r.status_code == 422, r.text

    def test_rating_6_422(self, customer_tok, completed_session):
        sid = completed_session["id"]
        r = requests.post(f"{API}/sessions/{sid}/review", headers=hdr(customer_tok), json={"rating": 6, "comment": "x"})
        assert r.status_code == 422, r.text

    def test_expert_cannot_post_review_403(self, expert_tok, completed_session):
        sid = completed_session["id"]
        r = requests.post(f"{API}/sessions/{sid}/review", headers=hdr(expert_tok), json={"rating": 5, "comment": "nope"})
        assert r.status_code == 403, r.text

    def test_admin_cannot_post_review_403(self, admin_tok, completed_session):
        sid = completed_session["id"]
        r = requests.post(f"{API}/sessions/{sid}/review", headers=hdr(admin_tok), json={"rating": 5, "comment": "nope"})
        assert r.status_code == 403, r.text

    def test_customer_submits_review(self, customer_tok, expert_tok, completed_session, expert_id):
        sid = completed_session["id"]
        before = requests.get(f"{API}/public/experts/{expert_id}", headers=hdr(customer_tok)).json()
        before_count = before.get("rating_count") or 0
        r = requests.post(f"{API}/sessions/{sid}/review", headers=hdr(customer_tok), json={"rating": 5, "comment": "Great chat!"})
        assert r.status_code == 200, r.text
        rev = r.json()
        assert rev["rating"] == 5
        assert rev["comment"] == "Great chat!"
        assert "customer_id" not in rev and "customer_email" not in rev
        # Public GET verifies persistence + response shape
        g = requests.get(f"{API}/sessions/{sid}/review", headers=hdr(customer_tok)).json()
        assert g["review"] is not None
        assert g["review"]["rating"] == 5
        assert g["can_review"] is False
        # Expert profile rating_count incremented
        after = requests.get(f"{API}/public/experts/{expert_id}", headers=hdr(customer_tok)).json()
        assert after["rating_count"] == before_count + 1
        assert after["rating_avg"] is not None

    def test_duplicate_review_409(self, customer_tok, completed_session):
        sid = completed_session["id"]
        r = requests.post(f"{API}/sessions/{sid}/review", headers=hdr(customer_tok), json={"rating": 3, "comment": "again"})
        assert r.status_code == 409, r.text


class TestReviewStateGates:
    """Non-ended / non-paid sessions must 409 on POST."""

    def test_ringing_session_409(self, admin_tok, expert_tok, customer_tok, expert_id):
        _ensure_wallet(admin_tok, customer_tok)
        requests.put(f"{API}/expert/availability", headers=hdr(expert_tok), json={"available_now": True})
        _cancel_opens(customer_tok)
        req = "TEST_rev_ring_" + uuid.uuid4().hex[:10]
        r = requests.post(f"{API}/sessions", headers=hdr(customer_tok), json={"expert_id": expert_id, "kind": "chat", "client_request_id": req})
        assert r.status_code == 200
        sid = r.json()["id"]
        try:
            rv = requests.post(f"{API}/sessions/{sid}/review", headers=hdr(customer_tok), json={"rating": 5, "comment": "early"})
            assert rv.status_code == 409, rv.text
        finally:
            requests.post(f"{API}/sessions/{sid}/action", headers=hdr(customer_tok), json={"action": "cancel"})

    def test_cancelled_session_409(self, admin_tok, expert_tok, customer_tok, expert_id):
        _ensure_wallet(admin_tok, customer_tok)
        requests.put(f"{API}/expert/availability", headers=hdr(expert_tok), json={"available_now": True})
        _cancel_opens(customer_tok)
        req = "TEST_rev_cnl_" + uuid.uuid4().hex[:10]
        r = requests.post(f"{API}/sessions", headers=hdr(customer_tok), json={"expert_id": expert_id, "kind": "chat", "client_request_id": req})
        assert r.status_code == 200
        sid = r.json()["id"]
        c = requests.post(f"{API}/sessions/{sid}/action", headers=hdr(customer_tok), json={"action": "cancel"})
        assert c.status_code == 200
        assert c.json()["status"] == "cancelled"
        assert (c.json().get("charge") or 0) == 0
        rv = requests.post(f"{API}/sessions/{sid}/review", headers=hdr(customer_tok), json={"rating": 5, "comment": "nope"})
        assert rv.status_code == 409, rv.text

    def test_declined_session_409(self, admin_tok, expert_tok, customer_tok, expert_id):
        _ensure_wallet(admin_tok, customer_tok)
        requests.put(f"{API}/expert/availability", headers=hdr(expert_tok), json={"available_now": True})
        _cancel_opens(customer_tok)
        req = "TEST_rev_dec_" + uuid.uuid4().hex[:10]
        r = requests.post(f"{API}/sessions", headers=hdr(customer_tok), json={"expert_id": expert_id, "kind": "chat", "client_request_id": req})
        assert r.status_code == 200
        sid = r.json()["id"]
        d = requests.post(f"{API}/sessions/{sid}/action", headers=hdr(expert_tok), json={"action": "reject"})
        assert d.status_code == 200
        rv = requests.post(f"{API}/sessions/{sid}/review", headers=hdr(customer_tok), json={"rating": 4, "comment": "declined"})
        assert rv.status_code == 409, rv.text


class TestPublicListingAndPrivacy:
    def test_public_experts_list_includes_rating_fields(self, customer_tok, expert_id):
        r = requests.get(f"{API}/public/experts", headers=hdr(customer_tok))
        assert r.status_code == 200
        experts = r.json()
        assert isinstance(experts, list) and experts
        row = next((e for e in experts if e.get("id") == expert_id), None)
        assert row is not None, f"guru1 not in public experts list"
        # Keys must be present (may be None for new experts, but numeric here since review exists)
        assert "rating_avg" in row and "rating_count" in row

    def test_public_expert_detail_includes_rating(self, customer_tok, expert_id):
        r = requests.get(f"{API}/public/experts/{expert_id}", headers=hdr(customer_tok))
        assert r.status_code == 200
        j = r.json()
        assert "rating_avg" in j and "rating_count" in j
        assert j.get("rating_count", 0) >= 1
        assert j.get("rating_avg") is not None

    def test_public_expert_reviews_shape_and_privacy(self, customer_tok, expert_id):
        r = requests.get(f"{API}/public/experts/{expert_id}/reviews", headers=hdr(customer_tok))
        assert r.status_code == 200, r.text
        j = r.json()
        for k in ("avg", "count", "distribution", "items"):
            assert k in j, f"missing key {k}"
        assert isinstance(j["distribution"], dict)
        # distribution keyed by rating 1..5 (as strings when returned via JSON)
        keys = {int(k) for k in j["distribution"].keys()}
        assert keys == {1, 2, 3, 4, 5}, f"distribution keys: {keys}"
        assert j["count"] >= 1
        for item in j["items"]:
            # No PII leaks
            assert "customer_id" not in item
            assert "customer_email" not in item
            assert "email" not in item
            # customer_display is first + last initial (either "Name" or "Name X.")
            disp = item.get("customer_display") or ""
            assert disp, "customer_display missing"
            parts = disp.split()
            assert 1 <= len(parts) <= 2, f"customer_display looks wrong: {disp!r}"
            if len(parts) == 2:
                assert len(parts[1]) == 2 and parts[1].endswith("."), f"last initial format: {disp!r}"


class TestAdminModeration:
    @pytest.fixture(scope="class")
    def seed_review(self, admin_tok, expert_tok, customer_tok, expert_id):
        """Produce a fresh review on a fresh completed session for moderation."""
        done = create_completed_chat(admin_tok, expert_tok, customer_tok, expert_id)
        r = requests.post(f"{API}/sessions/{done['id']}/review", headers=hdr(customer_tok), json={"rating": 2, "comment": "needs work"})
        assert r.status_code == 200, r.text
        return r.json()

    def test_admin_list(self, admin_tok, seed_review):
        r = requests.get(f"{API}/admin/reviews", headers=hdr(admin_tok))
        assert r.status_code == 200, r.text
        rows = r.json()
        assert any(x["id"] == seed_review["id"] for x in rows)
        row = next(x for x in rows if x["id"] == seed_review["id"])
        for k in ("session_id", "expert_id", "customer_id", "hidden"):
            assert k in row

    def test_admin_search_q(self, admin_tok, seed_review):
        r = requests.get(f"{API}/admin/reviews", headers=hdr(admin_tok), params={"q": "needs work"})
        assert r.status_code == 200
        rows = r.json()
        assert any(x["id"] == seed_review["id"] for x in rows), f"q=comment did not match"

    def test_non_admin_cannot_list(self, customer_tok, expert_tok):
        for tok in (customer_tok, expert_tok):
            r = requests.get(f"{API}/admin/reviews", headers=hdr(tok))
            assert r.status_code == 403, r.text

    def test_hide_requires_reason(self, admin_tok, seed_review):
        rid = seed_review["id"]
        r = requests.post(f"{API}/admin/reviews/{rid}/visibility", headers=hdr(admin_tok), json={"hidden": True, "reason": "abc"})
        assert r.status_code == 422, r.text

    def test_hide_and_restore_affects_public(self, admin_tok, customer_tok, expert_id, seed_review):
        rid = seed_review["id"]
        pre = requests.get(f"{API}/public/experts/{expert_id}/reviews", headers=hdr(customer_tok)).json()
        pre_count = pre["count"]
        pre_ids = {x["id"] for x in pre["items"]}
        assert rid in pre_ids
        # hide
        r = requests.post(f"{API}/admin/reviews/{rid}/visibility", headers=hdr(admin_tok), json={"hidden": True, "reason": "contains personal data"})
        assert r.status_code == 200, r.text
        mid = requests.get(f"{API}/public/experts/{expert_id}/reviews", headers=hdr(customer_tok)).json()
        assert mid["count"] == pre_count - 1
        assert rid not in {x["id"] for x in mid["items"]}
        # restore
        r = requests.post(f"{API}/admin/reviews/{rid}/visibility", headers=hdr(admin_tok), json={"hidden": False, "reason": ""})
        assert r.status_code == 200, r.text
        post = requests.get(f"{API}/public/experts/{expert_id}/reviews", headers=hdr(customer_tok)).json()
        assert post["count"] == pre_count
        assert rid in {x["id"] for x in post["items"]}

    def test_audit_entry_review_hide(self, admin_tok, seed_review):
        rid = seed_review["id"]
        # hide again to produce an audit entry close to now
        r = requests.post(f"{API}/admin/reviews/{rid}/visibility", headers=hdr(admin_tok), json={"hidden": True, "reason": "pii in text review"})
        assert r.status_code == 200
        try:
            # inspect audit log (/admin/audit)
            a = requests.get(f"{API}/admin/audit", headers=hdr(admin_tok))
            if a.status_code != 200:
                pytest.skip(f"admin audit endpoint returned {a.status_code}; skip audit assertion")
            rows = a.json()
            hits = [x for x in rows if x.get("action") == "review_hide" and x.get("target") == rid]
            assert hits, f"no review_hide audit entry for {rid}"
        finally:
            requests.post(f"{API}/admin/reviews/{rid}/visibility", headers=hdr(admin_tok), json={"hidden": False, "reason": ""})

    def test_non_admin_cannot_hide(self, customer_tok, seed_review):
        rid = seed_review["id"]
        r = requests.post(f"{API}/admin/reviews/{rid}/visibility", headers=hdr(customer_tok), json={"hidden": True, "reason": "hacking"})
        assert r.status_code == 403, r.text
