"""Tests for the POST /api/chat endpoint and its helpers."""
from __future__ import annotations

import json

import pytest

import app.db as db_module
from app.api.chat import (
    ChatResponseModel,
    TradeAction,
    WatchlistChange,
    _mock_response,
    _parse_quantity,
)


# ─── Unit tests for the structured-output schema ──────────────────────────────


def test_chat_response_model_defaults():
    obj = ChatResponseModel(message="hello")
    assert obj.message == "hello"
    assert obj.trades == []
    assert obj.watchlist_changes == []


def test_chat_response_model_parses_valid_json():
    raw = json.dumps(
        {
            "message": "Buying AAPL.",
            "trades": [{"ticker": "AAPL", "side": "buy", "quantity": 5}],
            "watchlist_changes": [{"ticker": "PYPL", "action": "add"}],
        }
    )
    obj = ChatResponseModel.model_validate_json(raw)
    assert obj.trades[0].ticker == "AAPL"
    assert obj.trades[0].side == "buy"
    assert obj.trades[0].quantity == 5.0
    assert obj.watchlist_changes[0].action == "add"


def test_chat_response_model_rejects_bad_side():
    raw = json.dumps(
        {
            "message": "x",
            "trades": [{"ticker": "AAPL", "side": "hold", "quantity": 1}],
            "watchlist_changes": [],
        }
    )
    with pytest.raises(Exception):
        ChatResponseModel.model_validate_json(raw)


def test_chat_response_model_rejects_non_positive_quantity():
    raw = json.dumps(
        {
            "message": "x",
            "trades": [{"ticker": "AAPL", "side": "buy", "quantity": 0}],
            "watchlist_changes": [],
        }
    )
    with pytest.raises(Exception):
        ChatResponseModel.model_validate_json(raw)


# ─── Unit tests for the mock LLM ──────────────────────────────────────────────


def _ctx() -> tuple[dict, list[str]]:
    return ({"cash": 10_000.0, "positions": []}, ["AAPL", "GOOGL"])


def test_parse_quantity_handles_words():
    assert _parse_quantity("5") == 5.0
    assert _parse_quantity("2.5") == 2.5
    assert _parse_quantity("five") == 5.0
    assert _parse_quantity("nonsense") == 0.0


def test_mock_buy_command_emits_trade():
    portfolio, watchlist = _ctx()
    out = _mock_response("please buy 5 AAPL for me", portfolio, watchlist)
    assert len(out.trades) == 1
    assert out.trades[0] == TradeAction(ticker="AAPL", side="buy", quantity=5)


def test_mock_sell_synonyms():
    portfolio, watchlist = _ctx()
    out = _mock_response("dump 3 TSLA", portfolio, watchlist)
    assert out.trades == [TradeAction(ticker="TSLA", side="sell", quantity=3)]


def test_mock_fractional_quantity():
    portfolio, watchlist = _ctx()
    out = _mock_response("buy 1.5 shares of NVDA", portfolio, watchlist)
    assert out.trades == [TradeAction(ticker="NVDA", side="buy", quantity=1.5)]


def test_mock_word_number_quantity():
    portfolio, watchlist = _ctx()
    out = _mock_response("buy five AAPL", portfolio, watchlist)
    assert out.trades == [TradeAction(ticker="AAPL", side="buy", quantity=5)]


def test_mock_add_watchlist():
    portfolio, watchlist = _ctx()
    out = _mock_response("add PYPL to my watchlist", portfolio, watchlist)
    assert out.watchlist_changes == [WatchlistChange(ticker="PYPL", action="add")]
    assert out.trades == []


def test_mock_remove_watchlist():
    portfolio, watchlist = _ctx()
    out = _mock_response("remove NFLX from watchlist", portfolio, watchlist)
    assert out.watchlist_changes == [WatchlistChange(ticker="NFLX", action="remove")]


def test_mock_portfolio_question_no_actions():
    portfolio, watchlist = _ctx()
    out = _mock_response("what's my portfolio looking like?", portfolio, watchlist)
    assert out.trades == []
    assert out.watchlist_changes == []
    assert "cash" in out.message.lower() or "$" in out.message


def test_mock_generic_message():
    portfolio, watchlist = _ctx()
    out = _mock_response("what should I do today?", portfolio, watchlist)
    assert isinstance(out.message, str)
    assert out.trades == []


# ─── Integration tests for POST /api/chat (uses LLM_MOCK=true) ────────────────


