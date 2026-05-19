"use client";

import { fmtSignedUSD, fmtUSD } from "@/lib/format";
import type { ConnectionStatus } from "@/types/api";

interface HeaderProps {
  totalValue: number | null;
  cash: number | null;
  /** Net change since first snapshot we have (used for the colored delta). */
  sessionDelta: number | null;
  sessionDeltaPct: number | null;
  status: ConnectionStatus;
  lastUpdate: number | null;
}

const STATUS_TEXT: Record<ConnectionStatus, string> = {
  connecting: "CONNECTING",
  connected: "LIVE",
  reconnecting: "RECONNECTING",
  disconnected: "OFFLINE",
};

const STATUS_DOT: Record<ConnectionStatus, string> = {
  connecting: "dot-warn",
  connected: "dot-live",
  reconnecting: "dot-warn",
  disconnected: "dot-dead",
};

export function Header({
  totalValue,
  cash,
  sessionDelta,
  sessionDeltaPct,
  status,
  lastUpdate,
}: HeaderProps) {
  const deltaColor =
    sessionDelta == null
      ? "text-flat"
      : sessionDelta > 0
        ? "text-up"
        : sessionDelta < 0
          ? "text-down"
          : "text-flat";

  return (
    <header className="border-b border-chrome-border bg-bg-sunken/80 backdrop-blur-sm">
      <div className="grid grid-cols-12 items-stretch">
        {/* Brand */}
        <div className="col-span-3 flex items-center gap-4 border-r border-chrome-border px-6 py-3">
          <div className="flex h-10 w-10 items-center justify-center border border-brand-yellow/40 bg-brand-yellow/5">
            <span className="font-display text-2xl text-brand-yellow leading-none">F</span>
          </div>
          <div>
            <div className="font-display text-xl tracking-tight text-chrome-bright">
              FinAlly
              <span className="ml-1 text-brand-yellow">.</span>
            </div>
            <div className="label-eyebrow">AI Trading Workstation</div>
          </div>
        </div>

        {/* Portfolio total — the hero metric. Serif numerals on purpose. */}
        <div className="col-span-5 flex items-center justify-between gap-8 border-r border-chrome-border px-6 py-3">
          <div className="flex-1">
            <div className="label-eyebrow mb-1">Portfolio · Total</div>
            <div className="flex items-baseline gap-4">
              <span
                className="font-display text-3xl font-medium tracking-tight text-chrome-bright tabular"
                data-testid="portfolio-total"
              >
                {totalValue != null ? fmtUSD(totalValue, 2) : "—"}
              </span>
              {sessionDelta != null && sessionDeltaPct != null && (
                <span className={`font-mono text-sm ${deltaColor}`}>
                  {fmtSignedUSD(sessionDelta)} · {sessionDeltaPct >= 0 ? "+" : ""}
                  {sessionDeltaPct.toFixed(2)}%
                </span>
              )}
            </div>
          </div>

          <div className="h-12 w-px bg-chrome-border" />

          <div className="flex-1">
            <div className="label-eyebrow mb-1">Cash · Available</div>
            <div className="font-mono text-2xl text-chrome-bright tabular" data-testid="cash-balance">
              {cash != null ? fmtUSD(cash, 2) : "—"}
            </div>
          </div>
        </div>

        {/* Right column: connection + clock */}
        <div className="col-span-4 flex items-center justify-end gap-6 px-6 py-3">
          <div className="flex flex-col items-end">
            <div className="label-eyebrow mb-1">Session</div>
            <ClockBadge lastUpdate={lastUpdate} />
          </div>
          <div className="h-12 w-px bg-chrome-border" />
          <div
            className="flex items-center gap-2.5"
            data-testid="connection-status"
            data-state={status}
          >
            <span
              className={`block h-2.5 w-2.5 rounded-full ${STATUS_DOT[status]}`}
              aria-hidden
            />
            <span className="label-eyebrow !text-chrome-text">{STATUS_TEXT[status]}</span>
          </div>
        </div>
      </div>
    </header>
  );
}

/**
 * Live wall clock + staleness indicator. Re-renders every second; tiny.
 */
function ClockBadge({ lastUpdate }: { lastUpdate: number | null }) {
  // We don't useEffect/setState to tick the clock — every 500ms re-render
  // of the parent header from SSE updates is enough granularity, and adding
  // another interval would be wasteful. Time below is computed at render.
  const now = new Date();
  const wall = now.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const stale = lastUpdate != null ? Date.now() - lastUpdate > 5000 : false;
  return (
    <div className="font-mono text-lg text-chrome-bright tabular">
      {wall}
      {stale && <span className="ml-2 text-2xs text-brand-yellow">STALE</span>}
    </div>
  );
}
