# FinAlly Frontend

Next.js 15 + TypeScript trading workstation UI for the FinAlly AI Trading
Workstation. Builds as a static export consumed by the FastAPI backend.

## Setup

```bash
cd frontend
npm install
```

## Develop

```bash
# Frontend dev server on :3000, proxies /api/* to backend on :8000
npm run dev

# In a separate terminal, run the backend
cd ../backend
uv run uvicorn app.main:app --reload --port 8000
```

## Build (static export)

```bash
npm run build
# Output: frontend/out/  — copy into backend/static/ in the Dockerfile
```

The Next.js config sets `output: "export"` and `trailingSlash: true` so the
output is a tree of static files FastAPI can serve as-is.

## Test

```bash
npm test          # vitest run
npm run test:watch
```

Tests cover:

- `useFlash` — direction detection + auto-clear
- `PriceCell` — animation class wiring
- `Watchlist` — render, session %, click-to-select, add/remove
- `PositionsTable` — render, empty state, P&L color, click-to-select
- `ChatPanel` — render, send/reply, loading shimmer, inline trade actions
- `treemap` — squarified layout: area, proportionality, filtering
- `format` — number/USD/percent formatters

## Architecture

```
src/
  app/
    layout.tsx       Root layout + global fonts
    page.tsx         Workstation grid (watchlist | main | chat)
    globals.css      Tailwind + custom CSS (panels, flash anims)
  components/
    Header.tsx          Portfolio total, cash, connection dot
    Watchlist.tsx       Live grid with sparklines + flash
    MainChart.tsx       Lightweight Charts price view
    PnLChart.tsx        Lightweight Charts equity curve
    HeatmapTreemap.tsx  SVG squarified treemap
    PositionsTable.tsx  Tabular open positions
    TradeBar.tsx        Market-order ticket
    ChatPanel.tsx       AI sidebar with action confirmations
    PriceCell.tsx       Reusable flashing price label
    Sparkline.tsx       Inline SVG sparkline
  hooks/
    usePriceStream.ts   SSE → per-ticker state map
    usePortfolio.ts     Polled portfolio + history, overlaid with live ticks
    useFlash.ts         Direction-of-change pulse
  lib/
    api.ts              Typed fetch wrappers
    format.ts           USD/percent/qty formatters
    treemap.ts          Squarified layout algorithm
  types/
    api.ts              Response shapes matching backend/app/api/*.py
```

## API contract

All shapes live in `src/types/api.ts` and are kept in lockstep with
`backend/app/api/*.py`. The relevant endpoints:

| Path | Method | Type |
|---|---|---|
| `/api/stream/prices` | GET (SSE) | `Record<ticker, PriceTick>` payload per event |
| `/api/portfolio` | GET | `PortfolioResponse` |
| `/api/portfolio/trade` | POST | `TradeRequest` → `TradeResult` |
| `/api/portfolio/history` | GET | `PortfolioHistoryResponse` |
| `/api/watchlist` | GET / POST | `WatchlistResponse` / `{ticker, added}` |
| `/api/watchlist/:ticker` | DELETE | `{ticker, removed}` |
| `/api/chat` | POST | `ChatRequestBody` → `ChatResponse` |

## Design notes

- Three-font stack: **Fraunces** (display serif, hero numerics),
  **Geist** (chrome / labels), **JetBrains Mono** (all tabular numerics).
- Color system in `tailwind.config.ts`: `bg.*` (sunken/panel/raised/hover),
  `chrome.*` (borders/text), `up`/`down`/`flat`, and the three brand accents.
- Price flashes are pure CSS keyframes (`flashUp`/`flashDown`) driven by the
  `useFlash` hook. No JS-driven animation loop.
- Sparklines are inline SVG (cheap to rerender at SSE cadence).
- Lightweight Charts is the canvas charting engine for both main price and
  equity curve. Recharts is **not** used (per `PLAN.md` §10).
