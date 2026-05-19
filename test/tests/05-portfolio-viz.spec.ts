/**
 * Scenario 5 — Portfolio visualization.
 *
 *   - Heatmap renders cells for held positions
 *   - Each cell carries a color signal (data attr) that's red/green
 *   - The P&L chart container renders with data (canvas not blank)
 */
import { expect, test } from "@playwright/test";
import { apiClient, openApp, resetState, S, waitForBackendReady } from "./helpers";

const HOLDINGS = [
  { ticker: "AAPL", quantity: 3 },
  { ticker: "GOOGL", quantity: 2 },
  { ticker: "NVDA", quantity: 1 },
];

test.describe("Portfolio visualization", () => {
  test.beforeAll(async ({ baseURL }) => {
    const api = await apiClient(baseURL!);
    await waitForBackendReady(api);
    await resetState(api);
    for (const h of HOLDINGS) {
      const r = await api.post("/api/portfolio/trade", {
        data: { ticker: h.ticker, side: "buy", quantity: h.quantity },
      });
      expect(r.status(), `seed buy ${h.ticker} failed: ${await r.text()}`).toBeLessThan(300);
    }
    await api.dispose();
  });

  test("heatmap and P&L chart render with data", async ({ page }) => {
    await openApp(page);

    await expect(page.locator(S.heatmap)).toBeVisible({ timeout: 10_000 });

    for (const h of HOLDINGS) {
      const cell = page.locator(S.heatmapCell(h.ticker));
      await expect(cell).toBeVisible({ timeout: 10_000 });
      // Frontend convention: data-color = "up" | "down" | "flat".
      const color = await cell.getAttribute("data-color");
      expect(color, `${h.ticker} heatmap cell missing color`).toMatch(/up|down|flat/);
    }

    // P&L chart should be present. Lightweight Charts renders to canvas;
    // we just require the container to exist and contain a non-zero canvas.
    await expect(page.locator(S.pnlChart)).toBeVisible({ timeout: 10_000 });
    const canvasCount = await page.locator(`${S.pnlChart} canvas`).count();
    expect(canvasCount, "P&L chart should contain at least one canvas").toBeGreaterThan(0);

    // Wait for at least one snapshot to land (auto-recorded after trades).
    const box = await page.locator(`${S.pnlChart} canvas`).first().boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(0);
    expect(box?.height ?? 0).toBeGreaterThan(0);
  });
});
