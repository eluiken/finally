"""SQLite database layer for FinAlly.

All public async functions wrap synchronous SQLite operations via
``asyncio.to_thread()`` to avoid blocking the event loop. The sync
counterparts are also exposed (with the ``_sync`` suffix) for use by
test fixtures and other synchronous contexts.

The database file lives at ``db/finally.db`` (top-level, volume-mounted
in Docker). Schema and seed defaults are sourced from the ``backend/db``
package (``backend/db/schema.sql``).

Lazy initialization: ``init_db_sync()`` is idempotent — calling it on a
fresh DB creates tables and seeds defaults; calling it on an existing DB
is a no-op. The FastAPI lifespan startup invokes it before serving any
request.
"""
from __future__ import annotations

import asyncio
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Serializes read-modify-write trade execution against the shared cash
# balance and position rows. SQLite serializes individual statements but
# the trade flow does a read, validate, then write — concurrent trades
# without this lock can lose updates on the cash balance.
_TRADE_LOCK = threading.Lock()

# Runtime location of the SQLite file. May be overridden at startup
# (see ``app.main.lifespan``) or in tests via the ``tmp_db`` fixture.
DB_PATH: Path = Path("db/finally.db")

# Schema lives in ``backend/db/schema.sql`` per PLAN.md §4. Located by
# walking up from this module so dev and Docker layouts both work.
# If the schema file is missing (e.g. wheel-installed without data files),
# fall back to the inline ``_INLINE_SCHEMA_SQL`` below.
_BACKEND_ROOT = Path(__file__).resolve().parent.parent
SCHEMA_PATH: Path = _BACKEND_ROOT / "db" / "schema.sql"

_INLINE_SCHEMA_SQL = """\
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

CREATE INDEX IF NOT EXISTS idx_trades_user_executed
    ON trades(user_id, executed_at);

CREATE INDEX IF NOT EXISTS idx_snapshots_user_recorded
    ON portfolio_snapshots(user_id, recorded_at);

CREATE INDEX IF NOT EXISTS idx_chat_user_created
    ON chat_messages(user_id, created_at);
"""

SCHEMA_SQL: str = (
    SCHEMA_PATH.read_text() if SCHEMA_PATH.exists() else _INLINE_SCHEMA_SQL
)

# Default seed data (single-user MVP — PLAN.md §7).
DEFAULT_USER_ID = "default"
DEFAULT_CASH_BALANCE = 10_000.0
DEFAULT_WATCHLIST_TICKERS: tuple[str, ...] = (
    "AAPL", "GOOGL", "MSFT", "AMZN", "TSLA",
    "NVDA", "META", "JPM", "V", "NFLX",
)

# Legacy private aliases (kept so existing internal references stay valid).
_DEFAULT_USER = DEFAULT_USER_ID
_DEFAULT_CASH = DEFAULT_CASH_BALANCE
_DEFAULT_TICKERS = list(DEFAULT_WATCHLIST_TICKERS)


# ─── Internal helpers ──────────────────────────────────────────────────────────


def _now() -> str:
    """Return current UTC time as an ISO-8601 string."""
    return datetime.now(timezone.utc).isoformat()


def _connect(db_path: Path) -> sqlite3.Connection:
    """Open a SQLite connection with sensible defaults.

    Ensures the parent directory exists, enables WAL journaling so reads
    don't block writes (helpful when SSE streaming and snapshot loops
    run alongside trades), and turns on foreign key enforcement.
    """
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


# ─── Schema / seed ─────────────────────────────────────────────────────────────


def init_db_sync(db_path: Path | None = None) -> None:
    """Initialize schema and seed default data. Idempotent.

    On a fresh file (or one missing tables), creates all tables, the
    default user profile, and the default 10-ticker watchlist.

    On an already-initialized DB this is a no-op: ``CREATE TABLE IF NOT
    EXISTS`` and ``INSERT OR IGNORE`` ensure existing data is preserved.
    """
    path = db_path or DB_PATH
    conn = _connect(path)
    try:
        with conn:
            conn.executescript(SCHEMA_SQL)
            conn.execute(
                "INSERT OR IGNORE INTO users_profile (id, cash_balance, created_at) "
                "VALUES (?, ?, ?)",
                (_DEFAULT_USER, _DEFAULT_CASH, _now()),
            )
            count = conn.execute(
                "SELECT COUNT(*) FROM watchlist WHERE user_id = ?",
                (_DEFAULT_USER,),
            ).fetchone()[0]
            if count == 0:
                for ticker in _DEFAULT_TICKERS:
                    conn.execute(
                        "INSERT OR IGNORE INTO watchlist "
                        "(id, user_id, ticker, added_at) VALUES (?, ?, ?, ?)",
                        (str(uuid.uuid4()), _DEFAULT_USER, ticker, _now()),
                    )
    finally:
        conn.close()


async def init_db() -> None:
    """Async wrapper: initialize the database using the current ``DB_PATH``."""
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
    """Return all tickers on the default user's watchlist, in insertion order."""
    return await asyncio.to_thread(_get_watchlist_sync)


