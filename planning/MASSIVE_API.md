# Massive API Reference (formerly Polygon.io)

Reference documentation for the Massive (formerly Polygon.io) REST API as used in FinAlly.

---

## Overview

Massive.com rebranded from Polygon.io on October 30, 2025. All existing API keys and integrations continue to work without modification.

| | |
|---|---|
| **Base URL** | `https://api.massive.com` (`https://api.polygon.io` still works) |
| **Python package** | `massive` (renamed from `polygon-api-client`) |
| **Installation** | `pip install -U massive` or `uv add massive` |
| **Min Python version** | 3.9+ |
| **Auth** | API key passed to `RESTClient(api_key=...)` or via env var |
| **Auth header** | `Authorization: Bearer <API_KEY>` (handled automatically by the client) |

---

## Rate Limits

| Tier | Monthly price | Limit | Recommended poll interval |
|------|--------------|-------|--------------------------|
| Free | $0 | 5 requests/minute | 15s |
| Starter | $29/mo | Unlimited | 5–10s |
| Developer | $79/mo | Unlimited (real-time data) | 2–5s |
| Advanced | $199/mo | Unlimited | 2s |
| Business | Custom | Unlimited | 1s |

The free tier provides **15-minute delayed data**. Developer and above provide real-time data.

When the rate limit is exceeded the API returns HTTP 429. The client does not retry automatically on 429 — callers should back off.

---

## Client Initialization

```python
from massive import RESTClient

# Reads MASSIVE_API_KEY from environment automatically if present
client = RESTClient()

# Or pass the key explicitly
client = RESTClient(api_key="your_key_here")
```

The `RESTClient` is **synchronous**. In async code, wrap calls with `asyncio.to_thread()` to avoid blocking the event loop (see the FinAlly implementation in `backend/app/market/massive_client.py`).

---

## Endpoints Used in FinAlly

### 1. Full Market Snapshot (Primary Endpoint)

Gets current price and market data for a set of tickers in **one API call**. This is the only endpoint FinAlly uses for routine price polling.

**REST**: `GET /v2/snapshot/locale/us/markets/stocks/tickers?tickers=AAPL,GOOGL,MSFT`

**Python client**:
```python
from massive import RESTClient
from massive.rest.models import SnapshotMarketType

client = RESTClient(api_key="your_key")

# Fetch snapshots for specific tickers — single API call
snapshots = client.get_snapshot_all(
    market_type=SnapshotMarketType.STOCKS,
    tickers=["AAPL", "GOOGL", "MSFT", "AMZN", "TSLA"],
)

for snap in snapshots:
    price = snap.last_trade.price
    timestamp_s = snap.last_trade.timestamp / 1000.0  # API returns ms
    print(f"{snap.ticker}: ${price:.2f}  (updated {timestamp_s})")
    print(f"  Day OHLC: O={snap.day.open} H={snap.day.high} L={snap.day.low} C={snap.day.close}")
    print(f"  Day volume: {snap.day.volume:,}")
    print(f"  Prev close: {snap.day.previous_close}")
```

**Query parameters**:

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `tickers` | string | No | Comma-separated list of tickers. Empty = all US stocks |
| `include_otc` | boolean | No | Include OTC securities (default: false) |

**Response structure** (per ticker in the `tickers` array):

```json
{
  "ticker": "AAPL",
  "updated": 1605195918306274000,
  "day": {
    "o": 119.62,
    "h": 120.53,
    "l": 118.81,
    "c": 120.42,
    "v": 28727868,
    "vw": 119.725,
    "previous_close": 119.49,
    "change": 0.98,
    "change_percent": 0.82
  },
  "lastTrade": {
    "p": 120.47,
    "s": 236,
    "t": 1605195918306274000,
    "x": 10,
    "c": [14, 41]
  },
  "lastQuote": {
    "P": 120.47,
    "S": 4,
    "p": 120.46,
    "s": 8,
    "t": 1605195918507251700
  },
  "min": {
    "o": 120.435,
    "h": 120.468,
    "l": 120.37,
    "c": 120.4201,
    "v": 270796,
    "av": 28724441,
    "t": 1684428720000
  },
  "prevDay": {
    "o": 117.19,
    "h": 119.63,
    "l": 116.44,
    "c": 119.49,
    "v": 110597265,
    "vw": 118.4998
  },
  "todaysChange": 0.98,
  "todaysChangePerc": 0.82
}
```

**Python client field access** (camelCase becomes snake_case via the client model):

| Field | Python attribute | Description |
|-------|-----------------|-------------|
| `lastTrade.p` | `snap.last_trade.price` | Most recent trade price |
| `lastTrade.t` | `snap.last_trade.timestamp` | Unix milliseconds |
| `day.previous_close` | `snap.day.previous_close` | Previous session close |
| `day.change_percent` | `snap.day.change_percent` | Day % change |
| `ticker` | `snap.ticker` | Ticker symbol |

**Plan access**: Starter and above. Free tier provides same structure with 15-minute delay.

---

### 2. Single Ticker Snapshot

More detailed view for one ticker. Used if a detail endpoint is added in the future; not used in the current polling loop.

**REST**: `GET /v2/snapshot/locale/us/markets/stocks/tickers/{stocksTicker}`

