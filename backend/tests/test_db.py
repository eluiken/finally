"""Unit tests for the ``app.db`` database layer.

These tests exercise the SQLite DAO directly (sync and async paths)
without going through the FastAPI app. They cover:

- Schema creation
- Seed data and idempotency
- Watchlist CRUD
- Portfolio reads
- Trade execution (buys, sells, edge cases, invalid input)
- Snapshot recording and retrieval ordering
- Chat history persistence and ordering
- Concurrent access via the async wrappers
"""
from __future__ import annotations

import asyncio
import json
import sqlite3
from pathlib import Path

import pytest

import app.db as db


# ─── Fixtures ──────────────────────────────────────────────────────────────────


@pytest.fixture
def fresh_db(tmp_path: Path):
    """Provide a freshly initialized SQLite DB scoped to one test.

    The module-level ``DB_PATH`` is monkey-patched to the temp file and
    restored on teardown so tests don't leak state.
    """
    db_file = tmp_path / "test.db"
    original = db.DB_PATH
    db.DB_PATH = db_file
    db.init_db_sync(db_file)
    yield db_file
    db.DB_PATH = original


# ─── Schema + seed ────────────────────────────────────────────────────────────


class TestSchemaAndSeed:
    def test_init_creates_all_tables(self, fresh_db: Path) -> None:
        conn = sqlite3.connect(str(fresh_db))
        try:
            rows = conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
            ).fetchall()
        finally:
            conn.close()
        names = {r[0] for r in rows}
        assert {
            "users_profile",
            "watchlist",
            "positions",
            "trades",
            "portfolio_snapshots",
            "chat_messages",
        }.issubset(names)

    def test_default_user_is_seeded(self, fresh_db: Path) -> None:
        conn = sqlite3.connect(str(fresh_db))
        try:
            row = conn.execute(
                "SELECT id, cash_balance FROM users_profile"
            ).fetchone()
        finally:
            conn.close()
        assert row == ("default", 10_000.0)

    def test_default_watchlist_seeded(self, fresh_db: Path) -> None:
        conn = sqlite3.connect(str(fresh_db))
        try:
            rows = conn.execute(
                "SELECT ticker FROM watchlist WHERE user_id = 'default'"
            ).fetchall()
        finally:
            conn.close()
        tickers = {r[0] for r in rows}
        assert tickers == set(db.DEFAULT_WATCHLIST_TICKERS)
        assert len(rows) == 10

    def test_init_is_idempotent(self, fresh_db: Path) -> None:
        # Calling init again must not duplicate seed data or error out.
        db.init_db_sync(fresh_db)
        db.init_db_sync(fresh_db)
        conn = sqlite3.connect(str(fresh_db))
        try:
            user_count = conn.execute(
                "SELECT COUNT(*) FROM users_profile"
            ).fetchone()[0]
            watch_count = conn.execute(
                "SELECT COUNT(*) FROM watchlist"
            ).fetchone()[0]
        finally:
            conn.close()
        assert user_count == 1
        assert watch_count == 10

    def test_init_creates_parent_directory(self, tmp_path: Path) -> None:
        nested = tmp_path / "nested" / "deeper" / "test.db"
        assert not nested.parent.exists()
        db.init_db_sync(nested)
        assert nested.exists()

    def test_init_preserves_user_balance_changes(self, fresh_db: Path) -> None:
        # Mutate cash, then re-init; balance must persist (INSERT OR IGNORE).
        conn = sqlite3.connect(str(fresh_db))
        try:
            with conn:
                conn.execute(
                    "UPDATE users_profile SET cash_balance = 1234.5 WHERE id = 'default'"
                )
        finally:
            conn.close()
        db.init_db_sync(fresh_db)
        conn = sqlite3.connect(str(fresh_db))
        try:
            balance = conn.execute(
                "SELECT cash_balance FROM users_profile WHERE id = 'default'"
            ).fetchone()[0]
        finally:
            conn.close()
        assert balance == 1234.5

    def test_init_preserves_watchlist_customizations(self, fresh_db: Path) -> None:
        # User removes AAPL; re-init must NOT add it back.
        conn = sqlite3.connect(str(fresh_db))
        try:
            with conn:
                conn.execute(
                    "DELETE FROM watchlist WHERE user_id='default' AND ticker='AAPL'"
                )
        finally:
            conn.close()
        db.init_db_sync(fresh_db)
        conn = sqlite3.connect(str(fresh_db))
        try:
            rows = conn.execute(
                "SELECT ticker FROM watchlist WHERE user_id='default'"
            ).fetchall()
        finally:
            conn.close()
        tickers = {r[0] for r in rows}
        assert "AAPL" not in tickers
        assert len(tickers) == 9


# ─── Watchlist CRUD ───────────────────────────────────────────────────────────


