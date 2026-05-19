"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { getWatchlist } from "@/lib/api";
import { Header } from "@/components/Header";
import { Watchlist } from "@/components/Watchlist";
import { MainChart } from "@/components/MainChart";
import { PositionsTable } from "@/components/PositionsTable";
import { TradeBar } from "@/components/TradeBar";
import { HeatmapTreemap } from "@/components/HeatmapTreemap";
import { PnLChart } from "@/components/PnLChart";
import { ChatPanel } from "@/components/ChatPanel";
import { usePriceStream } from "@/hooks/usePriceStream";
import { usePortfolio } from "@/hooks/usePortfolio";

const DEFAULT_TICKERS = [
  "AAPL",
  "GOOGL",
  "MSFT",
  "AMZN",
  "TSLA",
  "NVDA",
  "META",
  "JPM",
  "V",
  "NFLX",
];

export default function Page() {
  const { prices, status, lastUpdate } = usePriceStream();
  const { portfolio, total, history, refresh: refreshPortfolio } = usePortfolio(prices);

  // Watchlist tickers come from the backend, but we seed with the default
  // set so the UI doesn't blink empty on first paint.
  const [watchTickers, setWatchTickers] = useState<string[]>(DEFAULT_TICKERS);

  const refreshWatchlist = useCallback(async () => {
    try {
      const wl = await getWatchlist();
      setWatchTickers(wl.tickers.map((t: { ticker: string }) => t.ticker));
    } catch {
      // ignore; we'll retry on next mutation
    }
  }, []);

  useEffect(() => {
    refreshWatchlist();
  }, [refreshWatchlist]);

  // Selected ticker — drives the main chart, defaults to first watch entry.
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    if (selected == null && watchTickers.length > 0) {
      setSelected(watchTickers[0]);
    }
  }, [selected, watchTickers]);

  // Session delta: total value vs. our first received snapshot.
  const { sessionDelta, sessionDeltaPct } = useMemo(() => {
    if (total == null) return { sessionDelta: null, sessionDeltaPct: null };
    const baseline = history[0]?.total_value ?? 10000;
    const d = total - baseline;
    const p = baseline > 0 ? (d / baseline) * 100 : 0;
    return { sessionDelta: d, sessionDeltaPct: p };
  }, [total, history]);

  function refreshAll() {
    void refreshPortfolio();
    void refreshWatchlist();
  }

  const [chatCollapsed, setChatCollapsed] = useState(false);

  return (
    <div className="flex min-h-screen flex-col">
      <Header
        totalValue={total}
        cash={portfolio?.cash ?? null}
        sessionDelta={sessionDelta}
        sessionDeltaPct={sessionDeltaPct}
        status={status}
        lastUpdate={lastUpdate}
      />

      {/* Main workspace grid. Three columns: watchlist | main | chat. */}
      <div
        className={`grid flex-1 gap-px bg-chrome-divider ${
          chatCollapsed
            ? "grid-cols-[320px_1fr_40px]"
            : "grid-cols-[320px_1fr_360px]"
        }`}
        style={{ minHeight: "calc(100vh - 73px)" }}
      >
        {/* ─── Left: Watchlist ─────────────────────────────────────── */}
        <div className="bg-bg-base">
          <Watchlist
            tickers={watchTickers}
            prices={prices}
            selected={selected}
            onSelect={setSelected}
            onMutate={refreshWatchlist}
          />
        </div>

        {/* ─── Middle: chart / heatmap / pnl / positions / trade bar ── */}
        <div
          className="grid grid-rows-[minmax(280px,2fr)_minmax(220px,1.4fr)_minmax(220px,1.6fr)_auto] gap-px bg-chrome-divider"
        >
          <div className="bg-bg-base">
            <MainChart ticker={selected} prices={prices} />
          </div>

          {/* Heatmap + P&L side-by-side */}
          <div className="grid grid-cols-2 gap-px bg-chrome-divider">
            <div className="bg-bg-base">
              <HeatmapTreemap
                positions={portfolio?.positions ?? []}
                onSelect={setSelected}
              />
            </div>
            <div className="bg-bg-base">
              <PnLChart snapshots={history} liveTotal={total} />
            </div>
          </div>

          <div className="bg-bg-base">
            <PositionsTable
              positions={portfolio?.positions ?? []}
              onSelect={setSelected}
              selected={selected}
            />
          </div>

          <div className="bg-bg-base">
            <TradeBar
              defaultTicker={selected}
              prices={prices}
              cash={portfolio?.cash ?? null}
              onExecuted={refreshAll}
            />
          </div>
        </div>

        {/* ─── Right: Chat ─────────────────────────────────────────── */}
        <div className="bg-bg-base">
          <ChatPanel
            onMutate={refreshAll}
            collapsed={chatCollapsed}
            onToggle={() => setChatCollapsed((c) => !c)}
          />
        </div>
      </div>

      <footer className="border-t border-chrome-border bg-bg-sunken px-6 py-2">
        <div className="flex items-center justify-between text-2xs">
          <span className="label-eyebrow">FinAlly v0.1 · simulated · paper trading</span>
          <span className="font-mono text-chrome-muted">
            Market data:{" "}
            <span className="text-brand-blue">SSE</span> ·{" "}
            {Object.keys(prices).length} symbols tracked
          </span>
        </div>
      </footer>
    </div>
  );
}
