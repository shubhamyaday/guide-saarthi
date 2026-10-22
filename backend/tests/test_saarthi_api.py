"""End-to-end Saarthi backend tests via public API.

Covers:
- Auth: register / login / me / change-password
- Customer profile GET/PUT
- Admin create expert -> temp password -> expert blocked by must_change_password
- Expert profile update ignores status/verified/role
- Service CRUD + status (approved only)
- Marketplace visibility & filters (q, category, language, max_price, available)
- RBAC: 401 unauthenticated, 403 customer/expert hitting admin
- register with role=admin still creates customer
- public expert endpoints do not leak email
- suspended account login blocked; token invalidated
- admin reset password invalidates old password
"""
import time
import uuid
import pytest
import requests
import sys, os
sys.path.insert(0, os.path.dirname(__file__))
from conftest import (  # noqa: E402
    API, ADMIN_EMAIL, ADMIN_PASSWORD, EXPERT_EMAIL, EXPERT_PASSWORD,
    CUSTOMER_EMAIL, CUSTOMER_PASSWORD, unique_email,
)


# ---------------- Health / Support ----------------
def test_public_support_reachable(session):
    r = session.get(f"{API}/public/support")
    assert r.status_code == 200
    assert "support_phone" in r.json()


# ---------------- Auth ----------------
class TestAuth:
    def test_login_admin(self, session):
        r = session.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD})
        assert r.status_code == 200
        d = r.json()
        assert d["user"]["role"] == "admin"
        assert "token" in d
        assert "password_hash" not in d["user"]

    def test_login_wrong_password(self, session):
        r = session.post(f"{API}/auth/login", json={"email": ADMIN_EMAIL, "password": "wrong!!!!"})
        assert r.status_code == 401

    def test_me_requires_auth(self, session):
        r = session.get(f"{API}/auth/me")
        assert r.status_code == 401

    def test_me_returns_user(self, session, customer_token, auth):
        r = session.get(f"{API}/auth/me", headers=auth(customer_token))
        assert r.status_code == 200
        assert r.json()["role"] == "customer"
        assert r.json()["email"].lower() == CUSTOMER_EMAIL.lower()

    def test_register_customer_and_login(self, session):
        email = unique_email("cust")
        payload = {
            "email": email, "password": "Secret1234",
            "full_name": "Test Customer", "dob": "1995-05-20",
            "birth_time": "12:30", "birth_time_unknown": False,
            "sex": "male", "birthplace": "Mumbai"
        }
        r = session.post(f"{API}/auth/register", json=payload)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["user"]["role"] == "customer"
        assert d["user"]["email"] == email.lower()
        # Login works
        r2 = session.post(f"{API}/auth/login", json={"email": email, "password": "Secret1234"})
        assert r2.status_code == 200

    def test_register_with_birth_time_unknown(self, session):
        email = unique_email("unk")
        r = session.post(f"{API}/auth/register", json={
            "email": email, "password": "Secret1234", "full_name": "Unknown Time",
            "dob": "1990-01-01", "birth_time": None, "birth_time_unknown": True,
            "sex": "decline", "birthplace": "Pune",
        })
        assert r.status_code == 200

    def test_register_rejects_missing_birth_time(self, session):
        r = session.post(f"{API}/auth/register", json={
            "email": unique_email("x"), "password": "Secret1234", "full_name": "No Time",
            "dob": "1990-01-01", "birth_time_unknown": False,
            "sex": "male", "birthplace": "Delhi",
        })
        assert r.status_code == 422

    def test_register_with_role_admin_still_customer(self, session):
        """Extra `role` field in body must not escalate to admin."""
        email = unique_email("roleadmin")
        r = session.post(f"{API}/auth/register", json={
            "email": email, "password": "Secret1234", "full_name": "Role Admin",
            "dob": "1990-01-01", "birth_time": "10:00", "birth_time_unknown": False,
            "sex": "male", "birthplace": "Chennai",
            "role": "admin",
        })
        assert r.status_code == 200
        assert r.json()["user"]["role"] == "customer"

    def test_register_weak_password_rejected(self, session):
        r = session.post(f"{API}/auth/register", json={
            "email": unique_email("weak"), "password": "short",
            "full_name": "Weak", "dob": "1990-01-01", "birth_time": "10:00",
            "birth_time_unknown": False, "sex": "male", "birthplace": "Delhi",
        })
        assert r.status_code == 422


