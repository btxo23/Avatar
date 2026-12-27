"""FastAPI application entrypoint serving /api/*, /ws/*, and compiled Vite frontend."""

from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.config import get_settings
from app.routers import auth, chat, live

settings = get_settings()

app = FastAPI(
    title="Avatar — Asistente Personal",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
)

if settings.cors_origin_list:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["*"],
    )


@app.get("/api/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok"}


app.include_router(auth.router)
app.include_router(chat.router)
app.include_router(live.router)

# Serve compiled frontend static files in production (Cloud Run multi-stage Docker build)
static_path = Path(settings.static_dir)
if static_path.is_dir():
    assets_path = static_path / "assets"
    if assets_path.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_path)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str) -> FileResponse:
        candidate = (static_path / full_path).resolve()
        if (
            full_path
            and candidate.is_file()
            and str(candidate).startswith(str(static_path.resolve()))
        ):
            return FileResponse(candidate)
        return FileResponse(static_path / "index.html")
