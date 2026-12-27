"""Protected fast text chat endpoint using gemini-3.5-flash-lite."""

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.auth import require_auth
from app.config import get_settings
from app.services.chat_service import ChatMessage, ChatResponse, generate_fast_chat_reply

router = APIRouter(prefix="/api", tags=["chat"])


class ChatRequest(BaseModel):
    messages: list[ChatMessage] = Field(..., min_length=1, max_length=40)


@router.post("/chat", response_model=ChatResponse, dependencies=[Depends(require_auth)])
async def chat_endpoint(payload: ChatRequest) -> ChatResponse:
    settings = get_settings()
    try:
        return await generate_fast_chat_reply(payload.messages, settings)
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Error al consultar Gemini: {exc}",
        ) from exc
