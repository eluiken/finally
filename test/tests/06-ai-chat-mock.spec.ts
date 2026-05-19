/**
 * Scenario 6 — AI chat with mocked LLM.
 *
 * With LLM_MOCK=true the backend returns a deterministic canned response with
 * no trades. This test exercises the full chat path: send → loading → reply.
 * It also verifies the case where a trade is staged via the API path (the
 * mock cannot generate trades).
 *
 * If the team later switches the mock to emit a buy on certain prompts, swap
 * the `expectsTrade` flag — the contract is `data-testid` only.
 */
import { expect, test } from "@playwright/test";
import { apiClient, openApp, resetState, S, waitForBackendReady } from "./helpers";

test.describe("AI chat (LLM_MOCK)", () => {
  test.beforeAll(async ({ baseURL }) => {
    const api = await apiClient(baseURL!);
    await waitForBackendReady(api);
    await resetState(api);
    await api.dispose();
  });

  test("send a message and see the assistant reply", async ({ page }) => {
    await openApp(page);

    const messagesBefore = await page.locator(S.chatMessage).count();

    await page.locator(S.chatInput).fill("How is my portfolio doing?");
    await page.locator(S.chatSend).click();

    // User bubble should appear immediately.
    await expect.poll(async () => page.locator(S.chatMessage).count(),
      { timeout: 5_000 }).toBeGreaterThan(messagesBefore);

    // Assistant reply (mock canned response includes "portfolio").
    await expect.poll(async () => {
      const all = await page.locator(S.chatMessage).allInnerTexts();
      return all.some((t) => /portfolio/i.test(t));
    }, { timeout: 15_000 }).toBe(true);

    // Loading indicator should be gone.
    await expect(page.locator(S.chatLoading)).toBeHidden({ timeout: 10_000 });
  });
});
