"""Tests for watchlist API endpoints."""
from __future__ import annotations


def test_get_watchlist_returns_default_tickers(client):
    resp = client.get("/api/watchlist")
    assert resp.status_code == 200
    data = resp.json()
    tickers = [t["ticker"] for t in data["tickers"]]
    assert "AAPL" in tickers
    assert "NVDA" in tickers
    assert len(tickers) == 10


def test_get_watchlist_includes_prices(client):
    resp = client.get("/api/watchlist")
    for item in resp.json()["tickers"]:
        # All default tickers are in the mock cache
        assert item["price"] is not None
        assert item["direction"] in ("up", "down", "flat")


def test_add_ticker(client, mock_market_source):
    resp = client.post("/api/watchlist", json={"ticker": "PYPL"})
    assert resp.status_code == 201
    assert resp.json()["ticker"] == "PYPL"
    assert resp.json()["added"] is True
    assert "PYPL" in mock_market_source.added

    tickers = [t["ticker"] for t in client.get("/api/watchlist").json()["tickers"]]
    assert "PYPL" in tickers


def test_add_ticker_lowercase_is_normalized(client):
    # 'pypl' normalized to 'PYPL' which isn't in default watchlist, so should succeed
    resp = client.post("/api/watchlist", json={"ticker": "pypl"})
    assert resp.status_code == 201
    assert resp.json()["ticker"] == "PYPL"


def test_add_duplicate_ticker_returns_409(client):
    resp = client.post("/api/watchlist", json={"ticker": "AAPL"})
    assert resp.status_code == 409


def test_add_invalid_ticker_returns_422(client):
    for bad in ["AAPL123", "!!", "TOOLONGTICKER", ""]:
        resp = client.post("/api/watchlist", json={"ticker": bad})
        assert resp.status_code == 422, f"Expected 422 for ticker '{bad}'"


def test_remove_ticker(client, mock_market_source):
    resp = client.delete("/api/watchlist/AAPL")
    assert resp.status_code == 200
    assert resp.json()["removed"] is True
    assert "AAPL" in mock_market_source.removed

    tickers = [t["ticker"] for t in client.get("/api/watchlist").json()["tickers"]]
    assert "AAPL" not in tickers


def test_remove_nonexistent_ticker_returns_404(client):
    resp = client.delete("/api/watchlist/FAKE")
    assert resp.status_code == 404


def test_remove_ticker_lowercase_is_normalized(client):
    resp = client.delete("/api/watchlist/aapl")
    assert resp.status_code == 200
    assert resp.json()["ticker"] == "AAPL"


def test_add_then_remove_roundtrip(client):
    client.post("/api/watchlist", json={"ticker": "HOOD"})
    tickers_after_add = [t["ticker"] for t in client.get("/api/watchlist").json()["tickers"]]
    assert "HOOD" in tickers_after_add

    client.delete("/api/watchlist/HOOD")
    tickers_after_remove = [t["ticker"] for t in client.get("/api/watchlist").json()["tickers"]]
    assert "HOOD" not in tickers_after_remove