# ---------------- Customer profile ----------------
class TestCustomerProfile:
    def test_get_profile(self, session, customer_token, auth):
        r = session.get(f"{API}/customer/profile", headers=auth(customer_token))
        assert r.status_code == 200
        assert r.json().get("email", "").lower() == CUSTOMER_EMAIL.lower()

    def test_update_profile_persists(self, session, customer_token, auth):
        new_name = f"Cust Edited {uuid.uuid4().hex[:4]}"
        payload = {
            "full_name": new_name, "dob": "1992-02-02",
            "birth_time": "09:15", "birth_time_unknown": False,
            "sex": "female", "birthplace": "Bengaluru",
        }
        r = session.put(f"{API}/customer/profile", headers=auth(customer_token), json=payload)
        assert r.status_code == 200, r.text
        assert r.json()["full_name"] == new_name
        # Verify via GET
        r2 = session.get(f"{API}/customer/profile", headers=auth(customer_token))
        assert r2.status_code == 200
        assert r2.json()["full_name"] == new_name
        assert r2.json()["birthplace"] == "Bengaluru"


# ---------------- RBAC ----------------
class TestRBAC:
    def test_admin_requires_auth(self, session):
        r = session.get(f"{API}/admin/summary")
        assert r.status_code == 401

    def test_admin_forbids_customer(self, session, customer_token, auth):
        r = session.get(f"{API}/admin/summary", headers=auth(customer_token))
        assert r.status_code == 403

    def test_admin_forbids_expert(self, session, expert_token, auth):
        r = session.get(f"{API}/admin/experts", headers=auth(expert_token))
        assert r.status_code == 403

    def test_customer_cannot_access_expert_profile(self, session, customer_token, auth):
        r = session.get(f"{API}/expert/profile", headers=auth(customer_token))
        assert r.status_code == 403

    def test_public_endpoints_require_login(self, session):
        for p in ["/public/experts", "/public/services", "/public/home", "/public/languages"]:
            r = session.get(f"{API}{p}")
            assert r.status_code == 401, p


# ---------------- Admin create expert (temp pw + forced change) ----------------
class TestAdminCreateExpert:
    def test_create_expert_temp_password_flow(self, session, admin_token, auth):
        email = unique_email("expert")
        r = session.post(f"{API}/admin/experts", headers=auth(admin_token), json={
            "email": email, "full_name": "Temp Expert", "categories": [],
        })
        assert r.status_code == 200, r.text
        d = r.json()
        temp_pw = d["temporary_password"]
        assert temp_pw and len(temp_pw) >= 10
        assert d["expert"]["email"] == email.lower()
        assert d["expert"]["must_change_password"] is True
        uid = d["expert"]["id"]

        # Expert logs in but must change password -> protected routes 403
        lr = session.post(f"{API}/auth/login", json={"email": email.lower(), "password": temp_pw})
        assert lr.status_code == 200
        tok = lr.json()["token"]
        pr = session.get(f"{API}/expert/profile", headers={"Authorization": f"Bearer {tok}"})
        assert pr.status_code == 403
        assert "password change required" in pr.text.lower()

        # /auth/me should still work (uses current_user_any)
        me = session.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {tok}"})
        assert me.status_code == 200
        assert me.json()["must_change_password"] is True

        # Change password
        cp = session.post(f"{API}/auth/change-password",
                          headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"},
                          json={"current_password": temp_pw, "new_password": "NewExpert#2026"})
        assert cp.status_code == 200
        new_tok = cp.json()["token"]
        # Old token invalidated
        old = session.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {tok}"})
        assert old.status_code == 401
        # Access expert profile now
        pr2 = session.get(f"{API}/expert/profile", headers={"Authorization": f"Bearer {new_tok}"})
        assert pr2.status_code == 200
        assert pr2.json()["status"] == "pending"

        # Expert profile update ignores status / verified / role
        up = session.put(f"{API}/expert/profile",
                        headers={"Authorization": f"Bearer {new_tok}", "Content-Type": "application/json"},
                        json={
                            "full_name": "Temp Expert Updated",
                            "title": "Astro Guru",
                            "bio": "Experienced",
                            "languages": ["English"],
                            "years_experience": 5,
                            "specializations": ["Vedic"],
                            "categories": [],
                            "location": "Delhi",
                            "call_enabled": True, "chat_enabled": False,
                            "available_now": True, "availability_notes": "",
                            "status": "approved", "verified": True, "role": "admin",
                        })
        assert up.status_code == 200
        v = up.json()
        assert v["status"] == "pending"
        assert v["verified"] is False
        assert "role" not in v or v.get("role") != "admin"

        # Create unapproved service forbidden
        cats = session.get(f"{API}/public/categories", headers={"Authorization": f"Bearer {new_tok}"})
        assert cats.status_code == 200
        cat_id = cats.json()[0]["id"]
        svc_payload = {
            "title": "Test Reading", "category_id": cat_id,
            "description": "A test service description.", "price": 100,
            "service_type": "voice_per_min", "duration_minutes": 10,
            "delivery_time": "", "instructions": "", "availability": "",
        }
        cs = session.post(f"{API}/expert/services",
                        headers={"Authorization": f"Bearer {new_tok}", "Content-Type": "application/json"},
                        json=svc_payload)
        assert cs.status_code == 403

        # Admin resets password -> invalidates new_tok
        rp = session.post(f"{API}/admin/users/{uid}/reset-password", headers={"Authorization": f"Bearer {admin_token}"})
        assert rp.status_code == 200
        reset_pw = rp.json()["temporary_password"]
        # Old password fails
        lr2 = session.post(f"{API}/auth/login", json={"email": email, "password": "NewExpert#2026"})
        assert lr2.status_code == 401
        # Reset works
        lr3 = session.post(f"{API}/auth/login", json={"email": email, "password": reset_pw})
        assert lr3.status_code == 200
        # Old token invalid
        old2 = session.get(f"{API}/auth/me", headers={"Authorization": f"Bearer {new_tok}"})
        assert old2.status_code == 401

        # Suspend account -> login blocked; token invalidated
        susp = session.post(f"{API}/admin/users/{uid}/account-status",
                          headers={"Authorization": f"Bearer {admin_token}", "Content-Type": "application/json"},
                          json={"account_status": "suspended"})
        assert susp.status_code == 200
        lr4 = session.post(f"{API}/auth/login", json={"email": email, "password": reset_pw})
        assert lr4.status_code == 403


