"""Fast text chat service powered by gemini-3.5-flash-lite with minimal thinking."""

from __future__ import annotations

import asyncio
import logging
import random
from typing import Literal

from google import genai
from google.genai import errors, types
from pydantic import BaseModel, Field

from app.config import Settings
from app.prompts import CHAT_SYSTEM_INSTRUCTION

logger = logging.getLogger(__name__)


class ChatMessage(BaseModel):
    role: Literal["user", "model"]
    text: str = Field(..., min_length=1, max_length=8000)


class ChatResponse(BaseModel):
    reply: str
    model: str


def _is_rate_limit_error(exc: Exception) -> bool:
    if isinstance(exc, errors.APIError):
        return exc.code == 429 or "RESOURCE_EXHAUSTED" in str(exc)
    return "429" in str(exc) or "RESOURCE_EXHAUSTED" in str(exc)


def _build_thinking_config() -> types.ThinkingConfig:
    thinking_level = getattr(types, "ThinkingLevel", None)
    if thinking_level is not None and hasattr(thinking_level, "MINIMAL"):
        return types.ThinkingConfig(thinking_level=thinking_level.MINIMAL)
    return types.ThinkingConfig(thinking_level="MINIMAL")  # type: ignore[arg-type]


async def generate_fast_chat_reply(
    messages: list[ChatMessage],
    settings: Settings,
    max_retries: int = 3,
) -> ChatResponse:
    """Send a stateless multi-turn conversation to gemini-3.5-flash-lite.

    Does NOT enable google_search to keep cost and latency minimal.
    Retries with exponential backoff on HTTP 429 / RESOURCE_EXHAUSTED.
    """
    if not settings.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY no está configurada en el servidor.")

    client = genai.Client(api_key=settings.gemini_api_key)
    contents = [
        types.Content(
            role=msg.role,
            parts=[types.Part.from_text(text=msg.text)],
        )
        for msg in messages
    ]

    config = types.GenerateContentConfig(
        system_instruction=CHAT_SYSTEM_INSTRUCTION,
        thinking_config=_build_thinking_config(),
        temperature=0.7,
    )

    last_error: Exception | None = None
    for attempt in range(max_retries + 1):
        try:
            response = await client.aio.models.generate_content(
                model=settings.gemini_chat_model,
                contents=contents,
                config=config,
            )
            reply_text = (response.text or "").strip()
            if not reply_text:
                reply_text = "No recibí texto de respuesta. ¿Puedes reformularlo?"
            return ChatResponse(reply=reply_text, model=settings.gemini_chat_model)
        except Exception as exc:
            last_error = exc
            if _is_rate_limit_error(exc) and attempt < max_retries:
                delay = (0.8 * (2**attempt)) + random.uniform(0.0, 0.4)
                logger.warning(
                    "Gemini 429 rate limit on chat (attempt %d/%d). Retrying in %.2fs",
                    attempt + 1,
                    max_retries,
                    delay,
                )
                await asyncio.sleep(delay)
                continue
            raise

    assert last_error is not None
    raise last_error
