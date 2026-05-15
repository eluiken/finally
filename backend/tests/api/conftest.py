"""Shared fixtures for API endpoint tests."""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app.db as db_module
import app.state as state
from app.market import PriceCache

_TICKERS = ["AAPL", "GOOGL", "MSFT", "AMZN", "TSLA", "NVDA", "META", "JPM", "V", "NFLX"]
_PRICES = {t: 100.0 + i * 10 for i, t in enumerate(_TICKERS)}


class _MockMarketSource:
    def __init__(self) -> None:
        self.added: list[str] = []
        self.removed: list[str] = []

    async def add_ticker(self, ticker: str) -> None:
        self.added.append(ticker)

    async def remove_ticker(self, ticker: str) -> None:
        self.removed.append(ticker)

    async def start(self, tickers: list[str]) -> None:
        pass

    async def stop(self) -> None:
        pass


@pytest.fixture
def mock_market_source() -> _MockMarketSource:
    return _MockMarketSource()


@pytest.fixture
def mock_price_cache() -> PriceCache:
    cache = PriceCache()
    for ticker, price in _PRICES.items():
        cache.update(ticker, price)
    return cache


@pytest.fixture
def tmp_db(tmp_path: Path) -> Path:
    """Temporary SQLite database initialized with schema and seed data."""
    db_path = tmp_path / "test.db"
    original = db_module.DB_PATH
    db_module.DB_PATH = db_path
    db_module.init_db_sync(db_path)
    yield db_path
    db_module.DB_PATH = original


@pytest.fixture
def client(
    tmp_db: Path,
    mock_price_cache: PriceCache,
    mock_market_source: _MockMarketSource,
):
    """TestClient with mocked lifespan injecting test state."""
    from app.main import app as fastapi_app

    original_lifespan = fastapi_app.router.lifespan_context

    @asynccontextmanager
    async def _mock_lifespan(_app):
        state.price_cache = mock_price_cache
        state.market_source = mock_market_source
        yield

    fastapi_app.router.lifespan_context = _mock_lifespan

    with TestClient(fastapi_app) as c:
        yield c

    fastapi_app.router.lifespan_context = original_lifespan