**Python client**:
```python
snap = client.get_snapshot_ticker(
    market_type=SnapshotMarketType.STOCKS,
    ticker="AAPL",
)

print(f"Price: ${snap.last_trade.price}")
print(f"Bid: ${snap.last_quote.bid_price}  Ask: ${snap.last_quote.ask_price}")
print(f"Day range: ${snap.day.low} – ${snap.day.high}")
```

---

### 3. Previous Close Bar

Previous trading day's OHLCV. Useful for seeding open prices at startup.

**REST**: `GET /v2/aggs/ticker/{ticker}/prev`

**Python client**:
```python
for agg in client.get_previous_close_agg(ticker="AAPL"):
    print(f"Previous close: ${agg.close}")
    print(f"Previous OHLCV: O={agg.open} H={agg.high} L={agg.low} C={agg.close} V={agg.volume}")
```

**Response** (via REST):
```json
{
  "ticker": "AAPL",
  "resultsCount": 1,
  "results": [
    {
      "o": 150.00,
      "h": 155.00,
      "l": 149.00,
      "c": 154.50,
      "v": 1000000,
      "vw": 152.00,
      "t": 1672531200000
    }
  ]
}
```

---

### 4. Historical Aggregates (OHLCV Bars)

Historical OHLCV bars for a date range and timespan. Not used in the current implementation, but available for historical chart views if added later.

**REST**: `GET /v2/aggs/ticker/{ticker}/range/{multiplier}/{timespan}/{from}/{to}`

**Python client**:
```python
aggs = []
for a in client.list_aggs(
    ticker="AAPL",
    multiplier=1,
    timespan="day",          # "minute", "hour", "day", "week", "month", "quarter", "year"
    from_="2024-01-01",
    to="2024-01-31",
    limit=50000,             # Max per request; client auto-paginates
):
    aggs.append(a)

for a in aggs:
    print(f"{a.timestamp}  O={a.open}  H={a.high}  L={a.low}  C={a.close}  V={a.volume}")
```

---

### 5. Last Trade / Last Quote

Individual endpoints for the most recent trade or NBBO quote for a single ticker. More API calls than snapshot; not used in the polling loop.

**REST**:
- `GET /v2/last/trade/{stocksTicker}` — most recent trade
- `GET /v2/last/nbbo/{stocksTicker}` — most recent NBBO quote

**Python client**:
```python
# Last trade
trade = client.get_last_trade(ticker="AAPL")
print(f"Last trade: ${trade.price} × {trade.size} shares")

# Last NBBO quote
quote = client.get_last_quote(ticker="AAPL")
print(f"Bid: ${quote.bid_price} × {quote.bid_size}")
print(f"Ask: ${quote.ask_price} × {quote.ask_size}")
```

**Last trade response** (raw JSON):
```json
{
  "request_id": "f05562305bd26ced64b98ed68b3c5d96",
  "results": {
    "T": "AAPL",
    "p": 129.85,
    "s": 25,
    "t": 1617901342969834000,
    "x": 4,
    "c": [37]
  },
  "status": "OK"
}
```

---

## How FinAlly Uses the API

The `MassiveDataSource` in `backend/app/market/massive_client.py` runs a background asyncio task:

1. Collects all tickers currently on the watchlist
2. Calls `client.get_snapshot_all(market_type=..., tickers=[...])` — **one API call for all tickers**
3. For each snapshot, extracts `snap.last_trade.price` and `snap.last_trade.timestamp`
4. Writes to the shared in-memory `PriceCache`
5. Sleeps for the configured poll interval, then repeats

```python
import asyncio
from massive import RESTClient
from massive.rest.models import SnapshotMarketType

async def poll_once(client: RESTClient, tickers: list[str], cache) -> None:
    """One poll cycle — runs in thread to avoid blocking event loop."""
    snapshots = await asyncio.to_thread(
        client.get_snapshot_all,
        market_type=SnapshotMarketType.STOCKS,
        tickers=tickers,
    )
    for snap in snapshots:
        cache.update(
            ticker=snap.ticker,
            price=snap.last_trade.price,
            timestamp=snap.last_trade.timestamp / 1000.0,  # ms → seconds
        )
```

**Why one call for all tickers**: On the free tier (5 req/min), batching all tickers into a single snapshot call is essential. With 10 tickers, polling each individually would exhaust the rate limit in two seconds.

---

## Error Handling

| HTTP code | Meaning | FinAlly behavior |
|-----------|---------|-----------------|
| 401 | Invalid API key | Log error, continue polling (stale cache) |
| 403 | Plan doesn't include endpoint | Log error, continue |
| 429 | Rate limit exceeded | Log error, next poll attempt after interval |
| 5xx | Server error | Log error, retry on next interval |

The `MassiveDataSource` catches all exceptions in the poll loop and logs them without re-raising, so a failed poll doesn't crash the application — it just means the price cache isn't updated that cycle.

---

## Notes

- **Timestamps** from the API are Unix milliseconds. Divide by 1000 to get Unix seconds (used internally in `PriceCache`).
- **Market hours**: During market closed hours, `last_trade.price` is the last traded price from the session. After-hours trades may be included depending on plan.
- **`day` object**: Resets at market open. During pre-market, values reflect the previous session.
- **OTC stocks**: Excluded by default. Set `include_otc=True` to include them.
- **Pagination**: The `list_aggs` and `list_trades` methods auto-paginate. `get_snapshot_all` returns all requested tickers in a single response (no pagination).