@pytest.fixture
def mock_env(monkeypatch):
    monkeypatch.setenv("LLM_MOCK", "true")
    yield


def test_chat_empty_message_rejected(client, mock_env):
    resp = client.post("/api/chat", json={"message": "   "})
    assert resp.status_code == 422


def test_chat_basic_response_persisted(client, mock_env):
    resp = client.post("/api/chat", json={"message": "hello"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["message"]
    assert body["trades"] == []
    assert body["errors"] == []
    assert body["watchlist_changes"] == []

    history = db_module._get_chat_history_sync(limit=10)
    roles = [m["role"] for m in history]
    assert roles[-2:] == ["user", "assistant"]
    assert history[-2]["content"] == "hello"


def test_chat_buy_command_executes_trade(client, mock_env):
    resp = client.post("/api/chat", json={"message": "buy 3 AAPL"})
    assert resp.status_code == 200
    body = resp.json()
    assert len(body["trades"]) == 1
    trade = body["trades"][0]
    assert trade["ticker"] == "AAPL"
    assert trade["side"] == "buy"
    assert trade["quantity"] == 3.0
    assert body["errors"] == []

    # Position created
    portfolio = client.get("/api/portfolio").json()
    tickers = {p["ticker"] for p in portfolio["positions"]}
    assert "AAPL" in tickers
    # Snapshot recorded
    snaps = client.get("/api/portfolio/history").json()["snapshots"]
    assert len(snaps) >= 1


def test_chat_sell_without_position_surfaces_error(client, mock_env):
    resp = client.post("/api/chat", json={"message": "sell 5 TSLA"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["trades"] == []
    assert any("TSLA" in e for e in body["errors"])


def test_chat_buy_insufficient_cash_surfaces_error(client, mock_env):
    resp = client.post(
        "/api/chat", json={"message": "buy 100000 AAPL"}
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["trades"] == []
    assert any("cash" in e.lower() for e in body["errors"])


def test_chat_buy_unknown_ticker_surfaces_error(client, mock_env):
    resp = client.post("/api/chat", json={"message": "buy 1 ZZZZ"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["trades"] == []
    assert any("ZZZZ" in e for e in body["errors"])


def test_chat_add_ticker_to_watchlist(client, mock_env, mock_market_source):
    resp = client.post("/api/chat", json={"message": "add PYPL to my watchlist"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["watchlist_changes"] == [{"ticker": "PYPL", "action": "add"}]
    tickers = [t["ticker"] for t in client.get("/api/watchlist").json()["tickers"]]
    assert "PYPL" in tickers
    assert "PYPL" in mock_market_source.added


def test_chat_remove_ticker_from_watchlist(client, mock_env, mock_market_source):
    resp = client.post("/api/chat", json={"message": "remove NFLX from watchlist"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["watchlist_changes"] == [{"ticker": "NFLX", "action": "remove"}]
    tickers = [t["ticker"] for t in client.get("/api/watchlist").json()["tickers"]]
    assert "NFLX" not in tickers
    assert "NFLX" in mock_market_source.removed


def test_chat_duplicate_watchlist_add_is_an_error(client, mock_env):
    # AAPL is already in the seeded watchlist
    resp = client.post("/api/chat", json={"message": "add AAPL"})
    assert resp.status_code == 200
    body = resp.json()
    assert body["watchlist_changes"] == []
    assert any("AAPL" in e for e in body["errors"])


def test_chat_assistant_actions_persisted(client, mock_env):
    client.post("/api/chat", json={"message": "buy 2 AAPL"})
    history = db_module._get_chat_history_sync(limit=10)
    assistant = [m for m in history if m["role"] == "assistant"][-1]
    assert assistant["actions"] is not None
    actions = json.loads(assistant["actions"])
    assert "trades" in actions
    assert actions["trades"][0]["ticker"] == "AAPL"


def test_chat_conversation_history_used(client, mock_env):
    """History from previous turns should be available for the LLM context.

    With LLM_MOCK enabled the mock ignores history, but we verify that prior
    messages are read from the DB without error and that the endpoint stays healthy
    across multiple turns.
    """
    for msg in ["hello", "what's my portfolio?", "buy 1 AAPL", "now sell 1 AAPL"]:
        resp = client.post("/api/chat", json={"message": msg})
        assert resp.status_code == 200
    # All four user + four assistant messages were saved.
    history = db_module._get_chat_history_sync(limit=20)
    user_msgs = [m for m in history if m["role"] == "user"]
    assert len(user_msgs) >= 4
