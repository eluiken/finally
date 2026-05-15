# Market Data Interface

Unified Python API for stock price data in FinAlly. Two implementations — `SimulatorDataSource` and `MassiveDataSource` — behind one abstract interface. All downstream code (SSE streaming, portfolio valuation, trade execution) is source-agnostic.

This document covers the interface contract, data models, price cache, SSE streaming, and the factory that selects the correct implementation at startup.

---

## Architecture

```
MarketDataSource (ABC)
├── SimulatorDataSource   — GBM simulator (default, no API key needed)
└── MassiveDataSource     — Polygon/Massive REST poller (MASSIVE_API_KEY set)
        │
        ▼
   PriceCache (thread-safe, in-memory)
        │
        ├──→ SSE stream  /api/stream/prices
        ├──→ Portfolio valuation  GET /api/portfolio
        └──→ Trade execution  POST /api/portfolio/trade
```

Both data sources write to the `PriceCache` on their own schedule. No downstream code ever calls a data source directly for prices — it reads from the cache.

---

## Core Data Model

```python
# backend/app/market/models.py

@dataclass(frozen=True, slots=True)
class PriceUpdate:
    """Immutable snapshot of a single ticker's price at a point in time."""
    ticker: str
    price: float
    previous_price: float
    timestamp: float           # Unix seconds (float)

    @property
    def change(self) -> float:
        """Absolute price change from previous update."""
        return round(self.price - self.previous_price, 4)

    @property
    def change_percent(self) -> float:
        """Percentage change from previous update."""
        if self.previous_price == 0:
            return 0.0
        return round((self.price - self.previous_price) / self.previous_price * 100, 4)

    @property
    def direction(self) -> str:
        """'up', 'down', or 'flat'."""
        if self.price > self.previous_price:
            return "up"
        elif self.price < self.previous_price:
            return "down"
        return "flat"

    def to_dict(self) -> dict:
        """Serialize for JSON / SSE transmission."""
        return {
            "ticker": self.ticker,
            "price": self.price,
            "previous_price": self.previous_price,
            "timestamp": self.timestamp,
            "change": self.change,
            "change_percent": self.change_percent,
            "direction": self.direction,
        }
```

`PriceUpdate` is **immutable** (frozen dataclass). Every price change produces a new object. This is the only type that crosses the market data layer boundary.

---

## Abstract Interface

```python
# backend/app/market/interface.py

from abc import ABC, abstractmethod

class MarketDataSource(ABC):
    """Contract for market data providers.

    Both implementations push price updates into a shared PriceCache on
    their own schedule. Downstream code reads from the cache.

    Lifecycle:
        source = create_market_data_source(cache)
        await source.start(["AAPL", "GOOGL", ...])
        await source.add_ticker("TSLA")
        await source.remove_ticker("GOOGL")
        await source.stop()
    """

    @abstractmethod
    async def start(self, tickers: list[str]) -> None:
        """Begin producing price updates for the given tickers.

        Starts a background task that periodically writes to the PriceCache.
        Must be called exactly once. The cache is seeded with initial prices
        immediately so consumers have data before the first poll cycle.
        """

    @abstractmethod
    async def stop(self) -> None:
        """Stop the background task and release resources.

        Cancels the asyncio task, waits for it to finish. Safe to call
        multiple times.
        """

    @abstractmethod
    async def add_ticker(self, ticker: str) -> None:
        """Add a ticker to the active set. No-op if already present.

        The next update cycle will include this ticker. Implementations
        should seed the cache immediately where possible.
        """

    @abstractmethod
    async def remove_ticker(self, ticker: str) -> None:
        """Remove a ticker from the active set. No-op if not present.

        Also removes the ticker from the PriceCache.
        """

    @abstractmethod
    def get_tickers(self) -> list[str]:
        """Return the current list of actively tracked tickers."""
```

---

## Price Cache

The shared in-memory store. Producers (data sources) write; consumers (SSE, portfolio, trades) read.