def _add_ticker_sync(ticker: str) -> bool:
    conn = _connect(DB_PATH)
    try:
        with conn:
            try:
                conn.execute(
                    "INSERT INTO watchlist (id, user_id, ticker, added_at) "
                    "VALUES (?, ?, ?, ?)",
                    (str(uuid.uuid4()), _DEFAULT_USER, ticker, _now()),
                )
                return True
            except sqlite3.IntegrityError:
                # UNIQUE(user_id, ticker) violation — ticker already present.
                return False
    finally:
        conn.close()


async def add_ticker(ticker: str) -> bool:
    """Add a ticker to the watchlist.

    Returns ``True`` if added, ``False`` if the ticker was already on the
    watchlist (UNIQUE constraint). Caller should normalize ticker case
    before invoking (the API layer uppercases).
    """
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
    """Remove a ticker from the watchlist.

    Returns ``True`` if a row was deleted, ``False`` if the ticker was
    not on the watchlist.
    """
    return await asyncio.to_thread(_remove_ticker_sync, ticker)


# ─── Portfolio ─────────────────────────────────────────────────────────────────


def _get_portfolio_sync() -> dict[str, Any]:
    conn = _connect(DB_PATH)
    try:
        cash_row = conn.execute(
            "SELECT cash_balance FROM users_profile WHERE id = ?",
            (_DEFAULT_USER,),
        ).fetchone()
        if cash_row is None:
            raise RuntimeError(
                "Default user profile not found — database not initialized"
            )
        positions = conn.execute(
            "SELECT ticker, quantity, avg_cost, updated_at FROM positions "
            "WHERE user_id = ? ORDER BY ticker",
            (_DEFAULT_USER,),
        ).fetchall()
        return {
            "cash": cash_row["cash_balance"],
            "positions": [dict(r) for r in positions],
        }
    finally:
        conn.close()


async def get_portfolio() -> dict[str, Any]:
    """Return the default user's cash balance and current positions.

    Returns a dict with shape::

        {
            "cash": float,
            "positions": [
                {"ticker": str, "quantity": float, "avg_cost": float,
                 "updated_at": str},
                ...
            ],
        }

    Positions are sorted alphabetically by ticker. The API layer
    enriches each position with current price and P&L.
    """
    return await asyncio.to_thread(_get_portfolio_sync)


def _execute_trade_sync(
    ticker: str, side: str, quantity: float, price: float
) -> dict[str, Any]:
    """Execute a market trade and persist the resulting state change.

    Validation:
    - ``side`` must be ``"buy"`` or ``"sell"`` (case-sensitive).
    - Buys require sufficient cash (``quantity * price <= cash_balance``).
    - Sells require sufficient shares of the ticker.

    On success returns a dict with trade details (``trade_id``, ``ticker``,
    ``side``, ``quantity``, ``price``, ``executed_at``).
    On validation failure returns ``{"error": <message>}`` and the
    transaction is rolled back implicitly (the row was never inserted).

    Position bookkeeping:
    - Buy adds shares and updates weighted-average cost.
    - Sell reduces shares; when remaining quantity is effectively zero
      (< 1e-9), the position row is DELETED (per PLAN.md §7).

    The trade row is always written when the operation succeeds, giving
    an immutable audit log.
    """
    with _TRADE_LOCK:
        return _execute_trade_locked(ticker, side, quantity, price)


