"use client";

import { useState, type FormEvent } from "react";
import { addToWatchlist, removeFromWatchlist } from "@/lib/api";
import { dirClass, fmtPercent } from "@/lib/format";
import type { TickerStateMap } from "@/hooks/usePriceStream";
import { PriceCell } from "./PriceCell";
import { Sparkline } from "./Sparkline";

interface WatchlistProps {
  tickers: string[];
  prices: TickerStateMap;
  selected: string | null;
  onSelect: (ticker: string) => void;
  onMutate: () => void;
}

export function Watchlist({ tickers, prices, selected, onSelect, onMutate }: WatchlistProps) {
  const [adding, setAdding] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    const ticker = adding.trim().toUpperCase();
    if (!ticker) return;
    setBusy(true);
    setError(null);
    try {
      await addToWatchlist(ticker);
      setAdding("");
      onMutate();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove(ticker: string) {
    setBusy(true);
    try {
      await removeFromWatchlist(ticker);
      onMutate();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="panel scanline flex h-full flex-col overflow-hidden"
      aria-label="Watchlist"
      data-testid="watchlist"
    >
      <div className="flex items-center justify-between border-b border-chrome-border px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="label-eyebrow !text-brand-yellow">Watchlist</span>
          <span className="font-mono text-2xs text-chrome-muted">
            [{tickers.length}]
          </span>
        </div>
        <form onSubmit={handleAdd} className="flex items-center gap-1.5">
          <input
            type="text"
            placeholder="ADD…"
            value={adding}
            disabled={busy}
            onChange={(e) => setAdding(e.target.value.toUpperCase())}
            className="input-cell w-20 uppercase placeholder:text-chrome-muted/60 placeholder:tracking-widest"
            maxLength={10}
            aria-label="Add ticker"
            data-testid="watchlist-add-input"
          />
          <button
            type="submit"
            disabled={busy || !adding.trim()}
            className="btn-action btn-buy disabled:opacity-40"
            data-testid="watchlist-add-submit"
          >
            +
          </button>
        </form>
      </div>
      {error && (
        <div className="border-b border-down/30 bg-down/10 px-3 py-1 font-mono text-2xs text-down">
          {error}
        </div>
      )}
      <div className="grid grid-cols-[1fr_auto_auto_auto_auto] items-center gap-x-3 border-b border-chrome-divider px-3 py-1.5">
        <div className="label-eyebrow">Symbol</div>
        <div className="label-eyebrow text-right">Last</div>
        <div className="label-eyebrow text-right">Chg %</div>
        <div className="label-eyebrow text-center">Trend</div>
        <div className="label-eyebrow text-right" aria-hidden />
      </div>
      <ul className="flex-1 overflow-y-auto">
        {tickers.map((ticker) => {
          const entry = prices[ticker];
          const tick = entry?.tick;
          const sessionPct =
            tick && tick.open_price > 0
              ? ((tick.price - tick.open_price) / tick.open_price) * 100
              : null;
          const sessionDir =
            sessionPct == null ? null : sessionPct > 0 ? "up" : sessionPct < 0 ? "down" : "flat";
          const isSelected = selected === ticker;
          return (
            <li
              key={ticker}
              data-testid={`watchlist-row-${ticker}`}
              onClick={() => onSelect(ticker)}
              className={`group grid cursor-pointer grid-cols-[1fr_auto_auto_auto_auto] items-center gap-x-3 border-b border-chrome-divider/60 px-3 py-2 transition-colors hover:bg-bg-hover/50 ${
                isSelected ? "bg-brand-yellow/[0.06]" : ""
              }`}
            >
              {/* Symbol */}
              <div className="flex items-center gap-2">
                <span
                  className={`block h-3 w-1 ${
                    isSelected ? "bg-brand-yellow" : "bg-transparent group-hover:bg-chrome-muted"
                  }`}
                  aria-hidden
                />
                <span className="font-mono text-sm font-medium tracking-wide text-chrome-bright">
                  {ticker}
                </span>
              </div>
              {/* Price (flashes) */}
              <PriceCell
                price={tick?.price ?? null}
                compact
                className="text-right text-sm"
                data-testid={`watchlist-row-${ticker}-price`}
              />
              {/* Session % */}
              <span
                className={`text-right font-mono text-xs tabular ${dirClass(sessionDir)}`}
                data-testid={`watchlist-chg-${ticker}`}
              >
                {sessionPct != null ? fmtPercent(sessionPct) : "—"}
              </span>
              {/* Sparkline */}
              <div className="px-1">
                <Sparkline
                  points={entry?.history.map((h) => h.p) ?? []}
                  baseline={tick?.open_price}
                />
              </div>
              {/* Remove button */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleRemove(ticker);
                }}
                aria-label={`Remove ${ticker}`}
                data-testid={`watchlist-row-${ticker}-remove`}
                className="px-1 text-chrome-muted opacity-0 transition-opacity hover:text-down group-hover:opacity-100"
              >
                ×
              </button>
            </li>
          );
        })}
        {tickers.length === 0 && (
          <li className="flex items-center justify-center py-8 text-xs text-chrome-muted">
            Watchlist is empty — add a ticker to begin.
          </li>
        )}
      </ul>
    </section>
  );
}
