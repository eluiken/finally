# FinAlly E2E Test Suite

End-to-end Playwright tests for the FinAlly AI Trading Workstation.

These tests exercise the full system (FastAPI backend, SSE streaming, SQLite,
Next.js static frontend) running inside the production-style Docker image,
driven by a headless Chromium browser in a separate Playwright container.

LLM calls are always mocked via `LLM_MOCK=true` for determinism and speed.

## Layout

```
test/
├── docker-compose.test.yml   # App container + Playwright container
├── Dockerfile.playwright     # Lightweight image with the test runner
├── package.json              # Playwright + TypeScript deps
├── playwright.config.ts      # Targets http://app:8000 inside compose
├── tsconfig.json
├── tests/
│   ├── 01-fresh-start.spec.ts
│   ├── 02-watchlist.spec.ts
│   ├── 03-buy-shares.spec.ts
│   ├── 04-sell-shares.spec.ts
│   ├── 05-portfolio-viz.spec.ts
│   ├── 06-ai-chat-mock.spec.ts
│   ├── 07-sse-resilience.spec.ts
│   └── helpers.ts
└── fixtures/                 # Reserved for any captured payloads/snapshots
```

## Running

From the repo root:

```bash
# Build the app image first (one-time, or rebuild after changes)
docker build -t finally-app:test .

# Run the test suite (builds the Playwright image and runs tests)
docker compose -f test/docker-compose.test.yml up \
  --build --abort-on-container-exit --exit-code-from playwright
```

Reports land in `test/playwright-report/` (mounted out of the container).

## Running a single test locally (no Docker)

Useful while developing tests. Requires Node 20 and a running FinAlly app on
`http://localhost:8000` (with `LLM_MOCK=true`).

```bash
cd test
npm install
npx playwright install --with-deps chromium
BASE_URL=http://localhost:8000 npx playwright test tests/01-fresh-start.spec.ts
```

## Scenarios covered (see PLAN.md §12)

1. Fresh start (default watchlist, $10k cash, prices streaming)
2. Add and remove a watchlist ticker
3. Buy shares (cash decreases, position appears)
4. Sell shares (cash increases, position updates/disappears)
5. Portfolio visualization (heatmap colors, P&L chart data)
6. AI chat with mocked LLM (send message, see response inline)
7. SSE resilience (disconnect, status dot updates, reconnects)

## Frontend selector contract

These tests rely on stable `data-testid` attributes in the frontend. The full
contract lives in `tests/helpers.ts` (the `S` selector map). If the frontend
team ships different attributes, update `helpers.ts` in one place — every spec
references it.

Required test IDs:

| Test ID                       | Element                                    |
| ----------------------------- | ------------------------------------------ |
| `cash-balance`                | Header cash display ("$10,000.00")         |
| `portfolio-total`             | Header total portfolio value               |
| `connection-status`           | SSE connection dot (`data-state` attr)     |
| `watchlist`                   | Watchlist container                        |
| `watchlist-row-<TICKER>`      | One row per ticker (e.g. `watchlist-row-AAPL`) |
| `watchlist-row-<TICKER>-price`| The price cell within a row                |
| `watchlist-row-<TICKER>-remove`| Remove-from-watchlist button per row      |
| `watchlist-add-input`         | Input for new ticker                       |
| `watchlist-add-submit`        | Submit button                              |
| `positions-table`             | Positions table container                  |
| `position-row-<TICKER>`       | One row per held position                  |
| `position-row-<TICKER>-quantity` | Quantity cell                           |
| `trade-ticker`                | Trade bar ticker input                     |
| `trade-quantity`              | Trade bar quantity input                   |
| `trade-buy`                   | Buy button                                 |
| `trade-sell`                  | Sell button                                |
| `heatmap`                     | Portfolio heatmap container                |
| `heatmap-cell-<TICKER>`       | A heatmap rectangle for a position         |
| `pnl-chart`                   | P&L line chart container                   |
| `chat-input`                  | Chat textarea                              |
| `chat-send`                   | Chat send button                           |
| `chat-messages`               | Chat message list container                |
| `chat-message`                | An individual chat bubble                  |
| `chat-loading`                | Visible while LLM call is pending          |