```python
# backend/app/market/cache.py

from threading import Lock
import time

class PriceCache:
    """Thread-safe cache of latest price per ticker."""

    def __init__(self) -> None:
        self._prices: dict[str, PriceUpdate] = {}
        self._lock = Lock()
        self._version: int = 0   # Bumped on every write; used for SSE change detection

    def update(self, ticker: str, price: float, timestamp: float | None = None) -> PriceUpdate:
        """Record a new price. Returns the created PriceUpdate.

        If this is the first update for the ticker, previous_price == price
        (direction = 'flat'). Increments the version counter.
        """

    def get(self, ticker: str) -> PriceUpdate | None:
        """Latest price for a single ticker, or None if unknown."""

    def get_all(self) -> dict[str, PriceUpdate]:
        """Shallow copy of all current prices."""

    def get_price(self, ticker: str) -> float | None:
        """Convenience: just the price float, or None."""

    def remove(self, ticker: str) -> None:
        """Remove a ticker (e.g., when removed from watchlist)."""

    @property
    def version(self) -> int:
        """Monotonic counter. SSE stream uses this to detect new data."""
```

**Thread safety**: All methods acquire `self._lock`. The data sources run in asyncio tasks (and the Massive client also uses `asyncio.to_thread`), so all writes are concurrent — the lock is essential.

**Version counter**: Increments on every `update()` call. The SSE generator compares `current_version != last_version` to decide whether to push an event, avoiding redundant SSE pushes when no prices have changed.

---

## SSE Streaming Endpoint

The SSE router factory connects the price cache to connected browser clients.

```python
# backend/app/market/stream.py

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
import asyncio, json

def create_stream_router(price_cache: PriceCache) -> APIRouter:
    """Returns an APIRouter with GET /api/stream/prices."""
    router = APIRouter(prefix="/api/stream", tags=["streaming"])

    @router.get("/prices")
    async def stream_prices(request: Request) -> StreamingResponse:
        return StreamingResponse(
            _generate_events(price_cache, request),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",    # Disable nginx buffering
            },
        )

    return router


async def _generate_events(
    price_cache: PriceCache,
    request: Request,
    interval: float = 0.5,
) -> AsyncGenerator[str, None]:
    """Yields SSE events when price data changes.

    Checks for new data every `interval` seconds using the cache version
    counter. Only pushes when prices have actually changed.
    """
    yield "retry: 1000\n\n"   # Browser reconnects after 1s on disconnect

    last_version = -1
    while True:
        if await request.is_disconnected():
            break

        current_version = price_cache.version
        if current_version != last_version:
            last_version = current_version
            prices = price_cache.get_all()
            if prices:
                data = {ticker: update.to_dict() for ticker, update in prices.items()}
                yield f"data: {json.dumps(data)}\n\n"

        await asyncio.sleep(interval)
```

**SSE event format** (one event contains all tickers):
```
data: {"AAPL": {"ticker": "AAPL", "price": 190.50, "previous_price": 190.25, "timestamp": 1234567890.123, "change": 0.25, "change_percent": 0.1315, "direction": "up"}, "GOOGL": {...}, ...}

```

The frontend uses the native `EventSource` API to consume this stream. On disconnect, `EventSource` auto-reconnects after the `retry: 1000` interval.

---

## Factory

Selects the data source at startup based on the `MASSIVE_API_KEY` environment variable.

```python
# backend/app/market/factory.py

import os

def create_market_data_source(price_cache: PriceCache) -> MarketDataSource:
    """Create the appropriate market data source based on environment.

    - MASSIVE_API_KEY set and non-empty → MassiveDataSource (real market data)
    - Otherwise → SimulatorDataSource (GBM simulation, default)

    Returns an unstarted source. Caller must await source.start(tickers).
    """
    api_key = os.environ.get("MASSIVE_API_KEY", "").strip()

    if api_key:
        from .massive_client import MassiveDataSource
        return MassiveDataSource(api_key=api_key, price_cache=price_cache)
    else:
        from .simulator import SimulatorDataSource
        return SimulatorDataSource(price_cache=price_cache)
```

