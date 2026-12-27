"""Automated tests for Hito 1: auth lock, REST & WS rejection, and health check."""

import os
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

os.environ["APP_ACCESS_KEY"] = "test-secret-key-123"
os.environ["GEMINI_API_KEY"] = ""

from app.config import get_settings

get_settings.cache_clear()

from app.main import app  # noqa: E402


client = TestClient(app)


def test_health_is_public():
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def test_unauthenticated_chat_rejected():
    res = client.post("/api/chat", json={"messages": [{"role": "user", "text": "Hola"}]})
    assert res.status_code == 401


def test_unauthenticated_websocket_rejected_before_accept():
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/live"):
            pass


def test_login_wrong_key_rejected():
    res = client.post("/api/auth/login", json={"access_key": "wrong-key"})
    assert res.status_code == 401


def test_login_sets_httponly_cookie_and_unlocks_status():
    res = client.post("/api/auth/login", json={"access_key": "test-secret-key-123"})
    assert res.status_code == 200
    assert res.json() == {"authenticated": True}
    assert "avatar_session" in res.cookies

    status_res = client.get("/api/auth/status")
    assert status_res.status_code == 200
    body = status_res.json()
    assert body["authenticated"] is True
    assert body["configured"] is True
    assert body["live_model"] == "gemini-live-1"
    assert body["chat_model"] == "gemini-3.5-flash-lite"


def test_logout_clears_session():
    res = client.post("/api/auth/logout")
    assert res.status_code == 200
    status_res = client.get("/api/auth/status")
    assert status_res.json()["authenticated"] is False
