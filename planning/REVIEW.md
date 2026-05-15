# Review — Changes Since Last Commit

**Date:** 2026-05-15
**Branch:** main
**Scope:** Uncommitted changes to `README.md`, `planning/PLAN.md`, and three new planning documents (`planning/MASSIVE_API.md`, `planning/MARKET_INTERFACE.md`, `planning/MARKET_SIMULATOR.md`)

---

## Summary

All changes in this diff are documentation-only. No source code was modified. The changes divide into two buckets:

1. **`README.md` and `planning/PLAN.md`** — targeted clarifications and corrections to the project spec
2. **Three new planning docs** — API reference and design documentation for the market data subsystem

No bugs were introduced. No regressions are possible (documentation changes). The notes below flag unclear choices, internal inconsistencies, and one gap that needs resolution before frontend work begins.

---

## `README.md`

### Changes Made

The README was substantially rewritten: better one-line description, a features list, a stack table, an ASCII architecture diagram, and development/testing sections. Overall an improvement in clarity for new readers.

### Issues

**`./scripts/start_mac.sh` referenced but does not exist.**
The Quick Start now includes:
```bash
./scripts/start_mac.sh
```
but `scripts/` does not exist in the repo (confirmed by git status). This will cause immediate confusion for anyone following the README. The Docker run command above it is functional; the script reference should be removed until the `scripts/` directory is built, or marked as "coming soon."

**`.env.example` referenced but does not exist.**
The Quick Start says `cp .env.example .env`, but `.env.example` is absent. This has been a known gap since before this commit but the README change surfaces it more prominently.

**`docker build -t finally .` was removed.**
The previous README included the explicit `docker build` command. The replacement Quick Start jumps straight to `docker run` without building first. A new user with no pre-built image will get a "image not found" error. The build step needs to be present or the start script needs to handle it (per PLAN.md section 11: the start script should build "if not already built or if `--build` flag passed").

**Development section assumes working `app.main:app`.**
```bash
cd backend && uv sync && uv run uvicorn app.main:app --reload
```
`backend/app/main.py` does not exist. A developer following this will get an import error. This is a documentation-reality gap, not a blocker if the reader understands the project is a work in progress, but it should be noted.

---

## `planning/PLAN.md`

### Changes Made

Seven targeted edits:

1. Architecture box now lists both background tasks (market data + portfolio snapshot recorder)
2. SSE streaming section updated: version-based push semantics, added `open_price` field
3. Positions table: added note that rows are deleted when quantity reaches 0
4. Portfolio history endpoint: added `?limit=N` parameter (default 500)
5. Chat messages: "recent conversation history" → "most recent 20 messages from the `chat_messages` table (10 exchanges)"
6. Watchlist panel: session change % formula now explicitly specifies `(price - open_price) / open_price` using `open_price` from the SSE event
7. Charting: changed "Canvas-based charting library preferred (Lightweight Charts or Recharts)" to "Use Lightweight Charts (TradingView) … Recharts is SVG-based and should not be used"

All edits are improvements. Issues below are clarification gaps.

### Issues

**`open_price` is now spec-required in the SSE payload but the existing `PriceUpdate` model does not include it.**
Edit 2 and edit 6 together make `open_price` a hard requirement in the SSE event contract. The current `PriceUpdate.to_dict()` in `backend/app/market/models.py` does not return `open_price`. The `PriceCache` has no mechanism to track the first-seen price per ticker. This is the most important gap to resolve before frontend work begins — the frontend cannot compute session change % without it.

Recommended path: add `open_price: float` to `PriceUpdate` (or derive it in `to_dict()` from a per-ticker first-price store in `PriceCache`). See the prior full review (staged in git) for Option A vs Option B analysis.

**The SSE push semantics update (edit 2) conflicts with the current `stream.py` implementation.**
The spec now reads: "The server does NOT push on a fixed timer independent of data freshness." The current `_generate_events` implementation in `stream.py` does exactly the opposite — it wakes every 500ms unconditionally and then checks the version counter. This means the SSE generator runs 30 unnecessary wakeup cycles per 15-second Massive free-tier interval. The version guard prevents duplicate data from being sent, so there is no data-correctness bug, but it is a spec deviation and a CPU waste. The implementation should be updated (or a comment added explaining the deliberate tradeoff).

**"10 exchanges" is ambiguous.**
Edit 5 says "most recent 20 messages (10 exchanges)." An "exchange" is ambiguous — does it mean 10 user turns (user message + assistant reply = 10 pairs = 20 rows), or 10 total turns? The intended reading is 10 user/assistant pairs = 20 rows, but "exchange" should be replaced with "user/assistant pairs" or "turns" to be unambiguous.

