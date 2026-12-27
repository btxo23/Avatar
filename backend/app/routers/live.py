"""Protected WebSocket endpoint for Gemini Live API voice streaming."""

from fastapi import APIRouter, WebSocket

from app.auth import extract_token_from_websocket, verify_session_token
from app.config import get_settings
from app.services.live_service import run_live_bridge

router = APIRouter(tags=["live"])


@router.websocket("/ws/live")
async def websocket_live(websocket: WebSocket) -> None:
    """Reject unauthenticated WebSocket handshakes BEFORE opening Gemini Live."""
    settings = get_settings()
    token = extract_token_from_websocket(websocket)
    if not verify_session_token(token, settings):
        # Closing prior to accept() rejects the HTTP Upgrade handshake (403)
        await websocket.close(code=1008, reason="Unauthorized")
        return

    await websocket.accept()
    await run_live_bridge(websocket, settings)
