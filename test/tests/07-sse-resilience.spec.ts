/**
 * Scenario 7 — SSE resilience.
 *
 *   - Block /api/stream/prices with a route handler
 *   - Force the existing EventSource to drop (via page.evaluate)
 *   - Observe the connection-status dot transition away from "connected"
 *   - Unblock the route
 *   - Observe the dot return to "connected"
 */
import { expect, test } from "@playwright/test";
import { apiClient, openApp, resetState, S, waitForBackendReady } from "./helpers";

test.describe("SSE resilience", () => {
  test.beforeAll(async ({ baseURL }) => {
    const api = await apiClient(baseURL!);
    await waitForBackendReady(api);
    await resetState(api);
    await api.dispose();
  });

  test("disconnect drops status, reconnect restores it", async ({ page }) => {
    await openApp(page);

    // Block the SSE endpoint and any retries.
    await page.route("**/api/stream/prices", (route) => route.abort("failed"));

    // Force the live connection closed. EventSource exposes no programmatic
    // close from outside, so we close the websocket-like behavior by ditching
    // existing instances. The frontend keeps a single EventSource in a
    // well-known place; the cleanest cross-implementation hack is to fetch
    // the route to trigger the abort handler (which fails) and rely on
    // the network drop. We additionally invoke a window-level hook if the
    // frontend exposes one — many SSE clients do `window.__sse?.close()`.
    await page.evaluate(() => {
      // Best-effort: if the frontend exposes a hook, use it.
      const w = window as unknown as { __sse?: { close?: () => void } };
      w.__sse?.close?.();
    });

    // Status should leave "connected" (becomes "reconnecting" or "disconnected").
    await expect.poll(async () => {
      return (await page.locator(S.connectionStatus).getAttribute("data-state")) ?? "missing";
    }, { timeout: 15_000, intervals: [250, 500, 1000] }).not.toBe("connected");

    // Unblock and wait for recovery.
    await page.unroute("**/api/stream/prices");

    await expect.poll(async () => {
      return (await page.locator(S.connectionStatus).getAttribute("data-state")) ?? "missing";
    }, { timeout: 30_000, intervals: [500, 1000] }).toBe("connected");
  });
});