def _execute_trade_locked(
    ticker: str, side: str, quantity: float, price: float
) -> dict[str, Any]:
    conn = _connect(DB_PATH)
    try:
        with conn:
            cash_row = conn.execute(
                "SELECT cash_balance FROM users_profile WHERE id = ?",
                (_DEFAULT_USER,),
            ).fetchone()
            if cash_row is None:
                return {"error": "User profile not initialized"}
            cash = cash_row["cash_balance"]

            if side == "buy":
                cost = quantity * price
                if cost > cash:
                    return {
                        "error": (
                            f"Insufficient cash: need ${cost:.2f}, have ${cash:.2f}"
                        )
                    }

                conn.execute(
                    "UPDATE users_profile SET cash_balance = ? WHERE id = ?",
                    (cash - cost, _DEFAULT_USER),
                )

                existing = conn.execute(
                    "SELECT quantity, avg_cost FROM positions "
                    "WHERE user_id = ? AND ticker = ?",
                    (_DEFAULT_USER, ticker),
                ).fetchone()

                if existing:
                    old_qty = existing["quantity"]
                    old_avg = existing["avg_cost"]
                    new_qty = old_qty + quantity
                    new_avg = (old_qty * old_avg + quantity * price) / new_qty
                    conn.execute(
                        "UPDATE positions SET quantity = ?, avg_cost = ?, "
                        "updated_at = ? WHERE user_id = ? AND ticker = ?",
                        (new_qty, new_avg, _now(), _DEFAULT_USER, ticker),
                    )
                else:
                    conn.execute(
                        "INSERT INTO positions "
                        "(id, user_id, ticker, quantity, avg_cost, updated_at) "
                        "VALUES (?, ?, ?, ?, ?, ?)",
                        (
                            str(uuid.uuid4()),
                            _DEFAULT_USER,
                            ticker,
                            quantity,
                            price,
                            _now(),
                        ),
                    )

            elif side == "sell":
                existing = conn.execute(
                    "SELECT quantity FROM positions "
                    "WHERE user_id = ? AND ticker = ?",
                    (_DEFAULT_USER, ticker),
                ).fetchone()
                if not existing:
                    return {"error": f"No position in {ticker}"}
                held = existing["quantity"]
                if held < quantity:
                    return {
                        "error": (
                            f"Insufficient shares: have {held:.4f}, "
                            f"selling {quantity:.4f}"
                        )
                    }

                conn.execute(
                    "UPDATE users_profile SET cash_balance = ? WHERE id = ?",
                    (cash + quantity * price, _DEFAULT_USER),
                )
                new_qty = held - quantity
                if new_qty < 1e-9:
                    conn.execute(
                        "DELETE FROM positions "
                        "WHERE user_id = ? AND ticker = ?",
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
                "INSERT INTO trades "
                "(id, user_id, ticker, side, quantity, price, executed_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?)",
                (
                    trade_id,
                    _DEFAULT_USER,
                    ticker,
                    side,
                    quantity,
                    price,
                    executed_at,
                ),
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


async def execute_trade(
    ticker: str, side: str, quantity: float, price: float
) -> dict[str, Any]:
    """Execute a market trade. See ``_execute_trade_sync`` for semantics."""
    return await asyncio.to_thread(
        _execute_trade_sync, ticker, side, quantity, price
    )


def _get_trades_sync(limit: int) -> list[dict[str, Any]]:
    conn = _connect(DB_PATH)
    try:
        rows = conn.execute(
            "SELECT id, ticker, side, quantity, price, executed_at FROM trades "
            "WHERE user_id = ? ORDER BY executed_at DESC LIMIT ?",
            (_DEFAULT_USER, limit),
        ).fetchall()
        return [dict(r) for r in rows]
    finally:
        conn.close()


async def get_trades(limit: int = 100) -> list[dict[str, Any]]:
    """Return the most recent trades, newest first.

    Useful for trade-history views and for the LLM to reason about
    recent activity.
    """
    return await asyncio.to_thread(_get_trades_sync, limit)


def _record_snapshot_sync(total_value: float) -> None:
    conn = _connect(DB_PATH)
    try:
        with conn:
            conn.execute(
                "INSERT INTO portfolio_snapshots "
                "(id, user_id, total_value, recorded_at) VALUES (?, ?, ?, ?)",
                (str(uuid.uuid4()), _DEFAULT_USER, total_value, _now()),
            )
    finally:
        conn.close()


async def record_snapshot(total_value: float) -> None:
    """Persist a single point on the portfolio-value time series."""
    await asyncio.to_thread(_record_snapshot_sync, total_value)


def _get_snapshots_sync(limit: int) -> list[dict[str, Any]]:
    conn = _connect(DB_PATH)
    try:
        rows = conn.execute(
            "SELECT total_value, recorded_at FROM portfolio_snapshots "
            "WHERE user_id = ? ORDER BY recorded_at DESC LIMIT ?",
            (_DEFAULT_USER, limit),
        ).fetchall()
        # Return chronological (oldest first) for direct charting.
        return [dict(r) for r in reversed(rows)]
    finally:
        conn.close()


async def get_snapshots(limit: int = 500) -> list[dict[str, Any]]:
    """Return up to ``limit`` portfolio-value snapshots, oldest first."""
    return await asyncio.to_thread(_get_snapshots_sync, limit)


# ─── Chat ──────────────────────────────────────────────────────────────────────


def _get_chat_history_sync(limit: int) -> list[dict[str, Any]]:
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


async def get_chat_history(limit: int = 20) -> list[dict[str, Any]]:
    """Return the most recent ``limit`` chat messages, oldest first.

    The default of 20 matches PLAN.md §9: 10 user/assistant exchanges of
    context provided to the LLM on each turn.
    """
    return await asyncio.to_thread(_get_chat_history_sync, limit)


def _save_message_sync(role: str, content: str, actions: str | None) -> None:
    conn = _connect(DB_PATH)
    try:
        with conn:
            conn.execute(
                "INSERT INTO chat_messages "
                "(id, user_id, role, content, actions, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (str(uuid.uuid4()), _DEFAULT_USER, role, content, actions, _now()),
            )
    finally:
        conn.close()


async def save_message(
    role: str, content: str, actions: str | None = None
) -> None:
    """Persist a chat message.

    ``role`` should be ``"user"`` or ``"assistant"``. ``actions`` is an
    opaque JSON string capturing trades/watchlist changes the assistant
    executed on this turn (null for user messages and for assistant
    messages that took no action).
    """
    await asyncio.to_thread(_save_message_sync, role, content, actions)
