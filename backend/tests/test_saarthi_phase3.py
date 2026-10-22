"""Saarthi Phase 3 backend tests: live sessions (voice/chat), billing, chat messages, plans, commerce admin.

LIVE Razorpay keys — only order creation is exercised, never a real payment.
Agora creds configured — /rtc-token returns a token for active voice participants. Billing is exercised via chat sessions (fast billing_start).
"""
import os
import sys
import time
import uuid
import pytest
import requests

sys.path.insert(0, os.path.dirname(__file__))
from conftest import (  # noqa: E402
    API, ADMIN_EMAIL, ADMIN_PASSWORD, EXPERT_EMAIL, EXPERT_PASSWORD, unique_email,
)


def _h(tok):
    return {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}


def _crid():
    return uuid.uuid4().hex


def _login(s, email, pw):
    r = s.post(f"{API}/auth/login", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()["token"], r.json()["user"]


def _register_customer(s, prefix="p3c"):
    email = unique_email(prefix)
    r = s.post(f"{API}/auth/register", json={
        "email": email, "password": "Secret1234", "full_name": "P3 " + prefix,
        "dob": "1990-01-01", "birth_time": "10:00", "birth_time_unknown": False,
        "sex": "male", "birthplace": "Mumbai"})
    assert r.status_code == 200, r.text
    return email, r.json()["token"], r.json()["user"]


def _fund(s, admin_tok, email, amount_paise, fund="paid"):
    r = s.post(f"{API}/admin/wallet/adjust", headers=_h(admin_tok), json={
        "email": email, "direction": "credit", "fund": fund, "amount": amount_paise,
        "reason": "TEST fund p3", "client_request_id": _crid()})
    assert r.status_code == 200, r.text


@pytest.fixture(scope="module")
def sess():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def admin_tok(sess):
    t, _ = _login(sess, ADMIN_EMAIL, ADMIN_PASSWORD)
    return t


@pytest.fixture(scope="module")
def expert(sess):
    t, u = _login(sess, EXPERT_EMAIL, EXPERT_PASSWORD)
    # ensure available_now
    r = sess.put(f"{API}/expert/availability", headers=_h(t), json={"available_now": True})
    # endpoint may differ; try alternative
    if r.status_code not in (200, 204):
        # best-effort — most dashboards expose /api/expert/profile
        sess.put(f"{API}/expert/profile", headers=_h(t), json={"available_now": True})
    return {"token": t, "user": u, "id": u["id"]}


@pytest.fixture(scope="module")
def customer(sess, admin_tok):
    email, tok, user = _register_customer(sess, "p3cust")
    _fund(sess, admin_tok, email, 500000)  # ₹5000
    return {"token": tok, "user": user, "email": email, "id": user["id"]}


# -------------------- Commerce admin (RBAC + GET/PUT) --------------------
class TestCommerceAdmin:
    def test_get_requires_admin(self, sess, customer):
        r = sess.get(f"{API}/admin/commerce", headers=_h(customer["token"]))
        assert r.status_code == 403

    def test_get_admin(self, sess, admin_tok):
        r = sess.get(f"{API}/admin/commerce", headers=_h(admin_tok))
        assert r.status_code == 200
        d = r.json()
        assert "settings" in d
        for k in ("standard_commission_percent", "min_start_minutes", "ring_timeout_seconds"):
            assert k in d["settings"]
        assert d["agora_configured"] is True

    def test_put_admin(self, sess, admin_tok):
        r = sess.get(f"{API}/admin/commerce", headers=_h(admin_tok))
        cur = r.json()["settings"]
        payload = {k: cur[k] for k in ("standard_commission_percent", "commission_types",
                                        "min_start_minutes", "billing_increment_seconds", "rounding",
                                        "ring_timeout_seconds", "low_balance_warn_seconds", "disconnect_grace_seconds")}
        payload["ring_timeout_seconds"] = 50
        r2 = sess.put(f"{API}/admin/commerce", headers=_h(admin_tok), json=payload)
        assert r2.status_code == 200
        assert r2.json()["ring_timeout_seconds"] == 50
        # restore
        payload["ring_timeout_seconds"] = cur["ring_timeout_seconds"]
        sess.put(f"{API}/admin/commerce", headers=_h(admin_tok), json=payload)


# -------------------- Quote --------------------
class TestQuote:
    def test_voice_quote(self, sess, customer, expert):
        r = sess.get(f"{API}/sessions/quote?expert_id={expert['id']}&kind=voice", headers=_h(customer["token"]))
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["rate"] == 2500  # ₹25/min
        assert d["expert_available"] is True
        assert d["min_required"] == d["rate"] * d["rules"]["min_start_minutes"]
        assert d["available"] >= d["min_required"]
        assert d["can_start"] is True

    def test_chat_quote(self, sess, customer, expert):
        r = sess.get(f"{API}/sessions/quote?expert_id={expert['id']}&kind=chat", headers=_h(customer["token"]))
        assert r.status_code == 200
        assert r.json()["rate"] == 1000  # ₹10/min


# -------------------- Session lifecycle (chat, fast billing) --------------------
class TestSessionLifecycle:
    def test_chat_end_to_end_bills_and_commissions(self, sess, admin_tok, expert):
        email, tok, user = _register_customer(sess, "p3chat")
        _fund(sess, admin_tok, email, 300000)  # ₹3000
        # start chat
        crid = _crid()
        r = sess.post(f"{API}/sessions", headers=_h(tok),
                      json={"expert_id": expert["id"], "kind": "chat", "client_request_id": crid})
        assert r.status_code == 200, r.text
        s = r.json()
        sid = s["id"]
        assert s["status"] == "ringing"
        assert s["rate"] == 1000
        # idempotent
        r2 = sess.post(f"{API}/sessions", headers=_h(tok),
                       json={"expert_id": expert["id"], "kind": "chat", "client_request_id": crid})
        assert r2.status_code == 200 and r2.json()["id"] == sid
        # expert accept
        a = sess.post(f"{API}/sessions/{sid}/action", headers=_h(expert["token"]), json={"action": "accept"})
        assert a.status_code == 200, a.text
        assert a.json()["status"] == "active"
        # wait ~65s so chat bills >= 1 min (round up)
        time.sleep(65)
        # end
        e = sess.post(f"{API}/sessions/{sid}/action", headers=_h(tok), json={"action": "end"})
        assert e.status_code == 200
        ended = e.json()
        assert ended["status"] == "ended"
        assert ended["charge"] >= 1000  # at least ₹10
        # duplicate end — no error
        e2 = sess.post(f"{API}/sessions/{sid}/action", headers=_h(tok), json={"action": "end"})
        assert e2.status_code == 200
        assert e2.json()["charge"] == ended["charge"]
        # ledger: exactly one service_debit idem key sess:{sid}
        # verify via admin ledger
        lr = sess.get(f"{API}/admin/ledger?q={email}", headers=_h(admin_tok))
        assert lr.status_code == 200
        entries = lr.json()["entries"]
        svc_debits = [e for e in entries if e["type"] == "service_debit" and e["ref_id"] == sid]
        # one debit per fund (paid + possibly promo); confirm at least one, same ref
        assert len(svc_debits) >= 1
        # earnings has commission snapshot (standard 20%)
        er = sess.get(f"{API}/expert/earnings", headers=_h(expert["token"]))
        assert er.status_code == 200
        items = er.json()["items"]
        rec = next((x for x in items if x.get("session_id") == sid), None)
        assert rec is not None, "earning record missing"
        assert rec["commission"]["rate"] == 20
        assert rec["commission"]["basis"] == "standard"
        # Store sid for next test
        return sid

    def test_reject_charges_zero(self, sess, admin_tok, expert):
        email, tok, user = _register_customer(sess, "p3rej")
        _fund(sess, admin_tok, email, 300000)
        r = sess.post(f"{API}/sessions", headers=_h(tok),
                      json={"expert_id": expert["id"], "kind": "chat", "client_request_id": _crid()})
        assert r.status_code == 200
        sid = r.json()["id"]
        rj = sess.post(f"{API}/sessions/{sid}/action", headers=_h(expert["token"]), json={"action": "reject"})
        assert rj.status_code == 200
        d = rj.json()
        assert d["status"] == "rejected"
        assert d["charge"] == 0

    def test_cancel_while_ringing(self, sess, admin_tok, expert):
        email, tok, user = _register_customer(sess, "p3can")
        _fund(sess, admin_tok, email, 300000)
        r = sess.post(f"{API}/sessions", headers=_h(tok),
                      json={"expert_id": expert["id"], "kind": "chat", "client_request_id": _crid()})
        sid = r.json()["id"]
        c = sess.post(f"{API}/sessions/{sid}/action", headers=_h(tok), json={"action": "cancel"})
        assert c.status_code == 200
        assert c.json()["status"] == "cancelled"
        assert c.json()["charge"] == 0

    def test_one_open_session_per_customer(self, sess, admin_tok, expert):
        email, tok, user = _register_customer(sess, "p3one")
        _fund(sess, admin_tok, email, 300000)
        r1 = sess.post(f"{API}/sessions", headers=_h(tok),
                       json={"expert_id": expert["id"], "kind": "chat", "client_request_id": _crid()})
        assert r1.status_code == 200
        r2 = sess.post(f"{API}/sessions", headers=_h(tok),
                       json={"expert_id": expert["id"], "kind": "chat", "client_request_id": _crid()})
        assert r2.status_code == 409

    def test_insufficient_balance_402(self, sess, expert):
        email, tok, user = _register_customer(sess, "p3poor")
        r = sess.post(f"{API}/sessions", headers=_h(tok),
                      json={"expert_id": expert["id"], "kind": "voice", "client_request_id": _crid()})
        assert r.status_code == 402

    def test_rtc_token_for_participant(self, sess, admin_tok, expert):
        email, tok, user = _register_customer(sess, "p3rtc")
        _fund(sess, admin_tok, email, 500000)
        r = sess.post(f"{API}/sessions", headers=_h(tok),
                      json={"expert_id": expert["id"], "kind": "voice", "client_request_id": _crid()})
        sid = r.json()["id"]
        a = sess.post(f"{API}/sessions/{sid}/action", headers=_h(expert["token"]), json={"action": "accept"})
        assert a.status_code == 200
        tr = sess.get(f"{API}/sessions/{sid}/rtc-token", headers=_h(tok))
        assert tr.status_code == 200
        assert {"app_id", "channel", "uid", "token"} <= set(tr.json())
        # cleanup
        sess.post(f"{API}/sessions/{sid}/action", headers=_h(tok), json={"action": "end"})


# -------------------- Chat messages --------------------
class TestChatMessages:
    def test_messages_require_active_session_and_dedupe(self, sess, admin_tok, expert):
        email, tok, user = _register_customer(sess, "p3msg")
        _fund(sess, admin_tok, email, 300000)
        # No active session yet: get conversation id by starting one
        r = sess.post(f"{API}/sessions", headers=_h(tok),
                      json={"expert_id": expert["id"], "kind": "chat", "client_request_id": _crid()})
        assert r.status_code == 200
        s = r.json()
        sid, cid = s["id"], s["conversation_id"]
        # Message during ringing (not yet active) -> 409
        m = sess.post(f"{API}/conversations/{cid}/messages", headers=_h(tok),
                      json={"text": "hi", "client_msg_id": uuid.uuid4().hex})
        assert m.status_code == 409
        # Accept
        sess.post(f"{API}/sessions/{sid}/action", headers=_h(expert["token"]), json={"action": "accept"})
        # Send
        cmid = uuid.uuid4().hex
        m1 = sess.post(f"{API}/conversations/{cid}/messages", headers=_h(tok),
                       json={"text": "hello", "client_msg_id": cmid})
        assert m1.status_code == 200
        # Dedupe
        m2 = sess.post(f"{API}/conversations/{cid}/messages", headers=_h(tok),
                       json={"text": "hello", "client_msg_id": cmid})
        assert m2.status_code == 200
        assert m2.json()["id"] == m1.json()["id"]
        # Admin cannot see conversation
        admin_r = sess.get(f"{API}/conversations/{cid}/messages", headers=_h(admin_tok))
        assert admin_r.status_code == 404
        # Non-participant
        _, other, _ = _register_customer(sess, "p3other")
        o = sess.get(f"{API}/conversations/{cid}/messages", headers=_h(other))
        assert o.status_code == 404
        # cleanup
        sess.post(f"{API}/sessions/{sid}/action", headers=_h(tok), json={"action": "end"})


# -------------------- Plans (admin + expert order flow) --------------------
class TestPlans:
    def test_plan_hours_validation(self, sess, admin_tok):
        bad = {"name": "TEST Bad", "description": "", "hours": 48, "price": 1000,
               "tax_percent": 18, "eligible_types": ["voice", "chat", "booking"], "active": True}
        r = sess.post(f"{API}/admin/plans", headers=_h(admin_tok), json=bad)
        assert r.status_code == 422

    def test_plan_crud_and_expert_order(self, sess, admin_tok):
        good = {"name": "TEST ZeroCom 24h", "description": "", "hours": 24, "price": 9900,
                "tax_percent": 18, "eligible_types": ["voice", "chat", "booking"], "active": True}
        r = sess.post(f"{API}/admin/plans", headers=_h(admin_tok), json=good)
        assert r.status_code == 200, r.text
        pid = r.json()["id"]
        # audit logged
        au = sess.get(f"{API}/admin/audit", headers=_h(admin_tok)).json()
        assert any(x["action"] == "plan_create" and x["target"] == pid for x in au)
        # expert sees plan in /plans
        et, _ = _login(sess, EXPERT_EMAIL, EXPERT_PASSWORD)
        pls = sess.get(f"{API}/plans", headers=_h(et)).json()
        assert any(p["id"] == pid for p in pls)
        # expert order (LIVE Razorpay: creates order only)
        r2 = sess.post(f"{API}/expert/plans/order", headers=_h(et),
                       json={"plan_id": pid, "client_request_id": _crid()})
        # may fail with 409 if an active plan already exists; accept 200 or 409
        assert r2.status_code in (200, 409), r2.text
        if r2.status_code == 200:
            assert r2.json()["razorpay_order_id"].startswith("order_")
            assert r2.json()["status"] == "created"
        # update plan (audit log)
        upd = {**good, "price": 10000}
        r3 = sess.put(f"{API}/admin/plans/{pid}", headers=_h(admin_tok), json=upd)
        assert r3.status_code == 200
        assert r3.json()["price"] == 10000

    def test_monetization_no_active_sub(self, sess):
        et, _ = _login(sess, EXPERT_EMAIL, EXPERT_PASSWORD)
        r = sess.get(f"{API}/expert/monetization", headers=_h(et))
        assert r.status_code == 200
        d = r.json()
        assert "standard_commission_percent" in d
        assert "earnings" in d


# -------------------- RBAC on commerce --------------------
class TestRBAC:
    def test_customer_cannot_create_plan(self, sess, customer):
        r = sess.post(f"{API}/admin/plans", headers=_h(customer["token"]),
                      json={"name": "X", "hours": 24, "price": 100, "description": "",
                            "tax_percent": 18, "eligible_types": ["voice"], "active": True})
        assert r.status_code == 403

    def test_expert_cannot_hit_admin_commerce(self, sess):
        et, _ = _login(sess, EXPERT_EMAIL, EXPERT_PASSWORD)
        r = sess.get(f"{API}/admin/commerce", headers=_h(et))
        assert r.status_code == 403
