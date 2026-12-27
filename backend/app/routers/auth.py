"""Authentication endpoints for the personal access lock."""

from fastapi import APIRouter, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from app.auth import (
    clear_session_cookie,
    create_session_token,
    extract_token_from_request,
    set_session_cookie,
    verify_access_key,
    verify_session_token,
)
from app.config import get_settings

router = APIRouter(prefix="/api/auth", tags=["auth"])


class LoginRequest(BaseModel):
    access_key: str = Field(..., min_length=1, max_length=256)


class AuthStatusResponse(BaseModel):
    authenticated: bool
    configured: bool
    live_model: str
    chat_model: str


@router.get("/status", response_model=AuthStatusResponse)
async def auth_status(request: Request) -> AuthStatusResponse:
    settings = get_settings()
    token = extract_token_from_request(request)
    is_valid = verify_session_token(token, settings)
    return AuthStatusResponse(
        authenticated=is_valid,
        configured=bool(settings.app_access_key),
        live_model=settings.gemini_live_model,
        chat_model=settings.gemini_chat_model,
    )


@router.post("/login")
async def login(payload: LoginRequest, request: Request, response: Response) -> dict[str, bool]:
    settings = get_settings()
    if not settings.app_access_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="APP_ACCESS_KEY no está configurada en el servidor.",
        )

    if not verify_access_key(payload.access_key, settings):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Clave de acceso incorrecta.",
        )

    token = create_session_token(settings)
    set_session_cookie(response, token, request, settings)
    return {"authenticated": True}


@router.post("/logout")
async def logout(request: Request, response: Response) -> dict[str, bool]:
    clear_session_cookie(response, request)
    return {"authenticated": False}
