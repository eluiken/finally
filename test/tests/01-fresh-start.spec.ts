/**
 * Scenario 1 — Fresh start.
 *
 * On a clean install / fresh DB volume:
 *   - The 10 default tickers appear in the watchlist
 *   - The header shows $10,000.00 cash
 *   - Prices stream in (a watchlist price changes within a few seconds)
 */
import { expect, test } from "@playwright/test";
import {
  apiClient, DEFAULT_TICKERS, openApp, readWatchlistPrice,
  resetState, S, waitForBackendReady,
} from "./helpers";

test.describe("Fresh start", () => {
  test.beforeAll(async ({ baseURL }) => {
    const api = await apiClient(baseURL!);
    await waitForBackendReady(api);
    await resetState(api);
    await api.dispose();
  });

  test("default watchlist, $10k cash, prices streaming", async ({ page }) => {
    await openApp(page);

    // All 10 default tickers visible.
    for (const t of DEFAULT_TICKERS) {
      await expect(page.locator(S.watchlistRow(t))).toBeVisible();
    }

    // Cash balance = $10,000.00 (allow trailing formatting).
    await expect(page.locator(S.cashBalance)).toContainText("10,000");

    // Prices stream: snapshot one ticker, expect it to change.
    const ticker = DEFAULT_TICKERS[0];
    const initial = await readWatchlistPrice(page, ticker);

    await expect.poll(
      async () => readWatchlistPrice(page, ticker),
      { timeout: 20_000, intervals: [500, 750, 1000] },
    ).not.toBe(initial);
  });
});
