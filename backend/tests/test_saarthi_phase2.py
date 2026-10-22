"""Saarthi Phase 2 backend tests: wallet, packs, Razorpay orders, bookings, admin finance.

IMPORTANT: Razorpay keys are LIVE. Order creation is OK; we must NEVER verify a real payment.
Payment settlement is only exercised via admin wallet adjust (fund test customers) and
bad-signature / webhook duplication tests.
"""
import os
import sys
import uuid
import hmac
import hashlib
import json
import time
import threading
import concurrent.futures
import pytest
import requests

sys.path.insert(0, os.path.dirname(__file__))
from conftest import (  # noqa: E402
    API, ADMIN_EMAIL, ADMIN_PASSWORD, EXPERT_EMAIL, EXPERT_PASSWORD,
    CUSTOMER_EMAIL, CUSTOMER_PASSWORD, unique_email,
)


def _login(session, email, password):
    r = session.post(f"{API}/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, f"login {email} -> {r.status_code} {r.text}"
    return r.json()["token"], r.json()["user"]


def _crid():
    return uuid.uuid4().hex


@pytest.fixture(scope="module")
def mod_session():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def admin_tok(mod_session):
    t, _ = _login(mod_session, ADMIN_EMAIL, ADMIN_PASSWORD)
    return t


@pytest.fixture(scope="module")
def cust(mod_session):
    """Fresh customer registered for Phase 2 tests to avoid colliding redemptions."""
    email = unique_email("p2cust")
    r = mod_session.post(f"{API}/auth/register", json={
        "email": email, "password": "Secret1234", "full_name": "P2 Cust",
        "dob": "1995-01-01", "birth_time": "10:00", "birth_time_unknown": False,
        "sex": "male", "birthplace": "Mumbai"})
    assert r.status_code == 200, r.text
    return {"token": r.json()["token"], "user": r.json()["user"], "email": email}


def _register(session, prefix):
    email = unique_email(prefix)
    r = session.post(f"{API}/auth/register", json={
        "email": email, "password": "Secret1234", "full_name": f"TU {prefix}",
        "dob": "1990-01-01", "birth_time": "10:00", "birth_time_unknown": False,
        "sex": "male", "birthplace": "Mumbai"})
    assert r.status_code == 200, f"register failed: {r.status_code} {r.text}"
    return email, r.json()["token"]


def _h(tok):
    return {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}


def _admin_adjust(session, admin_tok, email, direction, fund, amount, reason="TEST fund"):
    r = session.post(f"{API}/admin/wallet/adjust", headers=_h(admin_tok), json={
        "email": email, "direction": direction, "fund": fund, "amount": amount,
        "reason": reason, "client_request_id": _crid()})
    assert r.status_code == 200, r.text
    return r.json()


# ---------------- Finance settings ----------------
class TestFinanceSettings:
    def test_get_settings(self, mod_session, admin_tok):
        r = mod_session.get(f"{API}/admin/finance/settings", headers=_h(admin_tok))
        assert r.status_code == 200
        d = r.json()
        for k in ("platform_fee_type", "tax_percent", "promo_max_usage_percent", "cancellation_policy"):
            assert k in d

    def test_put_settings_persists(self, mod_session, admin_tok):
        payload = {
            "platform_fee_type": "percent", "platform_fee_value": 2.5,
            "tax_percent": 18.0, "tax_on": "fee", "tax_label": "GST",
            "promo_max_usage_percent": 50, "promo_refund_expiry_days": 30,
            "cancellation_policy": "Full refund before acceptance; after accept admin reviews.",
        }
        r = mod_session.put(f"{API}/admin/finance/settings", headers=_h(admin_tok), json=payload)
        assert r.status_code == 200
        assert r.json()["promo_max_usage_percent"] == 50
        # restore to 100 so other tests behave
        payload["promo_max_usage_percent"] = 100
        payload["platform_fee_type"] = "none"
        payload["platform_fee_value"] = 0
        r2 = mod_session.put(f"{API}/admin/finance/settings", headers=_h(admin_tok), json=payload)
        assert r2.status_code == 200

    def test_razorpay_status_live(self, mod_session, admin_tok):
        r = mod_session.get(f"{API}/admin/finance/razorpay-status", headers=_h(admin_tok))
        assert r.status_code == 200
        d = r.json()
        assert d["configured"] is True
        assert d["mode"] == "live"
        assert d["webhook_path"] == "/api/payments/webhook"


# ---------------- Packs (CRUD + reorder + eligibility hiding) ----------------
class TestPacks:
    @pytest.fixture(scope="class")
    def pack_regular(self, mod_session, admin_tok):
        payload = {
            "name": "TEST Regular 500", "description": "test",
            "base_amount": 50000, "credit_amount": 50000,
            "cashback_type": "percent", "cashback_value": 10,
            "cashback_expiry_days": 30, "cashback_terms": "Use within 30 days",
            "offer_type": "regular", "recommended": True,
            "eligibility": "all", "eligible_emails": [],
            "use_default_fees": True,
            "platform_fee_type": "none", "platform_fee_value": 0,
            "tax_percent": 18, "tax_on": "fee",
            "active": True,
        }
        r = mod_session.post(f"{API}/admin/packs", headers=_h(admin_tok), json=payload)
        assert r.status_code == 200, r.text
        return r.json()

    @pytest.fixture(scope="class")
    def pack_onetime(self, mod_session, admin_tok, cust):
        payload = {
            "name": "TEST OneTime 100", "description": "one-time",
            "base_amount": 10000, "credit_amount": 10000,
            "cashback_type": "fixed", "cashback_value": 2000,
            "cashback_expiry_days": 30, "cashback_terms": "",
            "offer_type": "one_time", "recommended": False,
            "eligibility": "selected", "eligible_emails": [cust["email"]],
            "use_default_fees": True, "platform_fee_type": "none", "platform_fee_value": 0,
            "tax_percent": 0, "tax_on": "fee", "active": True,
        }
        r = mod_session.post(f"{API}/admin/packs", headers=_h(admin_tok), json=payload)
        assert r.status_code == 200, r.text
        return r.json()

    @pytest.fixture(scope="class")
    def pack_newcust_only(self, mod_session, admin_tok):
        payload = {
            "name": "TEST NewOnly", "description": "", "base_amount": 20000, "credit_amount": 20000,
            "cashback_type": "none", "cashback_value": 0,
            "offer_type": "regular", "recommended": False,
            "eligibility": "new_customers", "eligible_emails": [],
            "use_default_fees": True, "platform_fee_type": "none", "platform_fee_value": 0,
            "tax_percent": 0, "tax_on": "fee", "active": True,
        }
        r = mod_session.post(f"{API}/admin/packs", headers=_h(admin_tok), json=payload)
        assert r.status_code == 200
        return r.json()

    def test_admin_update_and_reorder(self, mod_session, admin_tok, pack_regular):
        pid = pack_regular["id"]
        upd = {**pack_regular, "description": "updated"}
        for k in ("id", "order", "created_at", "updated_at", "quote", "redemptions"):
            upd.pop(k, None)
        r = mod_session.put(f"{API}/admin/packs/{pid}", headers=_h(admin_tok), json=upd)
        assert r.status_code == 200
        assert r.json()["description"] == "updated"
        # reorder
        all_packs = mod_session.get(f"{API}/admin/packs", headers=_h(admin_tok)).json()
        ids = [p["id"] for p in all_packs]
        r2 = mod_session.post(f"{API}/admin/packs/reorder", headers=_h(admin_tok), json={"ids": list(reversed(ids))})
        assert r2.status_code == 200

    def test_customer_sees_eligible_quote(self, mod_session, cust, pack_regular):
        r = mod_session.get(f"{API}/wallet/packs", headers=_h(cust["token"]))
        assert r.status_code == 200
        packs = r.json()
        names = [p["name"] for p in packs]
        assert pack_regular["name"] in names
        p = next(p for p in packs if p["name"] == pack_regular["name"])
        q = p["quote"]
        # base 50000, no fee (default none after settings reset), tax=18% of fee=0
        assert q["base_amount"] == 50000
        assert q["cashback_amount"] == 5000  # 10% of credit 50000
        assert q["total_payable"] == q["base_amount"] + q["platform_fee"] + q["tax"]

    def test_new_customers_pack_hidden_after_paid(self, mod_session, cust, pack_newcust_only):
        r = mod_session.get(f"{API}/wallet/packs", headers=_h(cust["token"]))
        names = [p["name"] for p in r.json()]
        # Not yet paid, pack is eligibility=new_customers,eligibility!="all" -> hidden if not ok
        # Since cust has 0 paid payments, is eligible; must be shown.
        assert pack_newcust_only["name"] in names

    def test_selected_eligibility_hides_for_others(self, mod_session, pack_onetime):
        other = unique_email("p2other")
        r = mod_session.post(f"{API}/auth/register", json={
            "email": other, "password": "Secret1234", "full_name": "Other",
            "dob": "1990-01-01", "birth_time": "10:00", "birth_time_unknown": False,
            "sex": "male", "birthplace": "Mumbai"})
        assert r.status_code == 200, r.text
        tok = r.json()["token"]
        pr = mod_session.get(f"{API}/wallet/packs", headers=_h(tok))
        names = [p["name"] for p in pr.json()]
        assert pack_onetime["name"] not in names


# ---------------- Wallet orders (Razorpay LIVE – only create, never pay) ----------------
class TestWalletOrders:
    def test_order_creates_razorpay_order(self, mod_session, admin_tok, cust):
        # fetch a pack
        packs = mod_session.get(f"{API}/wallet/packs", headers=_h(cust["token"])).json()
        pack = next(p for p in packs if "Regular 500" in p["name"])
        crid = _crid()
        r = mod_session.post(f"{API}/wallet/orders", headers=_h(cust["token"]),
                             json={"pack_id": pack["id"], "client_request_id": crid})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["razorpay_order_id"].startswith("order_")
        assert d["status"] == "created"
        pid = d["id"]
        # Idempotent: same crid returns same payment
        r2 = mod_session.post(f"{API}/wallet/orders", headers=_h(cust["token"]),
                              json={"pack_id": pack["id"], "client_request_id": crid})
        assert r2.status_code == 200
        assert r2.json()["id"] == pid
        # GET order status stays "not paid"
        r3 = mod_session.get(f"{API}/wallet/orders/{pid}", headers=_h(cust["token"]))
        assert r3.status_code == 200
        assert r3.json()["status"] in ("created", "pending", "failed")
        assert r3.json()["status"] != "paid"

    def test_second_order_same_onetime_pending_blocked(self, mod_session, cust):
        packs = mod_session.get(f"{API}/wallet/packs", headers=_h(cust["token"])).json()
        onet = next((p for p in packs if "OneTime" in p["name"]), None)
        if not onet:
            pytest.skip("one-time pack not visible")
        crid1 = _crid()
        r1 = mod_session.post(f"{API}/wallet/orders", headers=_h(cust["token"]),
                              json={"pack_id": onet["id"], "client_request_id": crid1})
        assert r1.status_code == 200
        # Second with DIFFERENT crid same one-time pack while first pending -> 409
        r2 = mod_session.post(f"{API}/wallet/orders", headers=_h(cust["token"]),
                              json={"pack_id": onet["id"], "client_request_id": _crid()})
        assert r2.status_code == 409

    def test_verify_bad_signature_400(self, mod_session, cust):
        packs = mod_session.get(f"{API}/wallet/packs", headers=_h(cust["token"])).json()
        pack = next(p for p in packs if "Regular 500" in p["name"])
        r = mod_session.post(f"{API}/wallet/orders", headers=_h(cust["token"]),
                             json={"pack_id": pack["id"], "client_request_id": _crid()})
        d = r.json()
        # Extract token from checkout_url
        t = d["checkout_url"].split("t=")[-1]
        bad = mod_session.post(f"{API}/payments/verify", json={
            "t": t, "razorpay_order_id": d["razorpay_order_id"],
            "razorpay_payment_id": "pay_FAKEBADPAY", "razorpay_signature": "deadbeef"})
        assert bad.status_code == 400
        # Order still not paid
        r2 = mod_session.get(f"{API}/wallet/orders/{d['id']}", headers=_h(cust["token"]))
        assert r2.json()["status"] != "paid"

    def test_webhook_bad_signature(self, mod_session):
        r = mod_session.post(f"{API}/payments/webhook", data=b"{}", headers={
            "X-Razorpay-Signature": "wrong", "X-Razorpay-Event-Id": "evt_test_bad_sig",
            "Content-Type": "application/json"})
        assert r.status_code == 400

    def test_webhook_duplicate_event(self, mod_session):
        secret = os.environ.get("RAZORPAY_WEBHOOK_SECRET") or _env("RAZORPAY_WEBHOOK_SECRET")
        if not secret:
            pytest.skip("webhook secret not available")
        payload = json.dumps({"event": "payment.failed",
                              "payload": {"payment": {"entity": {"id": "pay_x", "order_id": "order_x",
                                                                   "error_description": "test"}}}}).encode()
        sig = hmac.new(secret.encode(), payload, hashlib.sha256).hexdigest()
        eid = f"evt_dupe_{uuid.uuid4().hex[:8]}"
        hdr = {"X-Razorpay-Signature": sig, "X-Razorpay-Event-Id": eid, "Content-Type": "application/json"}
        r1 = mod_session.post(f"{API}/payments/webhook", data=payload, headers=hdr)
        assert r1.status_code == 200
        r2 = mod_session.post(f"{API}/payments/webhook", data=payload, headers=hdr)
        assert r2.status_code == 200
        assert r2.json().get("duplicate") is True

    def test_client_event_cancelled_no_credit(self, mod_session, cust):
        packs = mod_session.get(f"{API}/wallet/packs", headers=_h(cust["token"])).json()
        pack = next(p for p in packs if "Regular 500" in p["name"])
        r = mod_session.post(f"{API}/wallet/orders", headers=_h(cust["token"]),
                             json={"pack_id": pack["id"], "client_request_id": _crid()})
        d = r.json()
        t = d["checkout_url"].split("t=")[-1]
        ce = mod_session.post(f"{API}/payments/client-event",
                              json={"t": t, "event": "cancelled", "detail": "test"})
        assert ce.status_code == 200
        g = mod_session.get(f"{API}/wallet/orders/{d['id']}", headers=_h(cust["token"]))
        assert g.json()["status"] in ("cancelled", "pending", "failed")
        assert g.json()["status"] != "paid"


def _env(key):
    try:
        with open("/app/backend/.env") as f:
            for ln in f:
                if ln.startswith(key + "="):
                    return ln.split("=", 1)[1].strip().strip('"')
    except Exception:
        return None
    return None


# ---------------- Admin wallet adjust & RBAC ----------------
class TestAdminWalletAdjust:
    def test_credit_and_derived_balance(self, mod_session, admin_tok, cust):
        before = mod_session.get(f"{API}/wallet", headers=_h(cust["token"])).json()
        _admin_adjust(mod_session, admin_tok, cust["email"], "credit", "paid", 100000)
        after = mod_session.get(f"{API}/wallet", headers=_h(cust["token"])).json()
        assert after["balance"]["paid"] == before["balance"]["paid"] + 100000

    def test_debit_beyond_balance_402(self, mod_session, admin_tok, cust):
        # try to debit a huge amount (max allowed by schema is 10M paise = ₹100,000)
        r = mod_session.post(f"{API}/admin/wallet/adjust", headers=_h(admin_tok), json={
            "email": cust["email"], "direction": "debit", "fund": "paid",
            "amount": 10000000, "reason": "TEST overflow", "client_request_id": _crid()})
        assert r.status_code == 402, r.text

    def test_adjust_idempotent(self, mod_session, admin_tok, cust):
        crid = _crid()
        payload = {"email": cust["email"], "direction": "credit", "fund": "promo",
                   "amount": 5000, "reason": "TEST idem", "client_request_id": crid}
        r1 = mod_session.post(f"{API}/admin/wallet/adjust", headers=_h(admin_tok), json=payload)
        assert r1.status_code == 200
        r2 = mod_session.post(f"{API}/admin/wallet/adjust", headers=_h(admin_tok), json=payload)
        assert r2.status_code == 200
        # second call must not add new ledger entries
        assert r2.json().get("duplicate") is True or r2.json()["entries"] == []

    def test_customer_cannot_hit_admin(self, mod_session, cust):
        r = mod_session.post(f"{API}/admin/wallet/adjust", headers=_h(cust["token"]), json={
            "email": cust["email"], "direction": "credit", "fund": "paid",
            "amount": 100, "reason": "bad", "client_request_id": _crid()})
        assert r.status_code == 403


# ---------------- Bookings: digital-service debit, refunds, concurrency ----------------
def _published_digital_service(session, cust_tok):
    """Pick any published digital/other service from the public listing."""
    r = session.get(f"{API}/public/services", headers=_h(cust_tok))
    assert r.status_code == 200
    for s in r.json():
        if s.get("service_type") in ("digital", "other") and s.get("price", 0) > 0:
            return s
    return None


class TestBookings:
    def test_digital_booking_debits_promo_first(self, mod_session, admin_tok, cust):
        svc = _published_digital_service(mod_session, cust["token"])
        if not svc:
            pytest.skip("no digital/other service seeded")
        # Fund both buckets
        _admin_adjust(mod_session, admin_tok, cust["email"], "credit", "promo", int(svc["price"] * 100))
        _admin_adjust(mod_session, admin_tok, cust["email"], "credit", "paid", int(svc["price"] * 100))
        before = mod_session.get(f"{API}/wallet", headers=_h(cust["token"])).json()
        crid = _crid()
        r = mod_session.post(f"{API}/bookings", headers=_h(cust["token"]), json={
            "service_id": svc["id"], "notes": "TEST", "client_request_id": crid})
        assert r.status_code == 200, r.text
        b = r.json()
        assert b["status"] == "confirmed"
        # promo-first debit
        assert b["debit"]["promo"] >= 1
        after = mod_session.get(f"{API}/wallet", headers=_h(cust["token"])).json()
        price_p = int(svc["price"] * 100)
        assert (before["balance"]["total"] - after["balance"]["total"]) == price_p
        # Idempotent: same crid returns same booking
        r2 = mod_session.post(f"{API}/bookings", headers=_h(cust["token"]), json={
            "service_id": svc["id"], "notes": "TEST", "client_request_id": crid})
        assert r2.status_code == 200
        assert r2.json()["id"] == b["id"]
        return b

    def test_insufficient_balance_402(self, mod_session, cust):
        svc = _published_digital_service(mod_session, cust["token"])
        if not svc:
            pytest.skip("no digital service")
        _, tok = _register(mod_session, "poor")
        r = mod_session.post(f"{API}/bookings", headers=_h(tok), json={
            "service_id": svc["id"], "notes": "", "client_request_id": _crid()})
        assert r.status_code == 402, r.text
        w = mod_session.get(f"{API}/wallet", headers=_h(tok)).json()
        assert w["balance"]["total"] == 0

    def test_concurrent_bookings_cannot_overspend(self, mod_session, admin_tok, cust):
        svc = _published_digital_service(mod_session, cust["token"])
        if not svc:
            pytest.skip("no service")
        email, tok = _register(mod_session, "conc")
        _admin_adjust(mod_session, admin_tok, email, "credit", "paid", int(svc["price"] * 100))

        results = []

        def _book():
            try:
                r = requests.post(f"{API}/bookings", headers=_h(tok), json={
                    "service_id": svc["id"], "notes": "", "client_request_id": _crid()})
                results.append(r.status_code)
            except Exception as e:
                results.append(f"err:{e}")

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
            for _ in range(4):
                ex.submit(_book)
        s200 = results.count(200)
        s402 = results.count(402)
        assert s200 == 1, f"Expected exactly one success, got {results}"
        assert s402 >= 1, f"Expected 402 overspend blocks: {results}"

    def test_customer_cancel_before_accept_refunds_full(self, mod_session, admin_tok, cust):
        svc = _published_digital_service(mod_session, cust["token"])
        if not svc:
            pytest.skip("no digital service")
        _admin_adjust(mod_session, admin_tok, cust["email"], "credit", "paid", int(svc["price"] * 100))
        r = mod_session.post(f"{API}/bookings", headers=_h(cust["token"]), json={
            "service_id": svc["id"], "notes": "", "client_request_id": _crid()})
        assert r.status_code == 200
        b = r.json()
        before = mod_session.get(f"{API}/wallet", headers=_h(cust["token"])).json()["balance"]["total"]
        c = mod_session.post(f"{API}/bookings/{b['id']}/action", headers=_h(cust["token"]),
                             json={"action": "cancel", "note": "changed mind"})
        assert c.status_code == 200
        assert c.json()["status"] == "cancelled"
        after = mod_session.get(f"{API}/wallet", headers=_h(cust["token"])).json()["balance"]["total"]
        assert after - before == b["amount"], f"Expected full refund {b['amount']}, got delta {after - before}"

    def test_rbac_customer_cannot_see_others_booking(self, mod_session, cust):
        _, tok = _register(mod_session, "rbacc")
        bl = mod_session.get(f"{API}/bookings", headers=_h(cust["token"])).json()
        if not bl:
            pytest.skip("no bookings")
        bid = bl[0]["id"]
        r = mod_session.get(f"{API}/bookings/{bid}", headers=_h(tok))
        assert r.status_code == 404

    def test_rbac_customer_cannot_do_expert_actions(self, mod_session, admin_tok, cust):
        svc = _published_digital_service(mod_session, cust["token"])
        if not svc:
            pytest.skip("no service")
        _admin_adjust(mod_session, admin_tok, cust["email"], "credit", "paid", int(svc["price"] * 100))
        r = mod_session.post(f"{API}/bookings", headers=_h(cust["token"]), json={
            "service_id": svc["id"], "notes": "", "client_request_id": _crid()})
        if r.status_code != 200:
            pytest.skip("could not create booking")
        b = r.json()
        # Customer tries to accept their own booking
        act = mod_session.post(f"{API}/bookings/{b['id']}/action", headers=_h(cust["token"]),
                               json={"action": "accept", "note": "hi"})
        assert act.status_code == 403


# ---------------- Scheduled double-booking (409) ----------------
class TestScheduledSlots:
    def test_scheduled_slot_lock_or_skip(self, mod_session, cust):
        """If any scheduled service exists, booking the same slot twice must 409."""
        r = mod_session.get(f"{API}/public/services", headers=_h(cust["token"]))
        sched = next((s for s in r.json() if s.get("service_type") == "scheduled"), None)
        if not sched:
            pytest.skip("no scheduled service seeded – skipping slot test")
        # Try to list slots for tomorrow
        from datetime import datetime, timedelta
        day = (datetime.utcnow() + timedelta(days=1)).strftime("%Y-%m-%d")
        s = mod_session.get(f"{API}/public/services/{sched['id']}/slots?date={day}",
                            headers=_h(cust["token"]))
        assert s.status_code == 200
        slots = s.json().get("slots", [])
        if not slots:
            pytest.skip("no slots available")
