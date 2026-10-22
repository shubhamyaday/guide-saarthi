"""Phase 4 Saarthi tests: promotions, verification, home CMS, earnings, payouts, admin ops."""
import os
import sys
import time
import uuid

import pytest
import requests

sys.path.insert(0, "/app/backend")

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL")
if not BASE_URL:
    with open("/app/frontend/.env") as f:
        for ln in f:
            if ln.startswith("EXPO_PUBLIC_BACKEND_URL="):
                BASE_URL = ln.split("=", 1)[1].strip().strip('"')
API = BASE_URL.rstrip("/") + "/api"

ADMIN = ("admin@saarthiapp.com", "113070Shubham@7")
EXPERT = ("guru1@test.com", "Expert@1234")
CUSTOMER = ("cust1@test.com", "Cust@1234")


def _login(email, pwd):
    r = requests.post(f"{API}/auth/login", json={"email": email, "password": pwd}, timeout=15)
    assert r.status_code == 200, r.text
    return r.json()["token"], r.json()["user"]


@pytest.fixture(scope="module")
def admin_tok():
    return _login(*ADMIN)


@pytest.fixture(scope="module")
def expert_tok():
    return _login(*EXPERT)


@pytest.fixture(scope="module")
def customer_tok():
    return _login(*CUSTOMER)


def H(tok):
    return {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}


# ============================================================= PROMOTIONS
class TestPromotions:
    def test_payout_settings_seed(self, admin_tok):
        tok, _ = admin_tok
        r = requests.put(f"{API}/admin/payout-settings", headers=H(tok),
                         json={"min_payout": 100, "hold_days": 0, "schedule_note": "weekly payouts (test override)"})
        assert r.status_code == 200
        assert r.json()["hold_days"] == 0

    def test_expert_promotions_list(self, expert_tok):
        tok, _ = expert_tok
        r = requests.get(f"{API}/expert/promotions", headers=H(tok))
        assert r.status_code == 200
        data = r.json()
        assert data["sponsored_label"] == "Sponsored"
        assert len(data["products"]) >= 2
        names = {p["name"] for p in data["products"]}
        assert "Profile Boost" in names
        assert "Top Placement" in names

    def test_admin_products(self, admin_tok):
        tok, _ = admin_tok
        r = requests.get(f"{API}/admin/promo-products", headers=H(tok))
        assert r.status_code == 200 and len(r.json()) >= 2

    def test_customer_cannot_view_admin_promos(self, customer_tok):
        tok, _ = customer_tok
        r = requests.get(f"{API}/admin/promo-products", headers=H(tok))
        assert r.status_code == 403

    def test_availability_and_order(self, expert_tok):
        tok, u = expert_tok
        plist = requests.get(f"{API}/expert/promotions", headers=H(tok)).json()
        prod = next(p for p in plist["products"] if p["kind"] == "boost")
        # pick first category of expert's profile
        cats_resp = requests.get(f"{API}/public/categories", headers=H(tok))
        cat_id = None
        prof = requests.get(f"{API}/public/experts/{u['id']}", headers=H(tok)).json()
        for c in prof.get("categories", []):
            cat_id = c["id"]; break
        assert cat_id, "expert has no category"
        a = requests.get(f"{API}/expert/promotions/availability",
                         params={"product_id": prod["id"], "category_id": cat_id}, headers=H(tok))
        assert a.status_code == 200, a.text
        assert "estimated_start" in a.json()
        # order (safe - only creates Razorpay order)
        crid = f"test-promo-{uuid.uuid4().hex[:10]}"
        o = requests.post(f"{API}/expert/promotions/order", headers=H(tok),
                          json={"product_id": prod["id"], "category_id": cat_id, "client_request_id": crid})
        if o.status_code == 503:
            pytest.skip("Razorpay not configured")
        assert o.status_code == 200, o.text
        payment_id = o.json()["id"]
        # idempotency
        o2 = requests.post(f"{API}/expert/promotions/order", headers=H(tok),
                           json={"product_id": prod["id"], "category_id": cat_id, "client_request_id": crid})
        assert o2.status_code == 200
        assert o2.json()["id"] == payment_id
        pytest.payment_id = payment_id
        pytest.cat_id = cat_id

    def test_activate_campaign_in_process(self, expert_tok):
        """Simulate verified payment in-process by inserting payment doc and calling activate_campaign."""
        if not hasattr(pytest, "payment_id"):
            pytest.skip("no payment created")
        import asyncio
        async def _run():
            # must import server first per instructions
            import server  # noqa: F401
            from server import db
            import growth
            pay = await db.payments.find_one({"id": pytest.payment_id}, {"_id": 0})
            assert pay and pay["purpose"] == "promotion"
            return await growth.activate_campaign(pay, "pay_test_phase4", "test")
        out = asyncio.get_event_loop().run_until_complete(_run())
        assert out["status"] == "paid"

    def test_sponsored_visibility(self, customer_tok, expert_tok):
        tok, _ = customer_tok
        cat_id = pytest.cat_id
        r = requests.get(f"{API}/public/sponsored", params={"category": cat_id}, headers=H(tok))
        assert r.status_code == 200
        data = r.json()
        assert data["label"] == "Sponsored"
        found = any(e.get("sponsored") and e.get("sponsor_label") == "Sponsored"
                    for e in (data["top"] + data["boost"]))
        assert found, f"active campaign should appear: {data}"

    def test_organic_experts_has_completed_services(self, customer_tok):
        tok, _ = customer_tok
        r = requests.get(f"{API}/public/experts", headers=H(tok))
        assert r.status_code == 200
        experts = r.json()
        assert isinstance(experts, list) and len(experts) >= 1
        assert "completed_services" in experts[0]


