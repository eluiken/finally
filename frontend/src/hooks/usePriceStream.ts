"use client";

import { useEffect, useRef, useState } from "react";
import type { ConnectionStatus, PriceTick, PricesPayload } from "@/types/api";

/**
 * Per-ticker rolling state we accumulate from the SSE stream.
 *
 * `history` is the sparkline source — capped to `HISTORY_CAP` entries
 * (oldest dropped) to keep memory bounded over a long session.
 */
export interface TickerState {
  tick: PriceTick;
  /** Price samples since this connection opened (for the sparkline). */
  history: { t: number; p: number }[];
  /** Monotonic counter — increments every time a new price arrives. */
  rev: number;
}

export type TickerStateMap = Record<string, TickerState>;

const HISTORY_CAP = 240; // ~2 minutes at 500ms cadence; plenty for sparklines

interface UsePriceStreamResult {
  prices: TickerStateMap;
  status: ConnectionStatus;
  /** Last received SSE timestamp, in ms. Useful for staleness detection. */
  lastUpdate: number | null;
}

/**
 * Subscribe to the `/api/stream/prices` SSE stream and accumulate a
 * per-ticker state map suitable for direct rendering.
 *
 * Browser EventSource auto-reconnects on disconnect; we surface that as
 * `status === "reconnecting"`.
 */
export function usePriceStream(url = "/api/stream/prices"): UsePriceStreamResult {
  const [prices, setPrices] = useState<TickerStateMap>({});
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [lastUpdate, setLastUpdate] = useState<number | null>(null);
  const everConnectedRef = useRef(false);

  useEffect(() => {
    // Guard: EventSource is not present in SSR/tests
    if (typeof window === "undefined" || typeof EventSource === "undefined") {
      return;
    }

    let es: EventSource | null = null;
    let closedExternallyCheck: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;

    const open = () => {
      if (cancelled) return;
      es = new EventSource(url);
      // Expose on window so E2E tests can force-close. Harmless in prod.
      (window as unknown as { __sse?: EventSource }).__sse = es;
      bind(es);
      // Watch for external close() calls (EventSource fires no event on
      // programmatic close, so we poll readyState briefly).
      closedExternallyCheck = setInterval(() => {
        if (es && es.readyState === EventSource.CLOSED) {
          setStatus("disconnected");
          if (closedExternallyCheck) clearInterval(closedExternallyCheck);
          closedExternallyCheck = null;
          scheduleReconnect();
        }
      }, 500);
    };

    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (cancelled) return;
        setStatus("reconnecting");
        open();
      }, 1000);
    };

    const bind = (source: EventSource) => {
      source.onopen = () => {
      everConnectedRef.current = true;
      setStatus("connected");
    };

      source.onerror = () => {
      setStatus(everConnectedRef.current ? "reconnecting" : "disconnected");
    };

      source.onmessage = handleMessage;
    };

    const handleMessage = (ev: MessageEvent<string>) => {
      let payload: PricesPayload;
      try {
        payload = JSON.parse(ev.data) as PricesPayload;
      } catch {
        return; // malformed; skip
      }
      const now = Date.now();
      setLastUpdate(now);

      setPrices((prev) => {
        const next: TickerStateMap = { ...prev };
        for (const [ticker, tick] of Object.entries(payload)) {
          const existing = next[ticker];
          const history = existing ? existing.history.slice() : [];
          // Avoid pushing duplicate samples — the server may resend if the
          // version counter ticked but the underlying price was unchanged.
          const last = history[history.length - 1];
          if (!last || last.p !== tick.price) {
            history.push({ t: tick.timestamp * 1000, p: tick.price });
            if (history.length > HISTORY_CAP) {
              history.splice(0, history.length - HISTORY_CAP);
            }
          }
          next[ticker] = {
            tick,
            history,
            rev: (existing?.rev ?? 0) + 1,
          };
        }
        return next;
      });
    };

    open();

    return () => {
      cancelled = true;
      if (closedExternallyCheck) clearInterval(closedExternallyCheck);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (es) es.close();
    };
  }, [url]);

  return { prices, status, lastUpdate };
}