class TestWatchlist:
    @pytest.mark.asyncio
    async def test_get_watchlist_returns_default_tickers(
        self, fresh_db: Path
    ) -> None:
        tickers = await db.get_watchlist()
        assert set(tickers) == set(db.DEFAULT_WATCHLIST_TICKERS)

    @pytest.mark.asyncio
    async def test_get_watchlist_preserves_insertion_order(
        self, fresh_db: Path
    ) -> None:
        await db.add_ticker("HOOD")
        await db.add_ticker("PYPL")
        tickers = await db.get_watchlist()
        # Defaults come first (in their seed order), then HOOD, then PYPL.
        assert tickers[-2:] == ["HOOD", "PYPL"]

    @pytest.mark.asyncio
    async def test_add_new_ticker_returns_true(self, fresh_db: Path) -> None:
        assert await db.add_ticker("HOOD") is True
        tickers = await db.get_watchlist()
        assert "HOOD" in tickers

    @pytest.mark.asyncio
    async def test_add_duplicate_returns_false(self, fresh_db: Path) -> None:
        # AAPL is already in the default watchlist.
        assert await db.add_ticker("AAPL") is False
        # Idempotent — second attempt also returns False.
        assert await db.add_ticker("AAPL") is False

    @pytest.mark.asyncio
    async def test_remove_existing_ticker_returns_true(
        self, fresh_db: Path
    ) -> None:
        assert await db.remove_ticker("AAPL") is True
        tickers = await db.get_watchlist()
        assert "AAPL" not in tickers

    @pytest.mark.asyncio
    async def test_remove_nonexistent_returns_false(self, fresh_db: Path) -> None:
        assert await db.remove_ticker("ZZZZ") is False

    @pytest.mark.asyncio
    async def test_remove_then_readd_works(self, fresh_db: Path) -> None:
        await db.remove_ticker("AAPL")
        assert await db.add_ticker("AAPL") is True


# ─── Portfolio reads ──────────────────────────────────────────────────────────


class TestPortfolio:
    @pytest.mark.asyncio
    async def test_initial_portfolio_has_default_cash_and_no_positions(
        self, fresh_db: Path
    ) -> None:
        data = await db.get_portfolio()
        assert data["cash"] == 10_000.0
        assert data["positions"] == []

    @pytest.mark.asyncio
    async def test_get_portfolio_raises_if_uninitialized(
        self, tmp_path: Path
    ) -> None:
        # Build a DB with the schema but no seeded user.
        db_file = tmp_path / "raw.db"
        conn = sqlite3.connect(str(db_file))
        with conn:
            conn.executescript(db.SCHEMA_SQL)
        conn.close()

        original = db.DB_PATH
        db.DB_PATH = db_file
        try:
            with pytest.raises(RuntimeError):
                await db.get_portfolio()
        finally:
            db.DB_PATH = original

    @pytest.mark.asyncio
    async def test_positions_sorted_by_ticker(self, fresh_db: Path) -> None:
        await db.execute_trade("TSLA", "buy", 1, 100.0)
        await db.execute_trade("AAPL", "buy", 1, 100.0)
        await db.execute_trade("MSFT", "buy", 1, 100.0)
        data = await db.get_portfolio()
        order = [p["ticker"] for p in data["positions"]]
        assert order == sorted(order)


# ─── Trade execution ──────────────────────────────────────────────────────────


