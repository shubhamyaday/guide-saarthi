"""Iter 7 — Live rates, package sessions, phone-based auth.

Covers:
 - Expert Live rates GET/PUT (call/chat enabled + per-minute paise), validation (enabled with rate 0 -> 422),
   customer forbidden (403), public expert reflects rates.
 - Package sessions: /sessions/quote with service_id returns package{price,duration_minutes}; POST /sessions
   with service_id ringing; on expert accept max_seconds = duration*60 or 86400 (unlimited); on end charge
   fixed package price only if billing_started; cancel while ringing -> 0 charge; insufficient balance -> 402.
 - Auth: register with phone-only works; email-only works; neither -> 422; duplicate phone -> 409. Login
   accepts phone (10-digit and +91...) in the email field.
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


def hdr(tok): return {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}


def login(email, password):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, f"login {email}: {r.status_code} {r.text}"
    return r.json()["token"]


@pytest.fixture(scope="module")
def admin_tok(): return login(*ADMIN)


@pytest.fixture(scope="module")
def expert_tok(): return login(*EXPERT)


@pytest.fixture(scope="module")
def customer_tok(): return login(*CUSTOMER)


@pytest.fixture(scope="module")
def expert_id(expert_tok):
    r = requests.get(f"{API}/auth/me", headers=hdr(expert_tok))
    assert r.status_code == 200
    return r.json()["id"]


# ---------------------------------------------------------------- live rates
class TestLiveRates:
    def test_get_live_rates_expert(self, expert_tok):
        r = requests.get(f"{API}/expert/live-rates", headers=hdr(expert_tok))
        assert r.status_code == 200
        j = r.json()
        for k in ("call_enabled", "call_rate", "chat_enabled", "chat_rate"):
            assert k in j
        assert isinstance(j["call_rate"], (int, float))
        self.initial = j

    def test_customer_forbidden(self, customer_tok):
        r = requests.get(f"{API}/expert/live-rates", headers=hdr(customer_tok))
        assert r.status_code in (403, 404)
        r2 = requests.put(f"{API}/expert/live-rates", headers=hdr(customer_tok), json={"call_enabled": True, "call_rate": 20, "chat_enabled": True, "chat_rate": 10})
        assert r2.status_code in (403, 404)

    def test_enabled_with_zero_rate_422(self, expert_tok):
        r = requests.put(f"{API}/expert/live-rates", headers=hdr(expert_tok), json={"call_enabled": True, "call_rate": 0, "chat_enabled": False, "chat_rate": 0})
        assert r.status_code == 422, r.text

    def test_put_live_rates_and_persist(self, expert_tok):
        # read current to restore later
        pre = requests.get(f"{API}/expert/live-rates", headers=hdr(expert_tok)).json()
        payload = {"call_enabled": True, "call_rate": 22, "chat_enabled": True, "chat_rate": 11}
        r = requests.put(f"{API}/expert/live-rates", headers=hdr(expert_tok), json=payload)
        assert r.status_code == 200, r.text
        j = r.json()
        assert j["call_enabled"] is True and j["call_rate"] == 22
        assert j["chat_enabled"] is True and j["chat_rate"] == 11
        # GET verifies persistence
        g = requests.get(f"{API}/expert/live-rates", headers=hdr(expert_tok)).json()
        assert g["call_rate"] == 22 and g["chat_rate"] == 11
        # restore
        requests.put(f"{API}/expert/live-rates", headers=hdr(expert_tok), json={"call_enabled": bool(pre.get("call_enabled")), "call_rate": pre.get("call_rate") or 0, "chat_enabled": bool(pre.get("chat_enabled")), "chat_rate": pre.get("chat_rate") or 0})

    def test_public_expert_exposes_rates(self, expert_tok, customer_tok, expert_id):
        # make sure rates set
        requests.put(f"{API}/expert/live-rates", headers=hdr(expert_tok), json={"call_enabled": True, "call_rate": 20, "chat_enabled": True, "chat_rate": 10})
        r = requests.get(f"{API}/public/experts/{expert_id}", headers=hdr(customer_tok))
        assert r.status_code == 200, r.text
        j = r.json()
        assert j.get("call_rate") == 20
        assert j.get("chat_rate") == 10


# ---------------------------------------------------------------- auth phone
class TestAuthPhoneEmail:
    def _reg_payload(self, email=None, phone=None):
        return {
            "email": email,
            "phone": phone,
            "password": "Pass1234",
            "full_name": "TEST_User",
            "dob": "1995-05-05",
            "birth_time": None,
            "birth_time_unknown": True,
            "sex": "other",
            "birthplace": "Delhi",
        }

    def test_register_phone_only(self):
        phone = "9" + str(int(time.time()))[-9:]  # 10 digits
        r = requests.post(f"{API}/auth/register", json=self._reg_payload(phone=phone))
        # may be IP rate-limited (429) in CI
        if r.status_code == 429:
            pytest.skip("register ip-rate limited; skip")
        assert r.status_code == 200, r.text
        u = r.json()["user"]
        assert u.get("phone", "").endswith(phone[-9:])
        assert u.get("email") in (None, "")
        self.__class__.phone_user = (u, phone)

    def test_register_email_only(self):
        em = f"TEST_eo_{uuid.uuid4().hex[:6]}@example.com"
        r = requests.post(f"{API}/auth/register", json=self._reg_payload(email=em))
        if r.status_code == 429:
            pytest.skip("register ip-rate limited; skip")
        assert r.status_code == 200, r.text
        assert r.json()["user"]["email"].lower() == em.lower()

    def test_register_neither_fails(self):
        r = requests.post(f"{API}/auth/register", json=self._reg_payload())
        # pydantic validation OR 400 depending on implementation
        assert r.status_code in (400, 422), r.text

    def test_register_duplicate_phone_409(self):
        if not hasattr(self.__class__, "phone_user"):
            pytest.skip("phone-only registration skipped")
        _, phone = self.__class__.phone_user
        r = requests.post(f"{API}/auth/register", json=self._reg_payload(phone=phone))
        if r.status_code == 429:
            pytest.skip("register ip-rate limited; skip")
        assert r.status_code == 409, r.text

    def test_login_with_10_digit_phone(self):
        if not hasattr(self.__class__, "phone_user"):
            pytest.skip("phone-only registration skipped")
        _, phone = self.__class__.phone_user
        r = requests.post(f"{API}/auth/login", json={"email": phone, "password": "Pass1234"})
        assert r.status_code == 200, r.text

    def test_login_with_plus91_phone(self):
        if not hasattr(self.__class__, "phone_user"):
            pytest.skip("phone-only registration skipped")
        _, phone = self.__class__.phone_user
        r = requests.post(f"{API}/auth/login", json={"email": f"+91{phone}", "password": "Pass1234"})
        assert r.status_code == 200, r.text

    def test_email_login_still_works(self):
        r = requests.post(f"{API}/auth/login", json={"email": CUSTOMER[0], "password": CUSTOMER[1]})
        assert r.status_code == 200


# ---------------------------------------------------------------- package session
class TestPackageSession:
    @pytest.fixture(scope="class")
    def chat_pkg(self, expert_tok):
        """Find a published chat_per_min service for guru1 (acts as fixed-price package)."""
        r = requests.get(f"{API}/expert/services", headers=hdr(expert_tok))
        assert r.status_code == 200
        svcs = r.json()
        pkg = next((s for s in svcs if s.get("service_type") == "chat_per_min" and s.get("status") == "published"), None)
        if not pkg:
            pytest.skip("No published chat_per_min package for guru1")
        return pkg

    def test_quote_with_service_id_returns_package(self, customer_tok, expert_id, chat_pkg):
        # ensure expert available_now
        et = login(*EXPERT)
        requests.put(f"{API}/expert/availability", headers=hdr(et), json={"available_now": True})
        q = requests.get(f"{API}/sessions/quote", headers=hdr(customer_tok), params={"expert_id": expert_id, "kind": "chat", "service_id": chat_pkg["id"]})
        assert q.status_code == 200, q.text
        j = q.json()
        assert j.get("package") is not None
        p = j["package"]
        assert p["service_id"] == chat_pkg["id"]
        assert p["price"] == int(round(chat_pkg["price"] * 100))
        # duration_minutes should be present (None if unlimited)
        assert "duration_minutes" in p

    def test_insufficient_balance_402(self, admin_tok, customer_tok, expert_id, chat_pkg):
        # Force wallet below package price by draining via admin debit then try to start.
        price = int(round(chat_pkg["price"] * 100))
        wal = requests.get(f"{API}/wallet", headers=hdr(customer_tok)).json()
        avail = wal["balance"]["paid"] + wal["balance"]["promo"]
        if avail >= price:
            # drain promo + paid down to below price via admin_adjust
            for fund in ("promo", "paid"):
                amt = wal["balance"].get(fund, 0)
                if amt > 0:
                    rq = requests.post(f"{API}/admin/wallet/adjust", headers=hdr(admin_tok), json={
                        "email": CUSTOMER[0], "direction": "debit", "fund": fund, "amount": amt,
                        "reason": "TEST drain for 402", "client_request_id": "TEST_drain_" + uuid.uuid4().hex[:10]})
                    assert rq.status_code in (200, 201), rq.text
        # cancel any open
        for s in requests.get(f"{API}/sessions", headers=hdr(customer_tok), params={"scope": "open"}).json():
            requests.post(f"{API}/sessions/{s['id']}/action", headers=hdr(customer_tok), json={"action": "cancel"})
        req_id = "TEST_pkg_lo_" + uuid.uuid4().hex[:8]
        r = requests.post(f"{API}/sessions", headers=hdr(customer_tok), json={"expert_id": expert_id, "kind": "chat", "service_id": chat_pkg["id"], "client_request_id": req_id})
        assert r.status_code == 402, r.text

    def test_package_session_full_lifecycle_cancel_ringing(self, admin_tok, expert_tok, customer_tok, expert_id, chat_pkg):
        """Customer starts package session, cancels while ringing. Charge should be 0."""
        # ensure sufficient balance via admin wallet adjust (if needed)
        price = int(round(chat_pkg["price"] * 100))
        wal = requests.get(f"{API}/wallet", headers=hdr(customer_tok)).json()
        avail = wal["balance"]["paid"] + wal["balance"]["promo"]
        if avail < price:
            me = requests.get(f"{API}/auth/me", headers=hdr(customer_tok)).json()
            adj = requests.post(f"{API}/admin/wallet/adjust", headers=hdr(admin_tok), json={"user_id": me["id"], "email": CUSTOMER[0], "direction": "credit", "fund": "promo", "amount": price * 3, "reason": "TEST pkg session seed", "client_request_id": "TEST_seed_" + uuid.uuid4().hex[:10]})
            assert adj.status_code in (200, 201), adj.text
        # ensure expert available
        requests.put(f"{API}/expert/availability", headers=hdr(expert_tok), json={"available_now": True})
        # cancel any ongoing session
        for s in requests.get(f"{API}/sessions", headers=hdr(customer_tok), params={"scope": "open"}).json():
            requests.post(f"{API}/sessions/{s['id']}/action", headers=hdr(customer_tok), json={"action": "cancel"})

        req_id = "TEST_pkg_" + uuid.uuid4().hex[:8]
        r = requests.post(f"{API}/sessions", headers=hdr(customer_tok), json={"expert_id": expert_id, "kind": "chat", "service_id": chat_pkg["id"], "client_request_id": req_id})
        assert r.status_code == 200, r.text
        s = r.json()
        assert s["status"] == "ringing"
        assert s.get("package") and s["package"]["price"] == price
        # expert sees it in scope=open
        open_list = requests.get(f"{API}/sessions", headers=hdr(expert_tok), params={"scope": "open"}).json()
        assert any(x["id"] == s["id"] for x in open_list), f"expert did not see ringing session"
        # customer cancels
        c = requests.post(f"{API}/sessions/{s['id']}/action", headers=hdr(customer_tok), json={"action": "cancel"})
        assert c.status_code == 200
        assert c.json()["status"] == "cancelled"
        assert (c.json().get("charge") or 0) == 0

    def test_package_accept_and_end_charges_full_price(self, admin_tok, expert_tok, customer_tok, expert_id, chat_pkg):
        """Accept + end -> for chat, billing starts at accept so charge == package price."""
        price = int(round(chat_pkg["price"] * 100))
        # ensure sufficient balance
        wal = requests.get(f"{API}/wallet", headers=hdr(customer_tok)).json()
        avail = wal["balance"]["paid"] + wal["balance"]["promo"]
        if avail < price:
            me = requests.get(f"{API}/auth/me", headers=hdr(customer_tok)).json()
            adj = requests.post(f"{API}/admin/wallet/adjust", headers=hdr(admin_tok), json={"user_id": me["id"], "email": CUSTOMER[0], "direction": "credit", "fund": "promo", "amount": price * 3, "reason": "TEST pkg2 seed", "client_request_id": "TEST_seed2_" + uuid.uuid4().hex[:10]})
            assert adj.status_code in (200, 201)
        requests.put(f"{API}/expert/availability", headers=hdr(expert_tok), json={"available_now": True})
        # cancel any open
        for s in requests.get(f"{API}/sessions", headers=hdr(customer_tok), params={"scope": "open"}).json():
            requests.post(f"{API}/sessions/{s['id']}/action", headers=hdr(customer_tok), json={"action": "cancel"})

        req_id = "TEST_pkg2_" + uuid.uuid4().hex[:8]
        r = requests.post(f"{API}/sessions", headers=hdr(customer_tok), json={"expert_id": expert_id, "kind": "chat", "service_id": chat_pkg["id"], "client_request_id": req_id})
        assert r.status_code == 200
        sid = r.json()["id"]
        # expert accept
        a = requests.post(f"{API}/sessions/{sid}/action", headers=hdr(expert_tok), json={"action": "accept"})
        assert a.status_code == 200, a.text
        j = a.json()
        assert j["status"] == "active"
        # max_seconds: duration*60 or 86400 if unlimited
        dur = chat_pkg.get("duration_minutes")
        expected_max = (dur or 24 * 60) * 60
        assert j.get("max_seconds") == expected_max, f"max_seconds {j.get('max_seconds')} != {expected_max}"
        time.sleep(1)
        # end by customer
        e = requests.post(f"{API}/sessions/{sid}/action", headers=hdr(customer_tok), json={"action": "end"})
        assert e.status_code == 200
        ej = e.json()
        assert ej["status"] == "ended"
        assert ej.get("charge") == price, f"charge {ej.get('charge')} != package price {price}"
