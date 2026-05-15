"""Portfolio REST API endpoints."""
from __future__ import annotations

import logging
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from app import db
from app import state

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/portfolio", tags=["portfolio"])


class TradeRequest(BaseModel):
    ticker: str
    side: str
    quantity: float = Field(gt=0)


@router.get("")
async def get_portfolio() -> dict:
    """Return positions, cash, total value, and unrealized P&L."""
    data = await db.get_portfolio()
    cash: float = data["cash"]
    positions: list[dict] = data["positions"]

    enriched = []
    positions_value = 0.0
    for pos in positions:
        ticker = pos["ticker"]
        qty: float = pos["quantity"]
        avg_cost: float = pos["avg_cost"]
        current = state.price_cache.get_price(ticker)

        if current is not None:
            market_value = qty * current
            unrealized_pnl = (current - avg_cost) * qty
            pnl_percent = (current - avg_cost) / avg_cost * 100
        else:
            market_value = qty * avg_cost
            unrealized_pnl = 0.0
            pnl_percent = 0.0

        positions_value += market_value
        enriched.append(
            {
                "ticker": ticker,
                "quantity": round(qty, 4),
                "avg_cost": round(avg_cost, 4),
                "current_price": current,
                "market_value": round(market_value, 2),
                "unrealized_pnl": round(unrealized_pnl, 2),
                "pnl_percent": round(pnl_percent, 2),
                "updated_at": pos["updated_at"],
            }
        )

    total_value = cash + positions_value
    return {
        "cash": round(cash, 2),
        "positions": enriched,
        "positions_value": round(positions_value, 2),
        "total_value": round(total_value, 2),
    }


@router.post("/trade")
async def execute_trade(req: TradeRequest) -> dict:
    """Execute a market order at the current price."""
    ticker = req.ticker.upper().strip()
    side = req.side.lower()

    if side not in ("buy", "sell"):
        raise HTTPException(status_code=422, detail="side must be 'buy' or 'sell'")

    price = state.price_cache.get_price(ticker)
    if price is None:
        raise HTTPException(status_code=422, detail=f"No price available for {ticker}")

    result = await db.execute_trade(ticker, side, req.quantity, price)

    if "error" in result:
        raise HTTPException(status_code=422, detail=result["error"])

    # Record a portfolio snapshot immediately after the trade
    try:
        portfolio = await db.get_portfolio()
        pv = sum(
            pos["quantity"] * (state.price_cache.get_price(pos["ticker"]) or pos["avg_cost"])
            for pos in portfolio["positions"]
        )
        await db.record_snapshot(portfolio["cash"] + pv)
    except Exception:
        logger.exception("Failed to record snapshot after trade")

    return result


@router.get("/history")
async def get_history(
    limit: Annotated[int, Query(ge=1, le=5000)] = 500,
) -> dict:
    """Return portfolio value snapshots over time."""
    snapshots = await db.get_snapshots(limit)
    return {"snapshots": snapshots}