**`?limit=N (default 500)` for `/api/portfolio/history` — 500 snapshots at 30-second intervals = 4.2 hours.**
This is a reasonable default but worth making explicit in the spec: clients that load the P&L chart on page load will receive up to 4.2 hours of data. The spec should note whether the frontend should further downsample for display (e.g., show only the last 100 points by default and allow the user to scroll back). As written, the default is fine for the capstone project scope.

**Portfolio snapshot recorder is now mentioned in two places with slightly different descriptions.**
- Architecture box: "portfolio snapshot recorder (every 30s)"
- Database section (unchanged): "Recorded every 30 seconds by a background task, and immediately after each trade execution"

These are consistent, but the architecture box description omits the "immediately after each trade" trigger. Minor — not a bug.

---

## New Planning Documents

### `planning/MASSIVE_API.md`

Accurate and complete. Correctly documents:
- Base URL, auth method (Bearer token), package name (`massive`)
- Rate limits per tier
- `get_snapshot_all()` as the primary polling endpoint
- Response field mappings (Python snake_case attributes)
- Error handling table
- `asyncio.to_thread()` pattern for the sync client

**One inconsistency with the implemented code:**

The document shows the Massive poller calling `cache.update()` with a `previous_close` parameter:
```python
cache.update(
    ticker=snap.ticker,
    price=snap.last_trade.price,
    previous_close=snap.day.previous_close,   # ← does not exist
    timestamp=snap.last_trade.timestamp,
)
```
`PriceCache.update()` in `cache.py` accepts only `(ticker, price, timestamp)`. The `previous_close` parameter is not accepted and would raise a `TypeError` at runtime. The integration example in section "How FinAlly Uses the API" should match the actual `cache.update()` signature.

**Minor:** The document references `snap.day.previous_close` and `snap.day.change_percent` as Python attribute names. These come from the Massive client's model objects. The actual attribute names depend on the `massive` package's internal model classes — worth verifying against the installed package to ensure the docs stay accurate.

### `planning/MARKET_INTERFACE.md`

Accurate documentation of the implemented interface. The module map, lifecycle example, and `PriceUpdate` model all match the actual code.

**One inconsistency:** The `PriceCache` class description is shown as a sketch with method bodies omitted (correct for a design doc), but the `update()` docstring says "Increments the version counter" while the version counter is also shown as a property. This is fine and consistent with the implementation.

**Missing from the doc:** The `__len__` and `__contains__` dunder methods on `PriceCache` are implemented but not documented. These are minor conveniences, not part of the interface contract, so omitting them from the design doc is acceptable.

**`open_price` gap flows here too:** The SSE payload section in this document shows `to_dict()` output without `open_price`. Once the model is updated, this section needs updating.

### `planning/MARKET_SIMULATOR.md`

Accurate and well-structured. The GBM math explanation (including the Itô correction) is correct. The Cholesky decomposition explanation is accurate. The code examples match the implementation with one note:

**`_add_ticker_internal` batch init optimization is correctly documented.** The archive version called `add_ticker()` in the init loop, triggering a Cholesky rebuild for every ticker. The current implementation uses `_add_ticker_internal` to defer the rebuild — this is correctly noted in the document.

**Minor:** The "Behavior Notes" table says "No historical data — Prices always start from seed values on backend restart." The word "restart" should be "startup" (the simulator resets on process start, not just Docker restart). Minor wording issue.

---

## Action Items (Priority Order)

| Priority | Item | Files affected |
|---|---|---|
| P0 | Add `open_price` to `PriceUpdate` and `PriceCache` | `models.py`, `cache.py`, `stream.py`, `MARKET_INTERFACE.md` |
| P1 | Fix `previous_close` parameter in `MASSIVE_API.md` integration example | `MASSIVE_API.md` |
| P1 | Fix `create_stream_router` module-level router bug (pre-existing, flagged in prior review) | `stream.py` |
| P2 | Remove `./scripts/start_mac.sh` from README until `scripts/` directory is built | `README.md` |
| P2 | Add `docker build -t finally .` back to README Quick Start | `README.md` |
| P3 | Update SSE implementation to match new spec semantics (version-based push, not fixed timer) | `stream.py` |
| P3 | Clarify "10 exchanges" wording in `PLAN.md` | `PLAN.md` |
| P3 | Update `MARKET_INTERFACE.md` SSE payload example once `open_price` is added | `MARKET_INTERFACE.md` |
