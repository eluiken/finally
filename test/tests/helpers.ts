/**
 * Shared selectors and small utilities for FinAlly E2E specs.
 *
 * Single source of truth for the frontend contract — if the frontend ships
 * different `data-testid` values, update the `S` map and (most) specs keep
 * working unchanged.
 */
import { APIRequestContext, expect, Locator, Page, request } from "@playwright/test";

export const DEFAULT_TICKERS = [
  "AAPL", "GOOGL", "MSFT", "AMZN", "TSLA",
  "NVDA", "META", "JPM", "V", "NFLX",
] as const;

export const S = {
  // Header
  cashBalance: "[data-testid=cash-balance]",
  portfolioTotal: "[data-testid=portfolio-total]",
  connectionStatus: "[data-testid=connection-status]",

  // Watchlist
  watchlist: "[data-testid=watchlist]",
  watchlistRow: (t: string) => `[data-testid="watchlist-row-${t}"]`,
  watchlistPrice: (t: string) => `[data-testid="watchlist-row-${t}-price"]`,
  watchlistRemove: (t: string) => `[data-testid="watchlist-row-${t}-remove"]`,
  watchlistAddInput: "[data-testid=watchlist-add-input]",
  watchlistAddSubmit: "[data-testid=watchlist-add-submit]",

  // Positions
  positionsTable: "[data-testid=positions-table]",
  positionRow: (t: string) => `[data-testid="position-row-${t}"]`,
  positionQty: (t: string) => `[data-testid="position-row-${t}-quantity"]`,

  // Trade bar
  tradeTicker: "[data-testid=trade-ticker]",
  tradeQty: "[data-testid=trade-quantity]",
  tradeBuy: "[data-testid=trade-buy]",
  tradeSell: "[data-testid=trade-sell]",

  // Viz
  heatmap: "[data-testid=heatmap]",
  heatmapCell: (t: string) => `[data-testid="heatmap-cell-${t}"]`,
  pnlChart: "[data-testid=pnl-chart]",

  // Chat
  chatInput: "[data-testid=chat-input]",
  chatSend: "[data-testid=chat-send]",
  chatMessages: "[data-testid=chat-messages]",
  chatMessage: "[data-testid=chat-message]",
  chatLoading: "[data-testid=chat-loading]",
};

/** Parse a $-formatted currency string into a number ($1,234.50 -> 1234.5). */
export function parseDollars(text: string): number {
  const cleaned = text.replace(/[^0-9.\-]/g, "");
  const n = parseFloat(cleaned);
  if (Number.isNaN(n)) throw new Error(`Could not parse "${text}" as currency`);
  return n;
}

export async function readDollars(locator: Locator): Promise<number> {
  const txt = (await locator.innerText()).trim();
  return parseDollars(txt);
}

/** Build a Playwright APIRequestContext bound to the same baseURL. */
export async function apiClient(baseURL: string): Promise<APIRequestContext> {
  return request.newContext({ baseURL });
}

/** Hit /api/health and the watchlist to make sure the simulator has prices. */
export async function waitForBackendReady(api: APIRequestContext): Promise<void> {
  await expect.poll(async () => (await api.get("/api/health")).status(),
    { timeout: 20_000, intervals: [250, 500, 1000] }).toBe(200);

  await expect.poll(async () => {
    const r = await api.get("/api/watchlist");
    if (!r.ok()) return false;
    const data = await r.json();
    return data.tickers.length > 0 && data.tickers.every((t: any) => t.price !== null);
  }, { timeout: 20_000, intervals: [250, 500, 1000] }).toBe(true);
}

/** Open the app and wait until the SSE stream is reporting "connected". */
export async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  // Watchlist must be visible — confirms the app shell loaded.
  await expect(page.locator(S.watchlist)).toBeVisible({ timeout: 15_000 });
  // SSE connection indicator should turn green.
  await expect.poll(async () => {
    const el = page.locator(S.connectionStatus);
    if (!(await el.isVisible().catch(() => false))) return "missing";
    return (await el.getAttribute("data-state")) ?? "missing";
  }, { timeout: 15_000 }).toBe("connected");
}

/** Capture the numeric price displayed in the watchlist for a ticker. */
export async function readWatchlistPrice(page: Page, ticker: string): Promise<number> {
  return readDollars(page.locator(S.watchlistPrice(ticker)));
}

/** Reset the backend's per-user state (cash/positions/watchlist) via the API. */
export async function resetState(api: APIRequestContext): Promise<void> {
  // Sell every position back to zero so cash returns to baseline.
  const portfolio = await (await api.get("/api/portfolio")).json();
  for (const pos of portfolio.positions ?? []) {
    if (pos.quantity > 0) {
      await api.post("/api/portfolio/trade", {
        data: { ticker: pos.ticker, side: "sell", quantity: pos.quantity },
      });
    }
  }
  // Reset watchlist to defaults.
  const wl = await (await api.get("/api/watchlist")).json();
  const present = new Set<string>((wl.tickers ?? []).map((t: any) => t.ticker));
  for (const t of present) {
    if (!DEFAULT_TICKERS.includes(t as any)) {
      await api.delete(`/api/watchlist/${t}`);
    }
  }
  for (const t of DEFAULT_TICKERS) {
    if (!present.has(t)) {
      await api.post("/api/watchlist", { data: { ticker: t } });
    }
  }
}
