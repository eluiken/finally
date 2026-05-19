/**
 * Scenario 3 — Buy shares.
 *
 *   - Cash decreases
 *   - A position row appears
 *   - Heatmap shows a cell for the new position
 */
import { expect, test } from "@playwright/test";
import {
  apiClient, openApp, readDollars, resetState, S, waitForBackendReady,
} from "./helpers";

const TICKER = "AAPL";
const QTY = 5;

test.describe("Buy shares", () => {
  test.beforeAll(async ({ baseURL }) => {
    const api = await apiClient(baseURL!);
    await waitForBackendReady(api);
    await resetState(api);
    await api.dispose();
  });

  test("buys 5 AAPL: cash decreases, position appears, heatmap updates", async ({ page }) => {
    await openApp(page);

    const cashBefore = await readDollars(page.locator(S.cashBalance));
    expect(cashBefore).toBeGreaterThan(0);

    // Pre-condition: no AAPL position.
    await expect(page.locator(S.positionRow(TICKER))).toHaveCount(0);

    await page.locator(S.tradeTicker).fill(TICKER);
    await page.locator(S.tradeQty).fill(String(QTY));
    await page.locator(S.tradeBuy).click();

    // Position row appears.
    await expect(page.locator(S.positionRow(TICKER))).toBeVisible({ timeout: 10_000 });
    await expect(page.locator(S.positionQty(TICKER))).toContainText(/5(\.0+)?/);

    // Cash decreased.
    await expect.poll(async () => readDollars(page.locator(S.cashBalance)),
      { timeout: 10_000 }).toBeLessThan(cashBefore);

    // Heatmap cell exists for the new position.
    await expect(page.locator(S.heatmapCell(TICKER))).toBeVisible({ timeout: 10_000 });
  });
});
