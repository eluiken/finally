# Market Simulator

Approach and code structure for simulating realistic stock prices when no `MASSIVE_API_KEY` is configured.

The simulator is the **default data source** — users can run FinAlly with no API key and still get a fully working, visually compelling trading terminal.

---

## Overview

The simulator uses **Geometric Brownian Motion (GBM)** to generate realistic stock price paths. GBM is the mathematical model underlying the Black-Scholes option pricing formula. Properties that make it suitable here:

- Prices can never go negative (the update is multiplicative via `exp()`)
- Returns are lognormally distributed, matching empirical stock behavior
- Volatility and drift are directly controllable per ticker
- Correlated moves across tickers are easy to add via Cholesky decomposition

Updates run at 500ms intervals, producing a continuous stream of small price changes that accumulate naturally over time.

---

## GBM Math

At each time step, a stock price evolves as:

```
S(t+dt) = S(t) * exp((mu - sigma²/2) * dt + sigma * sqrt(dt) * Z)
```

Where:

| Symbol | Meaning | Typical value |
|--------|---------|---------------|
| `S(t)` | Current price | varies per ticker |
| `mu` | Annualized drift (expected return) | 0.04–0.08 |
| `sigma` | Annualized volatility | 0.17–0.50 |
| `dt` | Time step as fraction of a trading year | ~8.48e-8 |
| `Z` | Standard normal random variable | drawn each step |

**Why `mu - sigma²/2`**: This is the Itô correction term. GBM models log-returns, not returns directly. The `-sigma²/2` term ensures the expected value of the price is `S(0) * exp(mu * t)` — without it, the geometric mean would drift down due to Jensen's inequality.

### Computing dt

For 500ms updates over a trading year of 252 days × 6.5 hours × 3600 seconds:

```python
TRADING_SECONDS_PER_YEAR = 252 * 6.5 * 3600   # = 5,896,800
DEFAULT_DT = 0.5 / TRADING_SECONDS_PER_YEAR    # ≈ 8.48e-8
```

This tiny `dt` produces sub-cent moves per tick (e.g., AAPL at $190 with sigma=0.22 moves ±$0.004 per tick on average). Moves accumulate realistically over minutes and hours.

---

## Correlated Moves

Real stocks don't move independently. Tech stocks fall together on macro news; bank stocks track interest rates together. The simulator uses **Cholesky decomposition** of a correlation matrix to generate correlated random draws.

### How It Works

1. Build an `n×n` correlation matrix `C` where `C[i,j]` = pairwise correlation between ticker `i` and ticker `j`
2. Compute the lower Cholesky factor: `L = cholesky(C)` where `C = L @ L.T`
3. At each step, draw `n` independent standard normals `Z_independent`
4. Apply the Cholesky factor: `Z_correlated = L @ Z_independent`
5. `Z_correlated[i]` is now a standard normal with the correct cross-correlations

```python
z_independent = np.random.standard_normal(n)
z_correlated = self._cholesky @ z_independent   # shape: (n,)

for i, ticker in enumerate(self._tickers):
    drift = (mu - 0.5 * sigma**2) * self._dt
    diffusion = sigma * math.sqrt(self._dt) * z_correlated[i]
    self._prices[ticker] *= math.exp(drift + diffusion)
```

### Correlation Groups

| Group | Tickers | Intra-group correlation |
|-------|---------|------------------------|
| Tech | AAPL, GOOGL, MSFT, AMZN, META, NVDA, NFLX | 0.6 |
| Finance | JPM, V | 0.5 |
| TSLA (special) | TSLA | 0.3 with everything |
| Cross-sector | any two from different groups | 0.3 |
| Unknown tickers | dynamically added | 0.3 with all others |

TSLA is technically a tech stock but it behaves independently — driven by Elon news, delivery numbers, and energy sector sentiment rather than pure tech macro factors.

### Why Cholesky Must Be Rebuilt on Add/Remove

The correlation matrix is `n×n` and changes shape when tickers are added or removed. `_rebuild_cholesky()` is called after every add or remove. This is O(n²) but with n < 50 tickers it's negligible.

During batch initialization, `GBMSimulator.__init__` uses a separate `_add_ticker_internal()` path that skips the Cholesky rebuild until all tickers have been added — rebuilding once at the end.

---

## Random Events

Every step, each ticker has a small probability of a "random event" — a sudden 2-5% price shock in either direction. This adds drama and keeps the dashboard visually interesting.

```python
EVENT_PROBABILITY = 0.001   # 0.1% per tick per ticker

if random.random() < self._event_prob:
    shock_magnitude = random.uniform(0.02, 0.05)
    shock_sign = random.choice([-1, 1])
    self._prices[ticker] *= 1 + shock_magnitude * shock_sign
```