# ============================================================= VERIFICATION
class TestVerification:
    def test_expert_verification_initial(self, expert_tok):
        tok, _ = expert_tok
        r = requests.get(f"{API}/expert/verification", headers=H(tok))
        assert r.status_code == 200
        assert r.json().get("disclaimer")

    def test_admin_verifications_rbac(self, customer_tok):
        tok, _ = customer_tok
        r = requests.get(f"{API}/admin/verifications", headers=H(tok))
        assert r.status_code == 403

    def test_admin_cannot_set_verified_via_experts_put(self, admin_tok, expert_tok):
        atok, _ = admin_tok
        _, u = expert_tok
        r = requests.put(f"{API}/admin/experts/{u['id']}", headers=H(atok), json={"verified": True})
        assert r.status_code == 400

    def test_admin_vdoc_non_admin_token_404(self, customer_tok, expert_tok):
        ctok, _ = customer_tok
        _, u = expert_tok
        r = requests.get(f"{API}/admin/verification-docs/{u['id']}/anything", params={"token": ctok})
        assert r.status_code == 404


# ============================================================= HOME CMS
class TestHomeCMS:
    def test_banner_crud(self, admin_tok):
        tok, _ = admin_tok
        r = requests.post(f"{API}/admin/banners", headers=H(tok),
                          json={"title": "TEST Banner Phase4", "subtitle": "test", "action_type": "none", "action_target": ""})
        assert r.status_code == 200, r.text
        bid = r.json()["id"]
        pytest.banner_id = bid
        # publish without image -> 422
        rp = requests.post(f"{API}/admin/banners/{bid}/status", headers=H(tok), json={"status": "published"})
        assert rp.status_code == 422

    def test_section_create_update_publish(self, admin_tok, customer_tok):
        atok, _ = admin_tok
        # Create section
        r = requests.post(f"{API}/admin/home/sections", headers=H(atok),
                         json={"title": "TEST Phase4 Section", "subtitle": "test", "content": "experts", "source": "featured",
                               "category_ids": [], "expert_ids": [], "service_ids": [], "max_items": 5, "active": True})
        assert r.status_code == 200, r.text
        sid = r.json()["id"]
        pytest.section_id = sid
        # /admin/home should show unpublished_changes True
        h = requests.get(f"{API}/admin/home", headers=H(atok)).json()
        assert h["unpublished_changes"] is True
        # Public home should NOT yet have new section unless already published
        ctok, _ = customer_tok
        pre = requests.get(f"{API}/public/home", headers=H(ctok)).json()
        pre_titles = {s["title"] for s in pre.get("sections", [])}
        assert "TEST Phase4 Section" not in pre_titles
        # Publish
        pub = requests.post(f"{API}/admin/home/publish", headers=H(atok))
        assert pub.status_code == 200
        # Section may be empty due to no featured experts -> hidden on public
        post = requests.get(f"{API}/public/home", headers=H(ctok)).json()
        assert "banners" in post and "sections" in post

    def test_customer_sees_only_published(self, customer_tok):
        tok, _ = customer_tok
        r = requests.get(f"{API}/public/home", headers=H(tok))
        assert r.status_code == 200
        data = r.json()
        assert isinstance(data.get("sections"), list)

    def test_cleanup_section_and_banner(self, admin_tok):
        tok, _ = admin_tok
        if hasattr(pytest, "section_id"):
            requests.delete(f"{API}/admin/home/sections/{pytest.section_id}", headers=H(tok))
            requests.post(f"{API}/admin/home/publish", headers=H(tok))
        if hasattr(pytest, "banner_id"):
            # archive banner so it never leaks to customer home
            requests.post(f"{API}/admin/banners/{pytest.banner_id}/status", headers=H(tok), json={"status": "archived"})


# ============================================================= EARNINGS
class TestEarnings:
    def test_expert_earnings_summary(self, expert_tok):
        tok, _ = expert_tok
        r = requests.get(f"{API}/expert/earnings", headers=H(tok))
        assert r.status_code == 200
        s = r.json()["summary"]
        for k in ["gross", "commission", "refunds", "other_deductions", "net", "pending", "available", "requested", "processing", "paid_out"]:
            assert k in s
        assert s["reconciles"] is True

    def test_earnings_rbac(self, customer_tok):
        tok, _ = customer_tok
        r = requests.get(f"{API}/expert/earnings", headers=H(tok))
        assert r.status_code == 403


