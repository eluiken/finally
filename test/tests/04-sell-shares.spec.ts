/**
 * Scenario 4 — Sell shares.
 *
 * Pre-seeds a position via the API, then sells a partial quantity through the
 * UI and confirms the quantity decreased. A full sell removes the row.
 */
import { expect, test } from "@playwright/test";
import {
  apiClient, openApp, readDollars, resetState, S, waitForBackendReady,
} from "./helpers";

const TICKER = "MSFT";

test.describe("Sell shares", () => {
  test.beforeAll(async ({ baseURL }) => {
    const api = await apiClient(baseURL!);
    await waitForBackendReady(api);
    await resetState(api);
    // Seed a 4-share position via the API.
    const r = await api.post("/api/portfolio/trade", {
      data: { ticker: TICKER, side: "buy", quantity: 4 },
    });
    expect(r.status(), `seed buy failed: ${await r.text()}`).toBeLessThan(300);
    await api.dispose();
  });

  test("partial sell decreases quantity; full sell removes the row", async ({ page }) => {
    await openApp(page);

    await expect(page.locator(S.positionRow(TICKER))).toBeVisible({ timeout: 10_000 });
    const cashBefore = await readDollars(page.locator(S.cashBalance));

    // Sell 1 share.
    await page.locator(S.tradeTicker).fill(TICKER);
    await page.locator(S.tradeQty).fill("1");
    await page.locator(S.tradeSell).click();

    // Cash should rise.
    await expect.poll(async () => readDollars(page.locator(S.cashBalance)),
      { timeout: 10_000 }).toBeGreaterThan(cashBefore);

    // Quantity should now show 3.
    await expect(page.locator(S.positionQty(TICKER))).toContainText(/3(\.0+)?/, { timeout: 10_000 });

    // Sell the remaining 3 — row should disappear.
    await page.locator(S.tradeTicker).fill(TICKER);
    await page.locator(S.tradeQty).fill("3");
    await page.locator(S.tradeSell).click();

    await expect(page.locator(S.positionRow(TICKER))).toHaveCount(0, { timeout: 10_000 });
  });
});
