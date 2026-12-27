"""Bidirectional real-time voice bridge to Gemini Live API (gemini-live-1)."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import random
from typing import Any

from fastapi import WebSocket, WebSocketDisconnect
from google import genai
from google.genai import errors, types

from app.config import Settings
from app.prompts import VOICE_SYSTEM_INSTRUCTION

logger = logging.getLogger(__name__)


class _GoAwayReconnect(Exception):
    """Internal signal to reconnect seamlessly using the saved resumption handle."""


def _is_retryable_live_error(exc: Exception) -> bool:
    if isinstance(exc, errors.APIError):
        return exc.code in (429, 500, 502, 503, 504, 1001, 1011) or "RESOURCE_EXHAUSTED" in str(exc)
    msg = str(exc)
    return any(code in msg for code in ("429", "RESOURCE_EXHAUSTED", "1001", "1011", "goaway"))


def _build_live_config(settings: Settings, resumption_handle: str | None) -> types.LiveConnectConfig:
    """Build compact LiveConnectConfig (no google_search, no bloated schemas)."""
    config_kwargs: dict[str, Any] = {
        "response_modalities": [types.Modality.AUDIO],
        "system_instruction": types.Content(
            parts=[types.Part.from_text(text=VOICE_SYSTEM_INSTRUCTION)]
        ),
        "speech_config": types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(
                    voice_name=settings.gemini_live_voice
                )
            )
        ),
        "input_audio_transcription": types.AudioTranscriptionConfig(),
        "output_audio_transcription": types.AudioTranscriptionConfig(),
        "session_resumption": types.SessionResumptionConfig(
            handle=resumption_handle,
        ),
        "context_window_compression": types.ContextWindowCompressionConfig(
            sliding_window=types.SlidingWindow(),
        ),
    }
    return types.LiveConnectConfig(**config_kwargs)


async def _safe_send_json(websocket: WebSocket, payload: dict[str, Any]) -> None:
    try:
        await websocket.send_text(json.dumps(payload, ensure_ascii=False))
    except Exception:
        pass


async def _safe_send_bytes(websocket: WebSocket, data: bytes) -> None:
    try:
        await websocket.send_bytes(data)
    except Exception:
        pass


async def run_live_bridge(websocket: WebSocket, settings: Settings) -> None:
    """Bridge browser WebSocket <-> Gemini Live API with barge-in and GoAway resumption.

    Browser -> Backend:
      - Binary frames: 16-bit PCM mono 16kHz little-endian audio chunks
      - Text JSON: {"type": "text", "text": "..."} or {"type": "ping"}

    Backend -> Browser:
      - Binary frames: 16-bit PCM mono 24kHz little-endian audio chunks
      - Text JSON: status, interrupted, turn_complete, transcript, error, pong
    """
    if not settings.gemini_api_key:
        await _safe_send_json(
            websocket,
            {"type": "error", "message": "GEMINI_API_KEY no está configurada en el servidor."},
        )
        await websocket.close(code=1011, reason="Missing GEMINI_API_KEY")
        return

    client = genai.Client(
        api_key=settings.gemini_api_key,
        http_options={"api_version": "v1beta"},
    )

    resumption_handle: str | None = None
    retry_attempt = 0
    max_retries = 3
    client_disconnected = False

    # Queue decouples browser WebSocket reads from Gemini Live reconnects
    inbound_queue: asyncio.Queue[tuple[str, Any]] = asyncio.Queue(maxsize=256)

    async def read_browser_loop() -> None:
        nonlocal client_disconnected
        try:
            while True:
                message = await websocket.receive()
                msg_type = message.get("type")
                if msg_type == "websocket.disconnect":
                    client_disconnected = True
                    await inbound_queue.put(("disconnect", None))
                    return
                if message.get("bytes") is not None:
                    if inbound_queue.full():
                        with contextlib.suppress(asyncio.QueueEmpty):
                            inbound_queue.get_nowait()
                    await inbound_queue.put(("audio", message["bytes"]))
                elif message.get("text") is not None:
                    try:
                        data = json.loads(message["text"])
                    except json.JSONDecodeError:
                        continue
                    if data.get("type") == "ping":
                        await _safe_send_json(websocket, {"type": "pong"})
                    elif data.get("type") == "text" and isinstance(data.get("text"), str):
                        await inbound_queue.put(("text", data["text"].strip()))
        except WebSocketDisconnect:
            client_disconnected = True
            await inbound_queue.put(("disconnect", None))
        except Exception as exc:
            logger.debug("Browser WS read loop ended: %s", exc)
            client_disconnected = True
            await inbound_queue.put(("disconnect", None))

    browser_reader = asyncio.create_task(read_browser_loop())

    try:
        while not client_disconnected:
            config = _build_live_config(settings, resumption_handle)
            try:
                async with client.aio.live.connect(
                    model=settings.gemini_live_model,
                    config=config,
                ) as session:
                    retry_attempt = 0
                    await _safe_send_json(
                        websocket,
                        {
                            "type": "status",
                            "status": "ready",
                            "model": settings.gemini_live_model,
                            "resumed": resumption_handle is not None,
                        },
                    )

                    go_away_event = asyncio.Event()

                    async def forward_to_gemini() -> None:
                        while not go_away_event.is_set():
                            kind, payload = await inbound_queue.get()
                            if kind == "disconnect":
                                return
                            if kind == "audio" and payload:
                                await session.send_realtime_input(
                                    audio=types.Blob(
                                        data=payload,
                                        mime_type="audio/pcm;rate=16000",
                                    )
                                )
                            elif kind == "text" and payload:
                                await session.send_client_content(
                                    turns=types.Content(
                                        role="user",
                                        parts=[types.Part.from_text(text=payload)],
                                    ),
                                    turn_complete=True,
                                )

                    async def forward_from_gemini() -> None:
                        nonlocal resumption_handle
                        async for response in session.receive():
                            # 1. Session resumption handle update
                            resumption_update = getattr(response, "session_resumption_update", None)
                            if resumption_update is not None:
                                new_handle = getattr(resumption_update, "new_handle", None)
                                if new_handle:
                                    resumption_handle = new_handle

                            # 2. GoAway notice (~10 min limit): trigger seamless reconnect
                            if getattr(response, "go_away", None) is not None:
                                logger.info("Received GoAway from Gemini Live API; reconnecting...")
                                go_away_event.set()
                                raise _GoAwayReconnect()

                            # 3. Server content: audio, barge-in interruption, transcripts
                            server_content = getattr(response, "server_content", None)
                            if server_content is None:
                                continue

                            if getattr(server_content, "interrupted", False):
                                await _safe_send_json(websocket, {"type": "interrupted"})

                            input_tx = getattr(server_content, "input_transcription", None)
                            if input_tx and getattr(input_tx, "text", None):
                                await _safe_send_json(
                                    websocket,
                                    {
                                        "type": "transcript",
                                        "role": "user",
                                        "text": input_tx.text,
                                        "finished": bool(getattr(input_tx, "finished", False)),
                                    },
                                )

                            output_tx = getattr(server_content, "output_transcription", None)
                            if output_tx and getattr(output_tx, "text", None):
                                await _safe_send_json(
                                    websocket,
                                    {
                                        "type": "transcript",
                                        "role": "assistant",
                                        "text": output_tx.text,
                                        "finished": bool(getattr(output_tx, "finished", False)),
                                    },
                                )

                            model_turn = getattr(server_content, "model_turn", None)
                            if model_turn and getattr(model_turn, "parts", None):
                                for part in model_turn.parts:
                                    inline_data = getattr(part, "inline_data", None)
                                    if inline_data and getattr(inline_data, "data", None):
                                        await _safe_send_bytes(websocket, inline_data.data)

                            if getattr(server_content, "turn_complete", False):
                                await _safe_send_json(websocket, {"type": "turn_complete"})

                    upstream_task = asyncio.create_task(forward_to_gemini())
                    downstream_task = asyncio.create_task(forward_from_gemini())

                    done, pending = await asyncio.wait(
                        {upstream_task, downstream_task},
                        return_when=asyncio.FIRST_COMPLETED,
                    )
                    for task in pending:
                        task.cancel()
                        with contextlib.suppress(asyncio.CancelledError):
                            await task

                    for task in done:
                        exc = task.exception()
                        if exc is not None:
                            raise exc

                    if client_disconnected:
                        break

            except _GoAwayReconnect:
                await _safe_send_json(
                    websocket,
                    {
                        "type": "status",
                        "status": "reconnecting",
                        "detail": "Renovando sesión de voz sin interrupciones...",
                    },
                )
                continue

            except Exception as exc:
                if client_disconnected:
                    break
                if _is_retryable_live_error(exc) and retry_attempt < max_retries:
                    retry_attempt += 1
                    delay = (1.0 * (2 ** (retry_attempt - 1))) + random.uniform(0.0, 0.5)
                    logger.warning(
                        "Retryable Gemini Live error (attempt %d/%d): %s",
                        retry_attempt,
                        max_retries,
                        exc,
                    )
                    await _safe_send_json(
                        websocket,
                        {
                            "type": "status",
                            "status": "reconnecting",
                            "detail": f"Reintentando conexión ({retry_attempt}/{max_retries})...",
                        },
                    )
                    await asyncio.sleep(delay)
                    continue

                logger.exception("Fatal Gemini Live session error: %s", exc)
                await _safe_send_json(
                    websocket,
                    {
                        "type": "error",
                        "message": f"Error en sesión de voz Gemini Live: {exc}",
                    },
                )
                break
    finally:
        browser_reader.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await browser_reader
