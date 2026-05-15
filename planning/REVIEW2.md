# Market Data Backend — Critical Issues Review

**Reviewed by:** Claude (automated review, Issue #3)
**Date:** 2026-05-15
**Scope:** `backend/app/market/` — all files plus integration points in `backend/app/main.py`, `backend/app/api/watchlist.py`

---

## Summary

Three critical issues were identified. Two are silent failure modes that can permanently break market data in production. One is a spec-compliance bug that causes a visible UX regression on every SSE reconnect.

---

## Critical Issue 1: Simulator Enters Permanently Broken State When Cholesky Decomposition Fails

**Files:** `backend/app/market/simulator.py`
**Functions:** `GBMSimulator._add_ticker_internal()`, `GBMSimulator._rebuild_cholesky()`, `SimulatorDataSource._run_loop()`

### Description

`GBMSimulator.add_ticker()` calls `_add_ticker_internal()` then `_rebuild_cholesky()` in sequence:

```python
def add_ticker(self, ticker: str) -> None:
    if ticker in self._prices:
        return
    self._add_ticker_internal(ticker)   # Step 1: mutates _tickers, _prices, _params
    self._rebuild_cholesky()             # Step 2: may raise LinAlgError
```

`_add_ticker_internal` appends the ticker to `self._tickers` and inserts into `self._prices`/`self._params` **before** `_rebuild_cholesky` is called. If `np.linalg.cholesky()` raises `LinAlgError` (non-positive-definite matrix) in Step 2, the exception propagates out of `add_ticker` with the simulator in an inconsistent state:

- `self._tickers` has length N+1 (new ticker appended)
- `self._cholesky` still has shape (N, N) — the old matrix

Every subsequent call to `step()` then fails:

```python
z_independent = np.random.standard_normal(n)     # n = N+1
z_correlated = self._cholesky @ z_independent    # (N,N) @ (N+1,) → ValueError
```

The `_run_loop` catches this with a bare `except Exception` and logs it, then loops again — failing identically on every 500 ms tick. **All price updates stop permanently.** The watchlist and portfolio show stale prices indefinitely with no visible error to the user. The only recovery is a container restart.

### When Can This Trigger?

`np.linalg.cholesky` raises `LinAlgError` when the matrix is not positive definite. With the current fixed correlations (0.3–0.6) and a small default watchlist of 10 tickers the matrix is numerically safe. However, it can fail with:
- Many dynamically added unknown tickers (all assigned 0.3 cross-group correlation); with many such tickers the Cholesky can hit numerical precision limits
- Any future change to correlation coefficients that inadvertently creates a degenerate matrix
- Platform-specific floating-point behavior producing a near-zero eigenvalue

### Remediation

**Option A — Atomic rollback on failure (recommended):**

```python
def add_ticker(self, ticker: str) -> None:
    if ticker in self._prices:
        return
    self._add_ticker_internal(ticker)
    try:
        self._rebuild_cholesky()
    except np.linalg.LinAlgError:
        # Roll back the partial state mutation
        self._tickers.remove(ticker)
        del self._prices[ticker]
        del self._params[ticker]
        logger.error("Cannot add %s: correlation matrix not positive definite", ticker)
        raise  # Surface the error to the caller (watchlist API → HTTP 500)
```

**Option B — Matrix regularization (more robust):**

In `_rebuild_cholesky`, add a small diagonal jitter before decomposing to ensure positive definiteness:

```python
EPSILON = 1e-6
corr += np.eye(n) * EPSILON  # Ensure strict positive definiteness
self._cholesky = np.linalg.cholesky(corr)
```

This prevents the failure entirely at the cost of a negligible change to the correlation structure.

Apply the same rollback guard to `remove_ticker` for symmetry.

---

## Critical Issue 2: SSE `price_cache` Captured at Module Import Time — Decoupled from Test/Runtime Injection

**Files:** `backend/app/market/stream.py`, `backend/app/main.py`
**Function:** `create_stream_router(price_cache)`

### Description

`create_stream_router` registers a route handler that closes over the `price_cache` argument:

```python
# stream.py
router = APIRouter(prefix="/api/stream", tags=["streaming"])   # module-level singleton

def create_stream_router(price_cache: PriceCache) -> APIRouter:
    @router.get("/prices")                   # mutates the MODULE-LEVEL router
    async def stream_prices(request: Request) -> StreamingResponse:
        return StreamingResponse(_generate_events(price_cache, request), ...)
    return router
```

In `main.py` this is called once at import time:

```python
app.include_router(create_stream_router(state.price_cache))
```

At that moment `state.price_cache` is the default empty `PriceCache()` object created when `app/state.py` is first imported. The `stream_prices` closure captures **this specific object reference**.

Two consequences:

1. **Test isolation is broken.** The test `conftest.py` injects a mock price cache by rebinding the module attribute:
   ```python
   state.price_cache = mock_price_cache
   ```
   This rebinds the name `state.price_cache` but the SSE handler still holds the reference to the original empty `PriceCache`. Any test of the SSE endpoint will see no prices regardless of what `mock_price_cache` contains.

2. **Duplicate route registration.** Because `@router.get("/prices")` is applied to the module-level `router`, calling `create_stream_router` a second time (e.g., in a test that re-imports or re-initializes the app) registers a **second handler** for `/api/stream/prices` on the same router object. FastAPI silently uses the first-registered handler, so the second call's `price_cache` is ignored.

### Remediation

**Option A — Instantiate a new router inside the factory (cleanest):**

```python
def create_stream_router(price_cache: PriceCache) -> APIRouter:
    router = APIRouter(prefix="/api/stream", tags=["streaming"])  # new instance each call

    @router.get("/prices")
    async def stream_prices(request: Request) -> StreamingResponse:
        return StreamingResponse(_generate_events(price_cache, request), ...)

    return router
```

Remove the module-level `router = APIRouter(...)` declaration. Each call creates an independent router that owns its own routes and captures the correct `price_cache`.

**Option B — Read from `state` at request time (avoids capture entirely):**

```python
from app import state

@router.get("/prices")
async def stream_prices(request: Request) -> StreamingResponse:
    return StreamingResponse(_generate_events(state.price_cache, request), ...)
```

This means the handler always uses the current `state.price_cache`, so test injection via `state.price_cache = mock` works correctly. No factory function needed.

Option A is preferred because it avoids the global `state` import in the market data module and keeps the factory pattern clean.

---

## Critical Issue 3: `open_price` Resets on Every SSE Reconnect

**Files:** `backend/app/market/stream.py`
**Function:** `_generate_events()`

### Description

The `open_price` per ticker is tracked in a dictionary local to each SSE connection:

```python
async def _generate_events(price_cache, request, interval=0.5):
    open_prices: dict[str, float] = {}   # <-- created fresh for each connection
    ...
    while True:
        for ticker, update in prices.items():
            if ticker not in open_prices:
                open_prices[ticker] = update.price   # first price on THIS connection
```

The spec specifies:
> `open_price` (price at backend startup, used for daily change % calculations)

`EventSource` automatically reconnects on any network interruption (the `retry: 1000` directive in the SSE preamble sets a 1-second retry). On each reconnect, a new `_generate_events` generator is created, `open_prices` is reset to `{}`, and every ticker's `open_price` is set to its current (reconnect-time) price. The frontend then shows 0% session change for all tickers until prices drift from the reconnect snapshot.

A user who experiences a brief network blip will see their entire watchlist reset to 0% change silently. This compounds with longer browser sessions where reconnects accumulate.

### Remediation

Store `open_price` per ticker in the `PriceCache` — set once when the backend first records a price for that ticker, never overwritten:

**Step 1 — Add `open_price` to `PriceCache`:**

```python
class PriceCache:
    def __init__(self) -> None:
        self._prices: dict[str, PriceUpdate] = {}
        self._open_prices: dict[str, float] = {}   # set once, never changed
        self._lock = Lock()
        self._version = 0

    def update(self, ticker: str, price: float, timestamp=None) -> PriceUpdate:
        with self._lock:
            ts = timestamp or time.time()
            prev = self._prices.get(ticker)
            previous_price = prev.price if prev else price
            if ticker not in self._open_prices:
                self._open_prices[ticker] = round(price, 2)   # first-seen = open
            update = PriceUpdate(ticker=ticker, price=round(price, 2),
                                 previous_price=round(previous_price, 2), timestamp=ts)
            self._prices[ticker] = update
            self._version += 1
            return update

    def get_open_price(self, ticker: str) -> float | None:
        with self._lock:
            return self._open_prices.get(ticker)

    def remove(self, ticker: str) -> None:
        with self._lock:
            self._prices.pop(ticker, None)
            self._open_prices.pop(ticker, None)   # also clear open price
```

**Step 2 — Use it in `_generate_events`:**

```python
async def _generate_events(price_cache: PriceCache, request: Request, interval=0.5):
    yield "retry: 1000\n\n"
    # No more per-connection open_prices dict
    ...
    for ticker, update in prices.items():
        entry = update.to_dict()
        entry["open_price"] = price_cache.get_open_price(ticker) or update.price
        data[ticker] = entry
```

This ensures `open_price` is stable across reconnects and matches the spec ("price at backend startup" is equivalent to "first price seen by the backend for that ticker").

---

## Non-Critical Observations (Not Requiring Immediate Fix)

- **`cache.py` line 64** — `version` property reads `self._version` without acquiring `self._lock`. The class uses `threading.Lock` throughout, making this inconsistent. Not a current runtime bug (asyncio is single-threaded and the simulator/SSE run on the same event loop), but it violates the "thread-safe" contract documented on the class.

- **`massive_client.py`** — No exponential backoff on poll failures. A 429 rate-limit response causes a logged error then an immediate retry at the next fixed interval, which may sustain the rate-limit condition. Not critical given the 15-second default interval.

- **`watchlist.py` line 62-63`** — `state.price_cache.remove(ticker)` is called after `state.market_source.remove_ticker(ticker)`, but both `SimulatorDataSource.remove_ticker` and `MassiveDataSource.remove_ticker` already call `self._cache.remove(ticker)`. The duplicate `remove` is idempotent (`dict.pop(..., None)`) so it causes no error, but is dead code.