# ============================================================= PAYOUTS
class TestPayouts:
    def test_expert_payout_account_validation(self, expert_tok):
        tok, _ = expert_tok
        # invalid bank
        r = requests.put(f"{API}/expert/payout-account", headers=H(tok),
                         json={"method": "bank", "holder_name": "Guru One", "account_number": "123", "ifsc": "BAD"})
        assert r.status_code == 422
        # valid bank
        r2 = requests.put(f"{API}/expert/payout-account", headers=H(tok),
                          json={"method": "bank", "holder_name": "Guru One", "account_number": "123456789012", "ifsc": "HDFC0001234"})
        assert r2.status_code == 200, r2.text
        assert r2.json()["masked"].startswith("A/c ")

    def test_payout_without_balance_422(self, expert_tok):
        tok, _ = expert_tok
        # may 409 if a payout is already open, 422 if no balance; both are acceptable "no-fund" responses
        crid = f"test-payout-{uuid.uuid4().hex[:10]}"
        r = requests.post(f"{API}/expert/payouts", headers=H(tok),
                          json={"amount": 100, "client_request_id": crid})
        assert r.status_code in (409, 422), r.text

    def test_admin_payouts_list(self, admin_tok):
        tok, _ = admin_tok
        r = requests.get(f"{API}/admin/payouts", headers=H(tok))
        assert r.status_code == 200
        assert "items" in r.json() and "totals" in r.json() and "settings" in r.json()

    def test_admin_payouts_export_csv(self, admin_tok):
        tok, _ = admin_tok
        r = requests.get(f"{API}/admin/payouts/export", headers=H(tok))
        assert r.status_code == 200
        assert "payout_ref,expert_name" in r.text

    def test_payouts_rbac(self, customer_tok):
        tok, _ = customer_tok
        r = requests.get(f"{API}/admin/payouts", headers=H(tok))
        assert r.status_code == 403


# ============================================================= ADMIN OPS
class TestAdminOps:
    def test_metrics(self, admin_tok):
        tok, _ = admin_tok
        r = requests.get(f"{API}/admin/metrics",
                         params={"date_from": "2025-01-01", "date_to": "2026-12-31"},
                         headers=H(tok))
        assert r.status_code == 200
        data = r.json()
        assert isinstance(data, dict)

    def test_metrics_invalid_date(self, admin_tok):
        tok, _ = admin_tok
        r = requests.get(f"{API}/admin/metrics", params={"date_from": "bad", "date_to": "worse"}, headers=H(tok))
        assert r.status_code == 422

    def test_admin_search(self, admin_tok):
        tok, _ = admin_tok
        r = requests.get(f"{API}/admin/search", params={"q": "guru"}, headers=H(tok))
        assert r.status_code == 200

    def test_admin_commercial(self, admin_tok, expert_tok):
        tok, _ = admin_tok
        _, u = expert_tok
        r = requests.get(f"{API}/admin/experts/{u['id']}/commercial", headers=H(tok))
        assert r.status_code == 200

    def test_support_case_crud(self, admin_tok):
        tok, _ = admin_tok
        c = requests.post(f"{API}/admin/support-cases", headers=H(tok),
                          json={"subject": "TEST Phase4 case", "description": "automated", "category": "other", "priority": "low"})
        assert c.status_code == 200, c.text
        cid = c.json()["id"]
        # add note
        n = requests.post(f"{API}/admin/support-cases/{cid}/note", headers=H(tok), json={"text": "test note content"})
        assert n.status_code == 200
        # resolve without resolution -> 422
        s1 = requests.post(f"{API}/admin/support-cases/{cid}/status", headers=H(tok), json={"status": "resolved", "resolution": ""})
        assert s1.status_code == 422
        # resolve with resolution -> 200
        s2 = requests.post(f"{API}/admin/support-cases/{cid}/status", headers=H(tok), json={"status": "resolved", "resolution": "fixed"})
        assert s2.status_code == 200

    def test_notifications(self, expert_tok):
        tok, _ = expert_tok
        r = requests.get(f"{API}/notifications", headers=H(tok))
        assert r.status_code == 200
        assert isinstance(r.json(), list)

    def test_audit_log_has_entries(self, admin_tok):
        tok, _ = admin_tok
        r = requests.get(f"{API}/admin/audit", headers=H(tok))
        assert r.status_code == 200
        actions = {e.get("action") for e in r.json()}
        # Should contain at least one of our Phase 4 actions
        assert any(a.startswith(("promo_", "banner_", "home_", "payout_", "support_", "verification_", "campaign_", "expert_")) for a in actions)

    def test_rbac_admin_endpoints_block_customer(self, customer_tok):
        tok, _ = customer_tok
        for ep in ["/admin/metrics?date_from=2025-01-01&date_to=2026-12-31", "/admin/search?q=a",
                   "/admin/support-cases", "/admin/audit", "/admin/banners", "/admin/home"]:
            r = requests.get(f"{API}{ep}", headers=H(tok))
            assert r.status_code == 403, f"{ep} -> {r.status_code}"
