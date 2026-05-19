/**
 * Scenario 2 — Watchlist add / remove.
 *
 * Adds a non-default ticker via the UI, confirms a row appears with a price,
 * then removes it and confirms the row is gone.
 */
import { expect, test } from "@playwright/test";
import { apiClient, openApp, resetState, S, waitForBackendReady } from "./helpers";

const NEW_TICKER = "PYPL";

test.describe("Watchlist add and remove", () => {
  test.beforeAll(async ({ baseURL }) => {
    const api = await apiClient(baseURL!);
    await waitForBackendReady(api);
    await resetState(api);
    await api.dispose();
  });

  test("add and remove a ticker", async ({ page }) => {
    await openApp(page);

    // Pre-condition: row not present.
    await expect(page.locator(S.watchlistRow(NEW_TICKER))).toHaveCount(0);

    // Add the ticker.
    await page.locator(S.watchlistAddInput).fill(NEW_TICKER);
    await page.locator(S.watchlistAddSubmit).click();

    // Row appears.
    await expect(page.locator(S.watchlistRow(NEW_TICKER))).toBeVisible({ timeout: 10_000 });

    // It eventually gets a non-empty price.
    await expect.poll(async () => {
      const txt = (await page.locator(S.watchlistPrice(NEW_TICKER)).innerText()).trim();
      return txt.length > 0 && /\d/.test(txt);
    }, { timeout: 15_000, intervals: [500, 1000] }).toBe(true);

    // Remove the ticker.
    await page.locator(S.watchlistRemove(NEW_TICKER)).click();
    await expect(page.locator(S.watchlistRow(NEW_TICKER))).toHaveCount(0, { timeout: 10_000 });
  });
});
