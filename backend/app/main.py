"""
FastAPI application entry point.

Serves:
  - GET  /health            backend + word-model availability (frontend banner)
  - GET  /docs              interactive API docs
  - WS   /ws/predict        real-time word prediction from landmark frames
"""

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.core.config import PROJECT_ROOT, settings

from app.api.ws import router as ws_router
from app.api.record import router as record_router
from app.core.config import settings
from app.services.recognizer import WordRecognizer

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO)
)
logger = logging.getLogger("isl-app")


@asynccontextmanager
async def lifespan(app: FastAPI):
    logger.info("Starting ISL-to-Speech backend (environment=%s)", settings.ENVIRONMENT)

    recognizer = WordRecognizer(
        model_path=settings.MODEL_PATH,
        confidence_threshold=settings.CONFIDENCE_THRESHOLD,
    )
    app.state.recognizer = recognizer

    if recognizer.available:
        try:
            recognizer.load()
            logger.info(
                "Word model loaded: %s (%d words, seq len %d)",
                settings.MODEL_PATH.name, len(recognizer.labels), recognizer.seq_len,
            )
        except Exception as exc:
            logger.warning("Model present but failed to load: %s", exc)
    else:
        logger.warning(
            "No trained word model at %s — run scripts/train_lstm.py first.",
            settings.MODEL_PATH,
        )

    yield
    logger.info("Backend shutting down.")


app = FastAPI(
    title="ISL-to-Speech Backend",
    description="Real-Time Indian Sign Language (ISL) to Speech Conversion — backend API.",
    version="0.3.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(ws_router)
app.include_router(record_router)


FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"


@app.get("/")
def root():
    if FRONTEND_DIST.is_dir() and (FRONTEND_DIST / "index.html").is_file():
        return FileResponse(FRONTEND_DIST / "index.html")
    return {
        "app": "ISL-to-Speech Backend",
        "status": "running",
        "docs": "/docs",
        "health": "/health",
        "predict": "ws://<host>:8000/ws/predict",
    }


if FRONTEND_DIST.is_dir() and (FRONTEND_DIST / "assets").is_dir():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")





@app.get("/health")
def health():
    recognizer = getattr(app.state, "recognizer", None)
    model_loaded = bool(recognizer and recognizer.available and recognizer.loaded)
    return {
        "status": "ok",
        "environment": settings.ENVIRONMENT,
        "model_loaded": model_loaded,
        "num_classes": len(recognizer.labels) if recognizer else 0,
        "seq_len": recognizer.seq_len if recognizer else 0,
        "model_path": str(settings.MODEL_PATH),
        "version": app.version,
    }


@app.get("/{full_path:path}")
def spa_fallback(full_path: str):
    if full_path.startswith(("api/", "ws/", "health", "docs", "openapi.json")):
        raise HTTPException(status_code=404, detail="Not found")
    if FRONTEND_DIST.is_dir():
        candidate = FRONTEND_DIST / full_path
        if candidate.is_file():
            return FileResponse(candidate)
        index = FRONTEND_DIST / "index.html"
        if index.is_file():
            return FileResponse(index)
    raise HTTPException(status_code=404, detail="Not found")



