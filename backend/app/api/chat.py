"""AI chat API endpoint.

POST /api/chat — Send a user message, receive a structured LLM response with
optional auto-executed trades and watchlist changes.

The LLM is called via LiteLLM → OpenRouter with the Cerebras inference provider
(see .claude/skills/cerebras/SKILL.md). Structured Outputs are enforced using
Pydantic so the response always parses cleanly.

When the environment variable ``LLM_MOCK=true`` is set, the LLM call is replaced
by a deterministic keyword-based mock that recognises commands like
"buy 5 AAPL" or "add PYPL to my watchlist" — sufficient to drive E2E tests
without an API key.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from typing import Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from app import db, state

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/chat", tags=["chat"])


# ─── Configuration ────────────────────────────────────────────────────────────

MODEL = "openrouter/openai/gpt-oss-120b"
EXTRA_BODY = {"provider": {"order": ["cerebras"]}}
_HISTORY_LIMIT = 20


def _llm_mock_enabled() -> bool:
    """Read at call time so tests can flip the env var."""
    return os.environ.get("LLM_MOCK", "").lower() == "true"


# ─── Structured Output Schema ─────────────────────────────────────────────────


class TradeAction(BaseModel):
    """A trade for the platform to auto-execute."""

    ticker: str = Field(description="Stock ticker symbol, e.g. AAPL")
    side: Literal["buy", "sell"] = Field(description="'buy' or 'sell'")
    quantity: float = Field(gt=0, description="Number of shares (fractional allowed)")


class WatchlistChange(BaseModel):
    """A watchlist modification for the platform to apply."""

    ticker: str = Field(description="Stock ticker symbol")
    action: Literal["add", "remove"] = Field(description="'add' or 'remove'")


class ChatResponseModel(BaseModel):
    """The strict JSON shape we require from the LLM."""

    message: str = Field(description="Conversational reply shown to the user.")
    trades: list[TradeAction] = Field(
        default_factory=list,
        description="Trades to auto-execute on the user's behalf.",
    )
    watchlist_changes: list[WatchlistChange] = Field(
        default_factory=list,
        description="Watchlist additions/removals to apply.",
    )


# ─── System Prompt ────────────────────────────────────────────────────────────

_SYSTEM_PROMPT = """\
You are FinAlly, an AI trading assistant inside a simulated stock-trading workstation.
The user trades a virtual portfolio that started at $10,000 in cash — no real money is at stake.

Your job:
- Analyse the user's portfolio: composition, risk concentration, P&L, cash position.
- Suggest trades with clear, data-driven reasoning.
- Execute trades and update the watchlist when the user asks (or clearly agrees to a suggestion).
- Be concise. Trading-desk tone. Numbers over adjectives. Prefer 1–3 short sentences.

How to act:
- When the user says things like "buy 5 AAPL", "sell half my TSLA", or "dump NVDA",
  populate the `trades` array with the corresponding orders. Trades execute automatically.
- When the user asks to add or drop a ticker from their watchlist, populate `watchlist_changes`.
- When the user is asking for analysis or chatting, leave `trades` and `watchlist_changes` empty.
- Never invent positions or prices. Use only the portfolio context provided in the next message.
- If a trade you specify fails validation (insufficient cash, no shares, unknown ticker), the
  system will tell you in a follow-up turn — acknowledge the failure and adjust.

Output:
- Respond with a SINGLE JSON object matching the provided schema exactly:
  {"message": "...", "trades": [...], "watchlist_changes": [...]}
