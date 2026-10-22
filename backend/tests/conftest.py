"""Shared fixtures for Saarthi backend tests."""
import os
import uuid
import pytest
import requests

BASE_URL = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/") if os.environ.get("EXPO_PUBLIC_BACKEND_URL") else None
if not BASE_URL:
    # fall back to reading frontend/.env
    env_path = "/app/frontend/.env"
    if os.path.exists(env_path):
        with open(env_path) as f:
            for line in f:
                if line.startswith("EXPO_PUBLIC_BACKEND_URL="):
                    BASE_URL = line.split("=", 1)[1].strip().strip('"').rstrip("/")

API = f"{BASE_URL}/api"

ADMIN_EMAIL = "admin@saarthiapp.com"
ADMIN_PASSWORD = "113070Shubham@7"
EXPERT_EMAIL = "guru1@test.com"
EXPERT_PASSWORD = "Expert@1234"
CUSTOMER_EMAIL = "cust1@test.com"
CUSTOMER_PASSWORD = "Cust@1234"


@pytest.fixture(scope="session")
def api():
    return API


@pytest.fixture(scope="session")
def session():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


def _login(session, email, password):
    r = session.post(f"{API}/auth/login", json={"email": email, "password": password})
    assert r.status_code == 200, f"Login failed {email}: {r.status_code} {r.text}"
    return r.json()["token"]


@pytest.fixture(scope="session")
def admin_token(session):
    return _login(session, ADMIN_EMAIL, ADMIN_PASSWORD)


@pytest.fixture(scope="session")
def expert_token(session):
    return _login(session, EXPERT_EMAIL, EXPERT_PASSWORD)


@pytest.fixture(scope="session")
def customer_token(session):
    return _login(session, CUSTOMER_EMAIL, CUSTOMER_PASSWORD)


@pytest.fixture
def auth(session):
    def _h(token):
        return {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    return _h


def unique_email(prefix="test"):
    return f"TEST_{prefix}_{uuid.uuid4().hex[:8]}@example.com"