---

## Implementation Details

### MassiveDataSource

Located at `backend/app/market/massive_client.py`.

- Polls `GET /v2/snapshot/locale/us/markets/stocks/tickers` for all watched tickers in one API call
- Runs the synchronous `RESTClient` in `asyncio.to_thread()` to avoid blocking the event loop
- Default poll interval: 15s (free tier). Pass `poll_interval=2.0` for paid tiers
- Does an immediate first poll during `start()` so the cache has data before the first sleep
- On poll failure (network error, 429, 5xx), logs the error and continues — the cache retains stale prices

```python
class MassiveDataSource(MarketDataSource):
    def __init__(
        self,
        api_key: str,
        price_cache: PriceCache,
        poll_interval: float = 15.0,
    ) -> None: ...

    async def start(self, tickers: list[str]) -> None:
        self._client = RESTClient(api_key=self._api_key)
        self._tickers = list(tickers)
        await self._poll_once()                          # Immediate first poll
        self._task = asyncio.create_task(self._poll_loop())

    def _fetch_snapshots(self) -> list:
        """Synchronous Massive API call — run via asyncio.to_thread()."""
        return self._client.get_snapshot_all(
            market_type=SnapshotMarketType.STOCKS,
            tickers=self._tickers,
        )
```

### SimulatorDataSource

Located at `backend/app/market/simulator.py`.

- Wraps `GBMSimulator` in an asyncio task that calls `simulator.step()` every 500ms
- Seeds the cache with initial prices during `start()` so the SSE stream has data immediately
- When `add_ticker()` is called mid-session, seeds the cache immediately with the current simulated price
- See `MARKET_SIMULATOR.md` for the GBM math and correlation details

```python
class SimulatorDataSource(MarketDataSource):
    def __init__(
        self,
        price_cache: PriceCache,
        update_interval: float = 0.5,
        event_probability: float = 0.001,
    ) -> None: ...

    async def _run_loop(self) -> None:
        while True:
            prices = self._sim.step()          # dict[str, float]
            for ticker, price in prices.items():
                self._cache.update(ticker=ticker, price=price)
            await asyncio.sleep(self._interval)
```

---

## Application Lifecycle

```python
# Typical FastAPI startup / shutdown

from app.market import PriceCache, create_market_data_source, create_stream_router

cache = PriceCache()
source = create_market_data_source(cache)

# Startup
await source.start(["AAPL", "GOOGL", "MSFT", "AMZN", "TSLA",
                    "NVDA", "META", "JPM", "V", "NFLX"])

# Register SSE router
app.include_router(create_stream_router(cache))

# Watchlist changes (called by watchlist API endpoints)
await source.add_ticker("PYPL")
await source.remove_ticker("NFLX")

# Read prices (called by portfolio and trade endpoints)
update = cache.get("AAPL")          # PriceUpdate | None
price  = cache.get_price("AAPL")    # float | None
all    = cache.get_all()            # dict[str, PriceUpdate]

# Shutdown
await source.stop()
```

---

## Module Map

```
backend/app/market/
├── __init__.py          # Public API: PriceUpdate, PriceCache, MarketDataSource,
│                        #             create_market_data_source, create_stream_router
├── models.py            # PriceUpdate dataclass
├── interface.py         # MarketDataSource ABC
├── cache.py             # PriceCache
├── factory.py           # create_market_data_source()
├── massive_client.py    # MassiveDataSource
├── simulator.py         # GBMSimulator + SimulatorDataSource
├── seed_prices.py       # SEED_PRICES, TICKER_PARAMS, correlation constants
└── stream.py            # create_stream_router() — FastAPI SSE endpoint factory
```

Public imports (from `app.market`):

```python
from app.market import (
    PriceUpdate,
    PriceCache,
    MarketDataSource,
    create_market_data_source,
    create_stream_router,
)
```
