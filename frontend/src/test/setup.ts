import "@testing-library/jest-dom/vitest";
import { afterEach, vi } from "vitest";
import { cleanup } from "@testing-library/react";

// jsdom doesn't implement ResizeObserver; treemap relies on it.
class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
// @ts-expect-error — assigning to global
globalThis.ResizeObserver = ResizeObserverMock;

// EventSource is not implemented in jsdom. Tests that need it stub a fake.
if (!("EventSource" in globalThis)) {
  class FakeEventSource {
    onmessage: ((ev: MessageEvent) => void) | null = null;
    onopen: ((ev: Event) => void) | null = null;
    onerror: ((ev: Event) => void) | null = null;
    constructor(public url: string) {}
    close() {}
  }
  // @ts-expect-error — assigning to global
  globalThis.EventSource = FakeEventSource;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