class TestExecuteTrade:
    @pytest.mark.asyncio
    async def test_buy_creates_position_and_debits_cash(
        self, fresh_db: Path
    ) -> None:
        result = await db.execute_trade("AAPL", "buy", 10, 150.0)
        assert "error" not in result
        assert result["ticker"] == "AAPL"
        assert result["side"] == "buy"
        assert result["quantity"] == 10
        assert result["price"] == 150.0
        assert "trade_id" in result
        assert "executed_at" in result

        data = await db.get_portfolio()
        assert data["cash"] == pytest.approx(10_000.0 - 1500.0)
        assert len(data["positions"]) == 1
        pos = data["positions"][0]
        assert pos["ticker"] == "AAPL"
        assert pos["quantity"] == 10
        assert pos["avg_cost"] == 150.0

    @pytest.mark.asyncio
    async def test_buy_with_fractional_shares(self, fresh_db: Path) -> None:
        result = await db.execute_trade("AAPL", "buy", 0.5, 200.0)
        assert "error" not in result
        data = await db.get_portfolio()
        assert data["positions"][0]["quantity"] == 0.5
        assert data["cash"] == pytest.approx(10_000.0 - 100.0)

    @pytest.mark.asyncio
    async def test_buy_insufficient_cash_returns_error(
        self, fresh_db: Path
    ) -> None:
        result = await db.execute_trade("AAPL", "buy", 1000, 150.0)
        assert "error" in result
        assert "Insufficient cash" in result["error"]
        # No state change.
        data = await db.get_portfolio()
        assert data["cash"] == 10_000.0
        assert data["positions"] == []
        # And no trade row.
        trades = await db.get_trades()
        assert trades == []

    @pytest.mark.asyncio
    async def test_buy_then_buy_updates_avg_cost_weighted(
        self, fresh_db: Path
    ) -> None:
        await db.execute_trade("AAPL", "buy", 10, 100.0)
        await db.execute_trade("AAPL", "buy", 10, 200.0)
        data = await db.get_portfolio()
        pos = data["positions"][0]
        assert pos["quantity"] == 20
        # (10*100 + 10*200) / 20 = 150
        assert pos["avg_cost"] == pytest.approx(150.0)

    @pytest.mark.asyncio
    async def test_sell_without_position_returns_error(
        self, fresh_db: Path
    ) -> None:
        result = await db.execute_trade("AAPL", "sell", 1, 150.0)
        assert "error" in result
        assert "No position" in result["error"]

    @pytest.mark.asyncio
    async def test_sell_more_than_held_returns_error(self, fresh_db: Path) -> None:
        await db.execute_trade("AAPL", "buy", 5, 100.0)
        result = await db.execute_trade("AAPL", "sell", 10, 100.0)
        assert "error" in result
        assert "Insufficient shares" in result["error"]
        data = await db.get_portfolio()
        # Position unchanged.
        assert data["positions"][0]["quantity"] == 5

    @pytest.mark.asyncio
    async def test_partial_sell_reduces_quantity(self, fresh_db: Path) -> None:
        await db.execute_trade("AAPL", "buy", 10, 100.0)
        result = await db.execute_trade("AAPL", "sell", 4, 120.0)
        assert "error" not in result
        data = await db.get_portfolio()
        pos = data["positions"][0]
        assert pos["quantity"] == 6
        # avg_cost unchanged on a sell
        assert pos["avg_cost"] == 100.0
        # cash: 10_000 - 10*100 + 4*120 = 9_480
        assert data["cash"] == pytest.approx(9_480.0)

    @pytest.mark.asyncio
    async def test_full_sell_deletes_position(self, fresh_db: Path) -> None:
        await db.execute_trade("AAPL", "buy", 10, 100.0)
        await db.execute_trade("AAPL", "sell", 10, 110.0)
        data = await db.get_portfolio()
        assert data["positions"] == []
        # cash: 10_000 - 1000 + 1100 = 10_100
        assert data["cash"] == pytest.approx(10_100.0)

    @pytest.mark.asyncio
    async def test_invalid_side_returns_error(self, fresh_db: Path) -> None:
        result = await db.execute_trade("AAPL", "hold", 1, 100.0)
        assert "error" in result
        assert "Invalid side" in result["error"]

    @pytest.mark.asyncio
    async def test_buy_exactly_all_cash_succeeds(self, fresh_db: Path) -> None:
        # 100 shares @ $100 == $10,000 exact match.
        result = await db.execute_trade("AAPL", "buy", 100, 100.0)
        assert "error" not in result
        data = await db.get_portfolio()
        assert data["cash"] == pytest.approx(0.0)

    @pytest.mark.asyncio
    async def test_trade_row_is_recorded(self, fresh_db: Path) -> None:
        await db.execute_trade("AAPL", "buy", 5, 200.0)
        trades = await db.get_trades()
        assert len(trades) == 1
        t = trades[0]
        assert t["ticker"] == "AAPL"
        assert t["side"] == "buy"
        assert t["quantity"] == 5
        assert t["price"] == 200.0
        assert "id" in t
        assert "executed_at" in t

    @pytest.mark.asyncio
    async def test_failed_trade_writes_no_row(self, fresh_db: Path) -> None:
        # Sell without position should not write to trades.
        await db.execute_trade("AAPL", "sell", 1, 100.0)
        trades = await db.get_trades()
        assert trades == []

    @pytest.mark.asyncio
    async def test_get_trades_orders_newest_first(self, fresh_db: Path) -> None:
        await db.execute_trade("AAPL", "buy", 1, 100.0)
        await db.execute_trade("MSFT", "buy", 1, 100.0)
        await db.execute_trade("GOOGL", "buy", 1, 100.0)
        trades = await db.get_trades(limit=10)
        assert [t["ticker"] for t in trades] == ["GOOGL", "MSFT", "AAPL"]

    @pytest.mark.asyncio
    async def test_get_trades_respects_limit(self, fresh_db: Path) -> None:
        for _ in range(5):
            await db.execute_trade("AAPL", "buy", 1, 100.0)
        trades = await db.get_trades(limit=3)
        assert len(trades) == 3