**Expected frequency**: With 10 tickers at 2 ticks/second, each ticker has one event per 500 seconds on average. With 10 tickers, the dashboard sees a notable event somewhere roughly every 50 seconds — enough to keep it interesting without being distracting.

---

## Seed Prices and Per-Ticker Parameters

Located in `backend/app/market/seed_prices.py`:

```python
# Realistic starting prices for the default watchlist
SEED_PRICES: dict[str, float] = {
    "AAPL":  190.00,
    "GOOGL": 175.00,
    "MSFT":  420.00,
    "AMZN":  185.00,
    "TSLA":  250.00,
    "NVDA":  800.00,
    "META":  500.00,
    "JPM":   195.00,
    "V":     280.00,
    "NFLX":  600.00,
}

# Per-ticker GBM parameters (annualized)
TICKER_PARAMS: dict[str, dict[str, float]] = {
    "AAPL":  {"sigma": 0.22, "mu": 0.05},
    "GOOGL": {"sigma": 0.25, "mu": 0.05},
    "MSFT":  {"sigma": 0.20, "mu": 0.05},
    "AMZN":  {"sigma": 0.28, "mu": 0.05},
    "TSLA":  {"sigma": 0.50, "mu": 0.03},   # High volatility
    "NVDA":  {"sigma": 0.40, "mu": 0.08},   # High vol, strong positive drift
    "META":  {"sigma": 0.30, "mu": 0.05},
    "JPM":   {"sigma": 0.18, "mu": 0.04},   # Low vol (bank)
    "V":     {"sigma": 0.17, "mu": 0.04},   # Low vol (payments)
    "NFLX":  {"sigma": 0.35, "mu": 0.05},
}

# Default for tickers not in the list (dynamically added)
DEFAULT_PARAMS: dict[str, float] = {"sigma": 0.25, "mu": 0.05}

# Correlation structure
CORRELATION_GROUPS: dict[str, set[str]] = {
    "tech":    {"AAPL", "GOOGL", "MSFT", "AMZN", "META", "NVDA", "NFLX"},
    "finance": {"JPM", "V"},
}
INTRA_TECH_CORR    = 0.6
INTRA_FINANCE_CORR = 0.5
CROSS_GROUP_CORR   = 0.3
TSLA_CORR          = 0.3
```

Tickers added dynamically (not in `SEED_PRICES`) start at a random price between $50 and $300.

---

## GBMSimulator Class

Located at `backend/app/market/simulator.py`:

```python
class GBMSimulator:
    """Geometric Brownian Motion simulator for correlated stock prices.

    This is the pure simulation engine. It knows nothing about asyncio,
    caches, or FastAPI — it just generates prices when step() is called.
    """

    TRADING_SECONDS_PER_YEAR = 252 * 6.5 * 3600   # 5,896,800
    DEFAULT_DT = 0.5 / TRADING_SECONDS_PER_YEAR    # ~8.48e-8

    def __init__(
        self,
        tickers: list[str],
        dt: float = DEFAULT_DT,
        event_probability: float = 0.001,
    ) -> None:
        self._dt = dt
        self._event_prob = event_probability
        self._tickers: list[str] = []
        self._prices: dict[str, float] = {}
        self._params: dict[str, dict[str, float]] = {}
        self._cholesky: np.ndarray | None = None

        # Batch initialization: add all tickers, rebuild Cholesky once at the end
        for ticker in tickers:
            self._add_ticker_internal(ticker)
        self._rebuild_cholesky()

    def step(self) -> dict[str, float]:
        """Advance all tickers by one time step. Returns {ticker: new_price}.

        Hot path — called every 500ms. Must stay fast.
        """
        n = len(self._tickers)
        if n == 0:
            return {}

        z_independent = np.random.standard_normal(n)
        z_correlated = self._cholesky @ z_independent if self._cholesky is not None else z_independent

        result: dict[str, float] = {}
        for i, ticker in enumerate(self._tickers):
            params = self._params[ticker]
            drift = (params["mu"] - 0.5 * params["sigma"]**2) * self._dt
            diffusion = params["sigma"] * math.sqrt(self._dt) * z_correlated[i]
            self._prices[ticker] *= math.exp(drift + diffusion)

            if random.random() < self._event_prob:
                shock = random.uniform(0.02, 0.05) * random.choice([-1, 1])
                self._prices[ticker] *= 1 + shock

            result[ticker] = round(self._prices[ticker], 2)

        return result

    def add_ticker(self, ticker: str) -> None:
        """Add a ticker (public). Rebuilds Cholesky."""
        if ticker in self._prices:
            return
        self._add_ticker_internal(ticker)
        self._rebuild_cholesky()

    def remove_ticker(self, ticker: str) -> None:
        """Remove a ticker. Rebuilds Cholesky."""
        if ticker not in self._prices:
            return
        self._tickers.remove(ticker)
        del self._prices[ticker]
        del self._params[ticker]
        self._rebuild_cholesky()

    def get_price(self, ticker: str) -> float | None:
        return self._prices.get(ticker)

    def get_tickers(self) -> list[str]:
        return list(self._tickers)

    def _add_ticker_internal(self, ticker: str) -> None:
        """Add without rebuilding Cholesky — used for batch init."""
        self._tickers.append(ticker)
        self._prices[ticker] = SEED_PRICES.get(ticker, random.uniform(50.0, 300.0))
        self._params[ticker] = TICKER_PARAMS.get(ticker, dict(DEFAULT_PARAMS))

    def _rebuild_cholesky(self) -> None:
        n = len(self._tickers)
        if n <= 1:
            self._cholesky = None
            return
        corr = np.eye(n)
        for i in range(n):
            for j in range(i + 1, n):
                rho = self._pairwise_correlation(self._tickers[i], self._tickers[j])
                corr[i, j] = rho
                corr[j, i] = rho
        self._cholesky = np.linalg.cholesky(corr)

    @staticmethod
    def _pairwise_correlation(t1: str, t2: str) -> float:
        if t1 == "TSLA" or t2 == "TSLA":
            return TSLA_CORR
        if t1 in CORRELATION_GROUPS["tech"] and t2 in CORRELATION_GROUPS["tech"]:
            return INTRA_TECH_CORR
        if t1 in CORRELATION_GROUPS["finance"] and t2 in CORRELATION_GROUPS["finance"]:
            return INTRA_FINANCE_CORR
        return CROSS_GROUP_CORR
```

