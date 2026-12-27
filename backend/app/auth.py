"""Personal access lock using signed HttpOnly session cookies (stateless)."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from fastapi import HTTPException, Request, Response, WebSocket, status

from app.config import Settings, get_settings

SESSION_COOKIE_NAME = "avatar_session"


def _sign(payload: str, secret: bytes) -> str:
    return hmac.new(secret, payload.encode("utf-8"), hashlib.sha256).hexdigest()


def create_session_token(settings: Settings) -> str:
    """Create a stateless HMAC-signed session token."""
    expires_at = int(time.time()) + settings.session_ttl_seconds
    nonce = secrets.token_urlsafe(12)
    payload = f"{expires_at}.{nonce}"
    signature = _sign(payload, settings.effective_session_secret)
    return f"{payload}.{signature}"


def verify_session_token(token: str | None, settings: Settings) -> bool:
    """Validate token signature and expiration using timing-safe comparison."""
    if not token or not settings.app_access_key:
        return False
    parts = token.split(".")
    if len(parts) != 3:
        return False
    expires_raw, nonce, signature = parts
    try:
        expires_at = int(expires_raw)
    except ValueError:
        return False
    if expires_at < int(time.time()):
        return False
    payload = f"{expires_raw}.{nonce}"
    expected = _sign(payload, settings.effective_session_secret)
    return hmac.compare_digest(signature, expected)


def verify_access_key(provided_key: str, settings: Settings) -> bool:
    """Timing-safe comparison against APP_ACCESS_KEY."""
    if not settings.app_access_key or not provided_key:
        return False
    return hmac.compare_digest(provided_key.strip(), settings.app_access_key.strip())


def is_https_request(request: Request) -> bool:
    forwarded_proto = request.headers.get("x-forwarded-proto", "")
    return request.url.scheme == "https" or forwarded_proto.lower() == "https"


def set_session_cookie(response: Response, token: str, request: Request, settings: Settings) -> None:
    """Attach signed HttpOnly session cookie."""
    secure = is_https_request(request)
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=settings.session_ttl_seconds,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
    )


def clear_session_cookie(response: Response, request: Request) -> None:
    secure = is_https_request(request)
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        httponly=True,
        samesite="lax",
        secure=secure,
        path="/",
    )


def extract_token_from_request(request: Request) -> str | None:
    cookie_token = request.cookies.get(SESSION_COOKIE_NAME)
    if cookie_token:
        return cookie_token
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return None


def extract_token_from_websocket(websocket: WebSocket) -> str | None:
    cookie_token = websocket.cookies.get(SESSION_COOKIE_NAME)
    if cookie_token:
        return cookie_token
    auth_header = websocket.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    query_token = websocket.query_params.get("token")
    if query_token:
        return query_token
    return None


def require_auth(request: Request) -> None:
    """FastAPI dependency that blocks unauthenticated REST requests."""
    settings = get_settings()
    if not settings.app_access_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="APP_ACCESS_KEY no está configurada en el servidor.",
        )
    token = extract_token_from_request(request)
    if not verify_session_token(token, settings):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Sesión no autenticada. Ingresa tu clave personal.",
        )
