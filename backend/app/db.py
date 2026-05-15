"""SQLite database layer for FinAlly.

All public async functions wrap synchronous SQLite operations via asyncio.to_thread()
to avoid blocking the event loop. init_db_sync() is also exposed for test fixtures.
"""
from __future__ import annotations

import asyncio
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path

DB_PATH: Path = Path("db/finally.db")

_DEFAULT_USER = "default"
_DEFAULT_CASH = 10_000.0
_DEFAULT_TICKERS = ["AAPL", "GOOGL", "MSFT", "AMZN", "TSLA", "NVDA", "META", "JPM", "V", "NFLX"]

_SCHEMA = """
CREATE TABLE IF NOT EXISTS users_profile (
    id TEXT PRIMARY KEY,
    cash_balance REAL NOT NULL DEFAULT 10000.0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watchlist (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'default',
    ticker TEXT NOT NULL,
    added_at TEXT NOT NULL,
    UNIQUE(user_id, ticker)
);

CREATE TABLE IF NOT EXISTS positions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'default',
    ticker TEXT NOT NULL,
    quantity REAL NOT NULL,
    avg_cost REAL NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, ticker)
);

CREATE TABLE IF NOT EXISTS trades (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'default',
    ticker TEXT NOT NULL,
    side TEXT NOT NULL,
    quantity REAL NOT NULL,
    price REAL NOT NULL,
    executed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_snapshots (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'default',
    total_value REAL NOT NULL,
    recorded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'default',
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    actions TEXT,
    created_at TEXT NOT NULL
);
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _connect(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init_db_sync(db_path: Path | None = None) -> None:
    """Initialize schema and seed default data. Safe to call multiple times."""
    path = db_path or DB_PATH
    conn = _connect(path)
    try:
        with conn:
            conn.executescript(_SCHEMA)
            conn.execute(
                "INSERT OR IGNORE INTO users_profile (id, cash_balance, created_at) VALUES (?, ?, ?)",
                (_DEFAULT_USER, _DEFAULT_CASH, _now()),
            )
            count = conn.execute(
                "SELECT COUNT(*) FROM watchlist WHERE user_id = ?", (_DEFAULT_USER,)
            ).fetchone()[0]
            if count == 0:
                for ticker in _DEFAULT_TICKERS:
                    conn.execute(
                        "INSERT OR IGNORE INTO watchlist (id, user_id, ticker, added_at) VALUES (?, ?, ?, ?)",
                        (str(uuid.uuid4()), _DEFAULT_USER, ticker, _now()),
                    )
    finally:
        conn.close()


async def init_db() -> None:
    """Async: initialize the database using the current DB_PATH."""
    await asyncio.to_thread(init_db_sync)


# ─── Watchlist ─────────────────────────────────────────────────────────────────

def _get_watchlist_sync() -> list[str]:
    conn = _connect(DB_PATH)
    try:
        rows = conn.execute(
            "SELECT ticker FROM watchlist WHERE user_id = ? ORDER BY added_at",
            (_DEFAULT_USER,),
        ).fetchall()
        return [r["ticker"] for r in rows]
    finally:
        conn.close()


async def get_watchlist() -> list[str]:
    return await asyncio.to_thread(_get_watchlist_sync)


def _add_ticker_sync(ticker: str) -> bool:
    conn = _connect(DB_PATH)
    try:
        with conn:
            try:
                conn.execute(
                    "INSERT INTO watchlist (id, user_id, ticker, added_at) VALUES (?, ?, ?, ?)",
                    (str(uuid.uuid4()), _DEFAULT_USER, ticker, _now()),
                )
                return True
            except sqlite3.IntegrityError:
                return False
    finally:
        conn.close()


async def add_ticker(ticker: str) -> bool:
    return await asyncio.to_thread(_add_ticker_sync, ticker)


def _remove_ticker_sync(ticker: str) -> bool:
    conn = _connect(DB_PATH)
    try:
        with conn:
            cursor = conn.execute(
                "DELETE FROM watchlist WHERE user_id = ? AND ticker = ?",
                (_DEFAULT_USER, ticker),
            )
            return cursor.rowcount > 0
    finally:
        conn.close()


async def remove_ticker(ticker: str) -> bool:
    return await asyncio.to_thread(_remove_ticker_sync, ticker)


# ─── Portfolio ─────────────────────────────────────────────────────────────────

def _get_portfolio_sync() -> dict:
    conn = _connect(DB_PATH)
    try:
        cash_row = conn.execute(
            "SELECT cash_balance FROM users_profile WHERE id = ?", (_DEFAULT_USER,)
        ).fetchone()
        if cash_row is None:
            raise RuntimeError("Default user profile not found — database not initialized")
        positions = conn.execute(
            "SELECT ticker, quantity, avg_cost, updated_at FROM positions WHERE user_id = ?",
            (_DEFAULT_USER,),
        ).fetchall()
        return {"cash": cash_row["cash_balance"], "positions": [dict(r) for r in positions]}
    finally:
        conn.close()


async def get_portfolio() -> dict:
    return await asyncio.to_thread(_get_portfolio_sync)


def _execute_trade_sync(ticker: str, side: str, quantity: float, price: float) -> dict:
    conn = _connect(DB_PATH)
    try:
        with conn:
            cash = conn.execute(
                "SELECT cash_balance FROM users_profile WHERE id = ?", (_DEFAULT_USER,)
            ).fetchone()["cash_balance"]

            if side == "buy":
                cost = quantity * price
                if cost > cash:
                    return {"error": f"Insufficient cash: need ${cost:.2f}, have ${cash:.2f}"}

                conn.execute(
                    "UPDATE users_profile SET cash_balance = ? WHERE id = ?",
                    (cash - cost, _DEFAULT_USER),
                )

                existing = conn.execute(
                    "SELECT quantity, avg_cost FROM positions WHERE user_id = ? AND ticker = ?",
                    (_DEFAULT_USER, ticker),
                ).fetchone()

                if existing:
                    old_qty = existing["quantity"]
                    old_avg = existing["avg_cost"]
                    new_qty = old_qty + quantity
                    new_avg = (old_qty * old_avg + quantity * price) / new_qty
                    conn.execute(
                        "UPDATE positions SET quantity = ?, avg_cost = ?, updated_at = ? "
                        "WHERE user_id = ? AND ticker = ?",
                        (new_qty, new_avg, _now(), _DEFAULT_USER, ticker),
                    )
                else:
                    conn.execute(
                        "INSERT INTO positions (id, user_id, ticker, quantity, avg_cost, updated_at) "
                        "VALUES (?, ?, ?, ?, ?, ?)",
                        (str(uuid.uuid4()), _DEFAULT_USER, ticker, quantity, price, _now()),
                    )

            elif side == "sell":
                existing = conn.execute(
                    "SELECT quantity FROM positions WHERE user_id = ? AND ticker = ?",
                    (_DEFAULT_USER, ticker),
                ).fetchone()
                if not existing:
                    return {"error": f"No position in {ticker}"}
                held = existing["quantity"]
                if held < quantity:
                    return {"error": f"Insufficient shares: have {held:.4f}, selling {quantity:.4f}"}

                conn.execute(
                    "UPDATE users_profile SET cash_balance = ? WHERE id = ?",
                    (cash + quantity * price, _DEFAULT_USER),
                )
                new_qty = held - quantity
                if new_qty < 1e-9:
                    conn.execute(
                        "DELETE FROM positions WHERE user_id = ? AND ticker = ?",
                        (_DEFAULT_USER, ticker),
                    )
                else:
                    conn.execute(
                        "UPDATE positions SET quantity = ?, updated_at = ? "
                        "WHERE user_id = ? AND ticker = ?",
                        (new_qty, _now(), _DEFAULT_USER, ticker),
                    )

            else:
                return {"error": f"Invalid side: {side}"}

            trade_id = str(uuid.uuid4())
            executed_at = _now()
            conn.execute(
                "INSERT INTO trades (id, user_id, ticker, side, quantity, price, executed_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (trade_id, _DEFAULT_USER, ticker, side, quantity, price, executed_at),
            )
            return {
                "trade_id": trade_id,
                "ticker": ticker,
                "side": side,
                "quantity": quantity,
                "price": price,
                "executed_at": executed_at,
            }
    finally:
        conn.close()


async def execute_trade(ticker: str, side: str, quantity: float, price: float) -> dict:
    return await asyncio.to_thread(_execute_trade_sync, ticker, side, quantity, price)


def _record_snapshot_sync(total_value: float) -> None:
    conn = _connect(DB_PATH)
    try:
        with conn:
            conn.execute(
                "INSERT INTO portfolio_snapshots (id, user_id, total_value, recorded_at) "
                "VALUES (?, ?, ?, ?)",
                (str(uuid.uuid4()), _DEFAULT_USER, total_value, _now()),
            )
    finally:
        conn.close()


async def record_snapshot(total_value: float) -> None:
    await asyncio.to_thread(_record_snapshot_sync, total_value)


def _get_snapshots_sync(limit: int) -> list[dict]:
    conn = _connect(DB_PATH)
    try:
        rows = conn.execute(
            "SELECT total_value, recorded_at FROM portfolio_snapshots "
            "WHERE user_id = ? ORDER BY recorded_at DESC LIMIT ?",
            (_DEFAULT_USER, limit),
        ).fetchall()
        return [dict(r) for r in reversed(rows)]
    finally:
        conn.close()


async def get_snapshots(limit: int = 500) -> list[dict]:
    return await asyncio.to_thread(_get_snapshots_sync, limit)


# ─── Chat ──────────────────────────────────────────────────────────────────────

def _get_chat_history_sync(limit: int) -> list[dict]:
    conn = _connect(DB_PATH)
    try:
        rows = conn.execute(
            "SELECT role, content, actions, created_at FROM chat_messages "
            "WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
            (_DEFAULT_USER, limit),
        ).fetchall()
        return [dict(r) for r in reversed(rows)]
    finally:
        conn.close()


async def get_chat_history(limit: int = 20) -> list[dict]:
    return await asyncio.to_thread(_get_chat_history_sync, limit)


def _save_message_sync(role: str, content: str, actions: str | None) -> None:
    conn = _connect(DB_PATH)
    try:
        with conn:
            conn.execute(
                "INSERT INTO chat_messages (id, user_id, role, content, actions, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (str(uuid.uuid4()), _DEFAULT_USER, role, content, actions, _now()),
            )
    finally:
        conn.close()


async def save_message(role: str, content: str, actions: str | None = None) -> None:
    await asyncio.to_thread(_save_message_sync, role, content, actions)