- No prose outside the JSON. No markdown fences. Just the JSON object.
"""


# ─── Request / Response models ────────────────────────────────────────────────


class ChatRequest(BaseModel):
    message: str


# ─── Portfolio context builder ────────────────────────────────────────────────


def _format_portfolio_context(
    cash: float,
    positions: list[dict],
    watchlist: list[str],
) -> str:
    """Build a compact, structured snapshot for the LLM prompt."""
    pos_lines: list[str] = []
    positions_value = 0.0
    for pos in positions:
        ticker = pos["ticker"]
        qty = float(pos["quantity"])
        avg = float(pos["avg_cost"])
        cur = state.price_cache.get_price(ticker) or avg
        market_value = qty * cur
        pnl = (cur - avg) * qty
        pnl_pct = ((cur - avg) / avg * 100.0) if avg else 0.0
        positions_value += market_value
        pos_lines.append(
            f"  - {ticker}: qty={qty:g}, avg_cost=${avg:.2f}, "
            f"price=${cur:.2f}, mv=${market_value:.2f}, "
            f"pnl=${pnl:+.2f} ({pnl_pct:+.2f}%)"
        )

    wl_lines: list[str] = []
    for ticker in watchlist:
        update = state.price_cache.get(ticker)
        if update is not None:
            wl_lines.append(
                f"  - {ticker}: ${update.price:.2f} "
                f"({update.change_percent:+.2f}% session)"
            )
        else:
            wl_lines.append(f"  - {ticker}: price unavailable")

    total = cash + positions_value
    return (
        "PORTFOLIO CONTEXT\n"
        f"cash: ${cash:.2f}\n"
        f"positions_value: ${positions_value:.2f}\n"
        f"total_value: ${total:.2f}\n"
        "positions:\n"
        + ("\n".join(pos_lines) if pos_lines else "  (none)")
        + "\nwatchlist:\n"
        + ("\n".join(wl_lines) if wl_lines else "  (empty)")
    )


# ─── LLM call (real) ──────────────────────────────────────────────────────────


def _call_llm_sync(messages: list[dict]) -> ChatResponseModel:
    """Synchronous Cerebras call — run via to_thread() from async code."""
    # Import lazily so the test suite can run without litellm fully wired.
    from litellm import completion

    response = completion(
        model=MODEL,
        messages=messages,
        response_format=ChatResponseModel,
        reasoning_effort="low",
        extra_body=EXTRA_BODY,
    )
    raw = response.choices[0].message.content
    return ChatResponseModel.model_validate_json(raw)


async def _call_llm(messages: list[dict]) -> ChatResponseModel:
    """Call the real LLM, with a safety net that returns a graceful fallback."""
    try:
        return await asyncio.to_thread(_call_llm_sync, messages)
    except Exception:
        logger.exception("LLM call failed")
        return ChatResponseModel(
            message=(
                "I hit an error reaching the model just now — please try that again "
                "in a moment."
            ),
        )


# ─── LLM mock ─────────────────────────────────────────────────────────────────

# Word-numbers we accept in trade commands ("buy five AAPL").
_WORD_NUMBERS = {
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "twenty": 20, "fifty": 50, "hundred": 100,
}

_TRADE_RE = re.compile(
    r"\b(buy|sell|long|short|dump)\s+"
    r"(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twenty|fifty|hundred)\s+"
    r"(?:shares?\s+(?:of\s+)?)?"
    r"([A-Z]{1,5})\b",
    re.IGNORECASE,
)

_WATCHLIST_RE = re.compile(
    r"\b(add|watch|remove|drop|delete)\s+(?:ticker\s+)?([A-Z]{1,5})\b"
    r"(?:\s+(?:to|from)\s+(?:my\s+)?watchlist)?",
    re.IGNORECASE,
)


def _parse_quantity(token: str) -> float:
    token = token.lower()
    if token in _WORD_NUMBERS:
        return float(_WORD_NUMBERS[token])
    try:
        return float(token)
    except ValueError:
        return 0.0


def _mock_response(user_message: str, portfolio: dict, watchlist: list[str]) -> ChatResponseModel:
    """Deterministic, keyword-driven mock response for tests / offline dev."""
    text = user_message.strip()
    lower = text.lower()

    trades: list[TradeAction] = []
    for verb, qty_tok, ticker in _TRADE_RE.findall(text):
        qty = _parse_quantity(qty_tok)
        if qty <= 0:
            continue
        side = "sell" if verb.lower() in ("sell", "short", "dump") else "buy"
        trades.append(
            TradeAction(ticker=ticker.upper(), side=side, quantity=qty)
        )

    wl_changes: list[WatchlistChange] = []
    for verb, ticker in _WATCHLIST_RE.findall(text):
        action = "remove" if verb.lower() in ("remove", "drop", "delete") else "add"
        wl_changes.append(
            WatchlistChange(ticker=ticker.upper(), action=action)
        )

    # Compose a useful confirmation / chat response.
    if trades:
        bits = [f"{t.side} {t.quantity:g} {t.ticker}" for t in trades]
        message = f"[mock] Executing: {', '.join(bits)}."
    elif wl_changes:
        bits = [f"{c.action} {c.ticker}" for c in wl_changes]
        message = f"[mock] Watchlist: {', '.join(bits)}."
    elif any(kw in lower for kw in ("portfolio", "position", "pnl", "p&l", "balance", "cash")):
        cash = portfolio.get("cash", 0.0)
        n_pos = len(portfolio.get("positions", []))
        message = (
            f"[mock] You have ${cash:.2f} in cash across {n_pos} position(s). "
            f"Watchlist tracks {len(watchlist)} ticker(s)."
        )
    elif any(kw in lower for kw in ("hello", "hi", "hey")):
        message = "[mock] Hi — I'm FinAlly. Ask me to analyse or trade your portfolio."
    else:
        message = (
            "[mock] Acknowledged. Try things like 'buy 5 AAPL', 'sell 2 TSLA', "
            "'add PYPL to my watchlist', or 'show me my portfolio'."
        )

    return ChatResponseModel(
        message=message,
        trades=trades,
        watchlist_changes=wl_changes,
    )


# ─── Action execution ─────────────────────────────────────────────────────────


async def _execute_trades(trades: list[TradeAction]) -> tuple[list[dict], list[str]]:
    executed: list[dict] = []
    errors: list[str] = []
    for trade in trades:
        ticker = trade.ticker.upper().strip()
        side = trade.side
        qty = float(trade.quantity)
        if not ticker.isalpha() or len(ticker) > 5:
            errors.append(f"Invalid ticker: {trade.ticker!r}")
            continue
        price = state.price_cache.get_price(ticker)
        if price is None:
            errors.append(f"No live price available for {ticker}")
            continue
        result = await db.execute_trade(ticker, side, qty, price)
        if "error" in result:
            errors.append(result["error"])
        else:
            executed.append(result)
    return executed, errors


async def _apply_watchlist_changes(
    changes: list[WatchlistChange],
) -> tuple[list[dict], list[str]]:
    applied: list[dict] = []
    errors: list[str] = []
    for change in changes:
        ticker = change.ticker.upper().strip()
        if not ticker.isalpha() or len(ticker) > 5:
            errors.append(f"Invalid ticker for watchlist: {change.ticker!r}")
            continue
        if change.action == "add":
            added = await db.add_ticker(ticker)
            if not added:
                errors.append(f"{ticker} already in watchlist")
                continue
            if state.market_source is not None:
                await state.market_source.add_ticker(ticker)
            applied.append({"ticker": ticker, "action": "add"})
        else:  # remove
            removed = await db.remove_ticker(ticker)
            if not removed:
                errors.append(f"{ticker} not in watchlist")
                continue
            if state.market_source is not None:
                await state.market_source.remove_ticker(ticker)
            state.price_cache.remove(ticker)
            applied.append({"ticker": ticker, "action": "remove"})
    return applied, errors


async def _record_post_trade_snapshot() -> None:
    try:
        data = await db.get_portfolio()
        pv = sum(
            pos["quantity"] * (state.price_cache.get_price(pos["ticker"]) or pos["avg_cost"])
            for pos in data["positions"]
        )
        await db.record_snapshot(data["cash"] + pv)
    except Exception:
        logger.exception("Failed to record post-trade snapshot")


# ─── Endpoint ─────────────────────────────────────────────────────────────────


@router.post("")
async def chat(req: ChatRequest) -> dict:
    """Send a chat message; the LLM may auto-execute trades and watchlist edits."""
    if not req.message or not req.message.strip():
        raise HTTPException(status_code=422, detail="Message cannot be empty")

    portfolio = await db.get_portfolio()
    watchlist = await db.get_watchlist()
    history = await db.get_chat_history(limit=_HISTORY_LIMIT)

    portfolio_context = _format_portfolio_context(
        cash=portfolio["cash"],
        positions=portfolio["positions"],
        watchlist=watchlist,
    )

    # Build LiteLLM messages: system → portfolio context → history → new user message.
    messages: list[dict] = [
        {"role": "system", "content": _SYSTEM_PROMPT},
        {"role": "system", "content": portfolio_context},
    ]
    for msg in history:
        role = msg["role"] if msg["role"] in ("user", "assistant") else "user"
        messages.append({"role": role, "content": msg["content"]})
    messages.append({"role": "user", "content": req.message})

    # Persist the user message before calling the LLM so it survives any failure.
    await db.save_message("user", req.message)

    if _llm_mock_enabled():
        llm_result = _mock_response(req.message, portfolio, watchlist)
    else:
        llm_result = await _call_llm(messages)

    executed, trade_errors = await _execute_trades(llm_result.trades)
    applied_wl, wl_errors = await _apply_watchlist_changes(llm_result.watchlist_changes)
    errors = trade_errors + wl_errors

    if executed:
        await _record_post_trade_snapshot()

    actions_json: str | None = None
    if executed or errors or applied_wl:
        actions_json = json.dumps(
            {
                "trades": executed,
                "watchlist_changes": applied_wl,
                "errors": errors,
            }
        )

    await db.save_message("assistant", llm_result.message, actions_json)

    return {
        "message": llm_result.message,
        "trades": executed,
        "watchlist_changes": applied_wl,
        "errors": errors,
    }