---

## SimulatorDataSource Class

`SimulatorDataSource` adapts `GBMSimulator` to the `MarketDataSource` interface — it wraps the synchronous `step()` call in an asyncio task loop.

```python
class SimulatorDataSource(MarketDataSource):
    """MarketDataSource backed by GBMSimulator.

    Runs a background asyncio task that calls GBMSimulator.step() every
    update_interval seconds and writes results to the PriceCache.
    """

    def __init__(
        self,
        price_cache: PriceCache,
        update_interval: float = 0.5,
        event_probability: float = 0.001,
    ) -> None:
        self._cache = price_cache
        self._interval = update_interval
        self._event_prob = event_probability
        self._sim: GBMSimulator | None = None
        self._task: asyncio.Task | None = None

    async def start(self, tickers: list[str]) -> None:
        self._sim = GBMSimulator(tickers=tickers, event_probability=self._event_prob)
        # Seed the cache immediately so SSE has data on first connection
        for ticker in tickers:
            price = self._sim.get_price(ticker)
            if price is not None:
                self._cache.update(ticker=ticker, price=price)
        self._task = asyncio.create_task(self._run_loop(), name="simulator-loop")

    async def _run_loop(self) -> None:
        while True:
            try:
                if self._sim:
                    prices = self._sim.step()
                    for ticker, price in prices.items():
                        self._cache.update(ticker=ticker, price=price)
            except Exception:
                logger.exception("Simulator step failed")
            await asyncio.sleep(self._interval)

    async def add_ticker(self, ticker: str) -> None:
        if self._sim:
            self._sim.add_ticker(ticker)
            price = self._sim.get_price(ticker)
            if price is not None:
                self._cache.update(ticker=ticker, price=price)   # Seed immediately

    async def remove_ticker(self, ticker: str) -> None:
        if self._sim:
            self._sim.remove_ticker(ticker)
        self._cache.remove(ticker)

    def get_tickers(self) -> list[str]:
        return self._sim.get_tickers() if self._sim else []
```

---

## File Structure

```
backend/app/market/
├── simulator.py      # GBMSimulator + SimulatorDataSource
└── seed_prices.py    # SEED_PRICES, TICKER_PARAMS, DEFAULT_PARAMS, correlation constants
```

`seed_prices.py` contains only constants. `simulator.py` contains all behavior.

---

## Behavior Notes

| Property | Details |
|----------|---------|
| **Prices stay positive** | GBM is multiplicative via `exp()` — can never reach zero or go negative |
| **Sub-cent moves** | Tiny `dt` (~8.5e-8) means per-tick moves are fractions of a cent; realistic accumulation over minutes |
| **TSLA intraday range** | With `sigma=0.50`, a simulated trading day produces roughly the correct intraday range |
| **Correlation validity** | The correlation matrix is symmetric positive semi-definite by construction; Cholesky decomposition is always valid for valid correlation matrices |
| **Random events** | ~0.1% per tick per ticker → ~1 event per ticker per ~8 minutes; ~1 event across 10 tickers every ~50 seconds |
| **Dynamic add performance** | Cholesky rebuild is O(n²); with n < 50 this is sub-millisecond |
| **No market hours** | Simulator runs 24/7 — no open/close awareness |
| **No historical data** | Prices always start from seed values on backend startup; no persistence |
