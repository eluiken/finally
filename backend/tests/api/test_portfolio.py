"""Tests for portfolio API endpoints."""
from __future__ import annotations


def test_get_portfolio_initial_state(client):
    resp = client.get("/api/portfolio")
    assert resp.status_code == 200
    data = resp.json()
    assert data["cash"] == 10_000.0
    assert data["positions"] == []
    assert data["positions_value"] == 0.0
    assert data["total_value"] == 10_000.0


def test_get_portfolio_history_empty(client):
    resp = client.get("/api/portfolio/history")
    assert resp.status_code == 200
    assert resp.json()["snapshots"] == []


def test_buy_creates_position(client):
    resp = client.post(
        "/api/portfolio/trade", json={"ticker": "AAPL", "side": "buy", "quantity": 5}
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["ticker"] == "AAPL"
    assert data["side"] == "buy"
    assert data["quantity"] == 5
    assert "trade_id" in data

    portfolio = client.get("/api/portfolio").json()
    assert portfolio["cash"] < 10_000.0
    assert len(portfolio["positions"]) == 1
    assert portfolio["positions"][0]["ticker"] == "AAPL"
    assert portfolio["positions"][0]["quantity"] == 5


def test_sell_without_position_returns_422(client):
    resp = client.post(
        "/api/portfolio/trade", json={"ticker": "AAPL", "side": "sell", "quantity": 1}
    )
    assert resp.status_code == 422


def test_buy_insufficient_cash_returns_422(client):
    resp = client.post(
        "/api/portfolio/trade", json={"ticker": "AAPL", "side": "buy", "quantity": 1_000_000}
    )
    assert resp.status_code == 422


def test_invalid_side_returns_422(client):
    resp = client.post(
        "/api/portfolio/trade", json={"ticker": "AAPL", "side": "hold", "quantity": 1}
    )
    assert resp.status_code == 422


def test_unknown_ticker_returns_422(client):
    resp = client.post(
        "/api/portfolio/trade", json={"ticker": "ZZZZ", "side": "buy", "quantity": 1}
    )
    assert resp.status_code == 422


def test_buy_then_full_sell_removes_position(client):
    client.post("/api/portfolio/trade", json={"ticker": "AAPL", "side": "buy", "quantity": 10})
    resp = client.post(
        "/api/portfolio/trade", json={"ticker": "AAPL", "side": "sell", "quantity": 10}
    )
    assert resp.status_code == 200

    portfolio = client.get("/api/portfolio").json()
    assert portfolio["positions"] == []
    # Cash should be back to ~10000 (buy and sell at same simulated price)
    assert abs(portfolio["cash"] - 10_000.0) < 0.01


def test_sell_more_than_held_returns_422(client):
    client.post("/api/portfolio/trade", json={"ticker": "AAPL", "side": "buy", "quantity": 5})
    resp = client.post(
        "/api/portfolio/trade", json={"ticker": "AAPL", "side": "sell", "quantity": 100}
    )
    assert resp.status_code == 422


def test_portfolio_snapshot_recorded_after_trade(client):
    client.post("/api/portfolio/trade", json={"ticker": "AAPL", "side": "buy", "quantity": 1})
    resp = client.get("/api/portfolio/history")
    assert resp.status_code == 200
    assert len(resp.json()["snapshots"]) >= 1


def test_portfolio_history_limit_param(client):
    resp = client.get("/api/portfolio/history?limit=5")
    assert resp.status_code == 200
    assert isinstance(resp.json()["snapshots"], list)


def test_buy_updates_avg_cost_on_second_purchase(client):
    client.post("/api/portfolio/trade", json={"ticker": "AAPL", "side": "buy", "quantity": 10})
    client.post("/api/portfolio/trade", json={"ticker": "AAPL", "side": "buy", "quantity": 10})
    portfolio = client.get("/api/portfolio").json()
    pos = portfolio["positions"][0]
    assert pos["quantity"] == 20
    # avg_cost should equal the simulated price (price doesn't change in mock)
    assert pos["avg_cost"] == pos["current_price"]