# ---------------- Marketplace visibility + filters ----------------
class TestMarketplace:
    def test_customer_sees_approved_expert_in_home(self, session, customer_token, auth):
        r = session.get(f"{API}/public/home", headers=auth(customer_token))
        assert r.status_code == 200
        d = r.json()
        emails = [e for ex in d.get("experts", []) for e in [ex.get("email")]]
        for ex in d.get("experts", []):
            assert "email" not in ex, "Email leaked in /public/home experts list"
        # Should have at least the seeded guru1 approved expert
        names = [ex["full_name"] for ex in d["experts"]]
        assert any(names), f"No experts in home: {names}"

    def test_experts_list_no_email_leak(self, session, customer_token, auth):
        r = session.get(f"{API}/public/experts", headers=auth(customer_token))
        assert r.status_code == 200
        for e in r.json():
            assert "email" not in e, "email leaked in public experts"
            assert "password_hash" not in e

    def test_services_list(self, session, customer_token, auth):
        r = session.get(f"{API}/public/services", headers=auth(customer_token))
        assert r.status_code == 200
        for s in r.json():
            assert "expert" in s
            assert "email" not in s.get("expert", {})

    def test_search_q_filter(self, session, customer_token, auth):
        r = session.get(f"{API}/public/experts?q=zzzzzzzzzzzzz", headers=auth(customer_token))
        assert r.status_code == 200
        assert r.json() == []

    def test_max_price_filter(self, session, customer_token, auth):
        r = session.get(f"{API}/public/services?max_price=0.01", headers=auth(customer_token))
        assert r.status_code == 200
        for s in r.json():
            assert s["price"] <= 0.01

    def test_languages_list(self, session, customer_token, auth):
        r = session.get(f"{API}/public/languages", headers=auth(customer_token))
        assert r.status_code == 200
        assert isinstance(r.json(), list)

    def test_available_filter(self, session, customer_token, auth):
        r = session.get(f"{API}/public/experts?available=true", headers=auth(customer_token))
        assert r.status_code == 200
        for e in r.json():
            assert e["available_now"] is True


# ---------------- Admin settings (support contact) ----------------
class TestAdminSettings:
    def test_settings_update_and_public_support(self, session, admin_token, auth):
        payload = {
            "support_phone": "+919999900001",
            "support_whatsapp": "+919999900002",
            "support_hours": "Mon-Sat 10-6 IST",
        }
        r = session.put(f"{API}/admin/settings", headers=auth(admin_token), json=payload)
        assert r.status_code == 200, r.text
        pub = session.get(f"{API}/public/support")
        assert pub.status_code == 200
        assert pub.json()["support_whatsapp"] == "+919999900002"
        assert pub.json()["support_hours"] == "Mon-Sat 10-6 IST"


# ---------------- Admin category CRUD ----------------
class TestCategoriesAdmin:
    def test_create_update_category(self, session, admin_token, auth):
        name = f"TEST_CAT_{uuid.uuid4().hex[:6]}"
        r = session.post(f"{API}/admin/categories", headers=auth(admin_token), json={
            "name": name, "description": "test", "icon": "sparkles-outline", "active": True, "order": 999,
        })
        assert r.status_code == 200, r.text
        cid = r.json()["id"]
        r2 = session.put(f"{API}/admin/categories/{cid}", headers=auth(admin_token), json={
            "name": name + " v2", "description": "updated", "icon": "sparkles-outline", "active": False, "order": 999,
        })
        assert r2.status_code == 200
        assert r2.json()["active"] is False
