"""Watchlist REST API endpoints."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from app import db
from app import state

router = APIRouter(prefix="/api/watchlist", tags=["watchlist"])


class AddTickerRequest(BaseModel):
    ticker: str


@router.get("")
async def get_watchlist() -> dict:
    """Return all watchlist tickers with current prices."""
    tickers = await db.get_watchlist()
    result = []
    for ticker in tickers:
        update = state.price_cache.get(ticker)
        result.append(
            {
                "ticker": ticker,
                "price": update.price if update else None,
                "change": update.change if update else None,
                "change_percent": update.change_percent if update else None,
                "direction": update.direction if update else None,
            }
        )
    return {"tickers": result}


@router.post("", status_code=201)
async def add_ticker(req: AddTickerRequest) -> dict:
    """Add a ticker to the watchlist and start price tracking."""
    ticker = req.ticker.upper().strip()
    if not ticker.isalpha() or len(ticker) > 10:
        raise HTTPException(status_code=422, detail="Invalid ticker symbol")

    added = await db.add_ticker(ticker)
    if not added:
        raise HTTPException(status_code=409, detail=f"{ticker} already in watchlist")

    if state.market_source is not None:
        await state.market_source.add_ticker(ticker)

    return {"ticker": ticker, "added": True}


@router.delete("/{ticker}", status_code=200)
async def remove_ticker(ticker: str) -> dict:
    """Remove a ticker from the watchlist and stop price tracking."""
    ticker = ticker.upper().strip()
    removed = await db.remove_ticker(ticker)
    if not removed:
        raise HTTPException(status_code=404, detail=f"{ticker} not in watchlist")

    if state.market_source is not None:
        await state.market_source.remove_ticker(ticker)
    state.price_cache.remove(ticker)

    return {"ticker": ticker, "removed": True}