# ─── Snapshots ────────────────────────────────────────────────────────────────


class TestSnapshots:
    @pytest.mark.asyncio
    async def test_empty_snapshots_initially(self, fresh_db: Path) -> None:
        assert await db.get_snapshots() == []

    @pytest.mark.asyncio
    async def test_record_and_retrieve_snapshot(self, fresh_db: Path) -> None:
        await db.record_snapshot(10_500.0)
        snaps = await db.get_snapshots()
        assert len(snaps) == 1
        assert snaps[0]["total_value"] == 10_500.0
        assert "recorded_at" in snaps[0]

    @pytest.mark.asyncio
    async def test_snapshots_returned_chronologically(
        self, fresh_db: Path
    ) -> None:
        # _now() has microsecond resolution, so sequential calls produce
        # distinct timestamps.
        await db.record_snapshot(100.0)
        await db.record_snapshot(200.0)
        await db.record_snapshot(300.0)
        snaps = await db.get_snapshots()
        values = [s["total_value"] for s in snaps]
        assert values == [100.0, 200.0, 300.0]

    @pytest.mark.asyncio
    async def test_snapshot_limit_returns_most_recent(
        self, fresh_db: Path
    ) -> None:
        for i in range(5):
            await db.record_snapshot(float(i))
        snaps = await db.get_snapshots(limit=2)
        assert len(snaps) == 2
        # Oldest first within the limited (newest) window: values 3, 4.
        assert [s["total_value"] for s in snaps] == [3.0, 4.0]


# ─── Chat history ─────────────────────────────────────────────────────────────


class TestChatHistory:
    @pytest.mark.asyncio
    async def test_empty_history_initially(self, fresh_db: Path) -> None:
        assert await db.get_chat_history() == []

    @pytest.mark.asyncio
    async def test_save_and_retrieve_user_message(self, fresh_db: Path) -> None:
        await db.save_message("user", "Hello!")
        history = await db.get_chat_history()
        assert len(history) == 1
        msg = history[0]
        assert msg["role"] == "user"
        assert msg["content"] == "Hello!"
        assert msg["actions"] is None

    @pytest.mark.asyncio
    async def test_save_assistant_message_with_actions(
        self, fresh_db: Path
    ) -> None:
        actions = json.dumps(
            {"trades": [{"ticker": "AAPL", "side": "buy", "quantity": 5}]}
        )
        await db.save_message("assistant", "Bought 5 AAPL", actions)
        history = await db.get_chat_history()
        assert history[0]["actions"] == actions
        # Round-trip through JSON.
        parsed = json.loads(history[0]["actions"])
        assert parsed["trades"][0]["ticker"] == "AAPL"

    @pytest.mark.asyncio
    async def test_history_chronological_order(self, fresh_db: Path) -> None:
        await db.save_message("user", "first")
        await db.save_message("assistant", "second")
        await db.save_message("user", "third")
        history = await db.get_chat_history()
        assert [m["content"] for m in history] == ["first", "second", "third"]

    @pytest.mark.asyncio
    async def test_history_limit_returns_most_recent(
        self, fresh_db: Path
    ) -> None:
        for i in range(30):
            await db.save_message("user", f"msg-{i}")
        history = await db.get_chat_history(limit=5)
        assert len(history) == 5
        # Oldest first within the 5 most-recent window.
        assert [m["content"] for m in history] == [
            f"msg-{i}" for i in range(25, 30)
        ]

    @pytest.mark.asyncio
    async def test_default_history_limit_is_20(self, fresh_db: Path) -> None:
        # PLAN.md §9 requires 20 messages of context for the LLM.
        for i in range(25):
            await db.save_message("user", f"msg-{i}")
        history = await db.get_chat_history()
        assert len(history) == 20


# ─── Concurrency smoke test ───────────────────────────────────────────────────


class TestConcurrency:
    @pytest.mark.asyncio
    async def test_async_wrappers_serialize_correctly(
        self, fresh_db: Path
    ) -> None:
        """Buys executed concurrently must produce a consistent final state.

        SQLite serializes writes; the async wrappers go through
        ``asyncio.to_thread``. We expect cash conservation regardless
        of interleaving.
        """
        await db.execute_trade("AAPL", "buy", 100, 50.0)  # cost 5000
        await asyncio.gather(
            db.execute_trade("AAPL", "sell", 50, 60.0),  # +3000
            db.execute_trade("MSFT", "buy", 10, 100.0),  # -1000
        )
        data = await db.get_portfolio()
        # 10000 - 5000 + 3000 - 1000 = 7000
        assert data["cash"] == pytest.approx(7000.0)
        positions = {p["ticker"]: p for p in data["positions"]}
        assert positions["AAPL"]["quantity"] == 50
        assert positions["MSFT"]["quantity"] == 10
