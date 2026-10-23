"""Iter 8 — Background ringing via push notifications.

Covers:
 - POST /api/register-push requires auth (401 without), 403 when user_id != caller,
   and in preview with placeholder EMERGENT_PUSH_KEY the relay returns 401 so the
   endpoint maps that to 500 (expected: documented preview behaviour).
 - POST /api/sessions still returns 200 quickly and creates a ringing session even
   though push_incoming is scheduled as a background task (its failure must NOT
   block session creation). Expert sees it on /sessions?scope=open; customer can
   cancel; expert can accept/decline. Backend log must contain the non-blocking
   "Push failed" warning.
"""
import os
import re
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


def login(email, pwd):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pwd}, timeout=15)
    assert r.status_code == 200, f"login {email}: {r.status_code} {r.text}"
    return r.json()


@pytest.fixture(scope="module")
def admin_tok():
    return login(*ADMIN)["token"]


@pytest.fixture(scope="module")
def expert():
    j = login(*EXPERT)
    return j["token"], j["user"]


@pytest.fixture(scope="module")
def customer():
    j = login(*CUSTOMER)
    return j["token"], j["user"]


# ------------------------------------------------------------------ /register-push
class TestRegisterPush:
    def test_unauth_401(self):
        r = requests.post(f"{API}/register-push",
                          json={"user_id": "x", "platform": "android", "device_token": "tok"},
                          timeout=15)
        assert r.status_code == 401, r.text

    def test_wrong_user_id_403(self, customer):
        ct, cu = customer
        r = requests.post(f"{API}/register-push", headers=hdr(ct),
                          json={"user_id": "someone-else", "platform": "android", "device_token": "tok"},
                          timeout=15)
        assert r.status_code == 403, r.text

    def test_placeholder_key_returns_500(self, expert):
        """With placeholder EMERGENT_PUSH_KEY the relay returns 401 ->
        endpoint maps to HTTP 500 'EMERGENT_PUSH_KEY missing or invalid'.
        This is the documented preview behaviour, not a product bug."""
        et, eu = expert
        r = requests.post(f"{API}/register-push", headers=hdr(et),
                          json={"user_id": eu["id"], "platform": "android", "device_token": "TEST_tok_" + uuid.uuid4().hex[:10]},
                          timeout=20)
        # Accept 500 (relay 401 -> remapped) or 201 if the key were real; must not be 403/401
        assert r.status_code in (201, 500), r.text
        assert r.status_code != 401 and r.status_code != 403


# ------------------------------------------------------------------ sessions still work (push is non-blocking)
class TestSessionsPushNonBlocking:
    def _cleanup_open(self, tok):
        for s in requests.get(f"{API}/sessions", headers=hdr(tok), params={"scope": "open"}, timeout=15).json():
            action = "cancel" if s["status"] == "ringing" else "end"
            requests.post(f"{API}/sessions/{s['id']}/action", headers=hdr(tok), json={"action": action}, timeout=15)

    def test_customer_start_chat_session_returns_200_quickly(self, expert, customer):
        et, eu = expert
        ct, cu = customer
        # Expert available
        requests.put(f"{API}/expert/availability", headers=hdr(et), json={"available_now": True}, timeout=15)
        self._cleanup_open(ct)

        req_id = "TEST_push_" + uuid.uuid4().hex[:10]
        t0 = time.monotonic()
        r = requests.post(f"{API}/sessions", headers=hdr(ct),
                          json={"expert_id": eu["id"], "kind": "chat", "client_request_id": req_id},
                          timeout=15)
        dt = time.monotonic() - t0
        assert r.status_code == 200, r.text
        s = r.json()
        assert s["status"] == "ringing"
        # push_incoming runs as asyncio.create_task; response must come back fast
        assert dt < 10.0, f"session POST took {dt:.1f}s — push should be non-blocking"

        # Expert sees ringing session in open list
        olist = requests.get(f"{API}/sessions", headers=hdr(et), params={"scope": "open"}, timeout=15).json()
        assert any(x["id"] == s["id"] and x["status"] == "ringing" for x in olist), \
            "expert didn't see the ringing session"

        # Customer cancels
        c = requests.post(f"{API}/sessions/{s['id']}/action", headers=hdr(ct), json={"action": "cancel"}, timeout=15)
        assert c.status_code == 200
        assert c.json()["status"] == "cancelled"

    def test_voice_session_also_rings_without_crash(self, expert, customer):
        et, eu = expert
        ct, cu = customer
        requests.put(f"{API}/expert/availability", headers=hdr(et), json={"available_now": True}, timeout=15)
        self._cleanup_open(ct)
        req_id = "TEST_pushv_" + uuid.uuid4().hex[:10]
        r = requests.post(f"{API}/sessions", headers=hdr(ct),
                          json={"expert_id": eu["id"], "kind": "voice", "client_request_id": req_id},
                          timeout=15)
        assert r.status_code == 200, r.text
        sid = r.json()["id"]
        # expert decline
        d = requests.post(f"{API}/sessions/{sid}/action", headers=hdr(et), json={"action": "reject"}, timeout=15)
        assert d.status_code == 200
        assert d.json()["status"] == "rejected"

    def test_backend_log_shows_nonblocking_push_warning(self):
        """Scan supervisor backend log for the 'Push failed (non-blocking)' warning emitted
        by push_incoming when the relay returns 401 (placeholder key)."""
        import glob
        logs = sorted(glob.glob("/var/log/supervisor/backend.*.log"))
        assert logs, "no backend logs found"
        found = False
        for p in logs[-4:]:
            try:
                with open(p, errors="ignore") as f:
                    data = f.read()
                if "Push failed (non-blocking)" in data:
                    found = True
                    break
            except OSError:
                pass
        # It is possible no new sessions were ever started on this fresh pod; we have just
        # created several above so this should trip. If not, it's a signal the warning path
        # is unreachable or logger level is too high.
        assert found, "expected 'Push failed (non-blocking)' warning in backend log after session creation"
