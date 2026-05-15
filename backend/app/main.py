"""FastAPI application entry point."""
from __future__ import annotations

import asyncio
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles

from app import db
from app import state
from app.api import health, portfolio, watchlist, chat
from app.market import create_market_data_source, create_stream_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(name)s %(levelname)s %(message)s",
)
logger = logging.getLogger(__name__)


async def _snapshot_loop(interval: float = 30.0) -> None:
    """Background task: record portfolio value every 30 seconds."""
    while True:
        await asyncio.sleep(interval)
        try:
            data = await db.get_portfolio()
            pv = sum(
                pos["quantity"] * (state.price_cache.get_price(pos["ticker"]) or pos["avg_cost"])
                for pos in data["positions"]
            )
            await db.record_snapshot(data["cash"] + pv)
        except Exception:
            logger.exception("Snapshot loop error")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db_path = Path(os.environ.get("DB_PATH", "db/finally.db"))
    db.DB_PATH = db_path

    await db.init_db()
    logger.info("Database initialized at %s", db_path)

    tickers = await db.get_watchlist()
    state.market_source = create_market_data_source(state.price_cache)
    await state.market_source.start(tickers)
    logger.info("Market data started for %d tickers", len(tickers))

    snapshot_task = asyncio.create_task(_snapshot_loop())

    yield

    snapshot_task.cancel()
    try:
        await snapshot_task
    except asyncio.CancelledError:
        pass

    await state.market_source.stop()
    logger.info("Shutdown complete")


app = FastAPI(title="FinAlly API", version="0.1.0", lifespan=lifespan)

app.include_router(health.router)
app.include_router(portfolio.router)
app.include_router(watchlist.router)
app.include_router(chat.router)
app.include_router(create_stream_router(state.price_cache))

_static = Path("static")
if _static.exists():
    app.mount("/", StaticFiles(directory=str(_static), html=True), name="static")
