"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { executeTrade } from "@/lib/api";
import { fmtUSD } from "@/lib/format";
import type { TickerStateMap } from "@/hooks/usePriceStream";

interface TradeBarProps {
  defaultTicker: string | null;
  prices: TickerStateMap;
  cash: number | null;
  onExecuted: () => void;
}

/**
 * Market-order trade bar. Buy/Sell submit instantly with no confirm dialog,
 * per the simulator-design ethos in PLAN.md §9.
 *
 * The estimated cost preview is a nice trading-terminal detail: as soon
 * as you've got a ticker + qty, you see what the trade will run.
 */
export function TradeBar({ defaultTicker, prices, cash, onExecuted }: TradeBarProps) {
  const [ticker, setTicker] = useState(defaultTicker ?? "");
  const [qty, setQty] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // If the user has typed into the field, stop auto-syncing from the parent.
  const userTouchedRef = useRef(false);

  useEffect(() => {
    if (!userTouchedRef.current && defaultTicker) {
      setTicker(defaultTicker);
    }
  }, [defaultTicker]);

  const tickerUp = ticker.trim().toUpperCase();
  const tick = prices[tickerUp]?.tick;
  const qtyNum = parseFloat(qty);
  const estimate =
    tick && Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum * tick.price : null;
  const insufficient =
    estimate != null && cash != null ? estimate > cash : false;

  async function submit(side: "buy" | "sell") {
    if (!tickerUp || !Number.isFinite(qtyNum) || qtyNum <= 0) {
      setError("Enter a ticker and positive quantity.");
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const result = await executeTrade({ ticker: tickerUp, side, quantity: qtyNum });
      setSuccess(
        `${side.toUpperCase()} ${result.quantity} ${result.ticker} @ ${fmtUSD(result.price, 2)}`,
      );
      setQty("");
      onExecuted();
      window.setTimeout(() => setSuccess(null), 4000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
  }

  return (
    <section
      className="panel flex flex-col gap-2 px-4 py-3"
      aria-label="Trade entry"
    >
      <div className="flex items-center justify-between">
        <span className="label-eyebrow !text-brand-yellow">Order Ticket</span>
        <span className="label-eyebrow !text-chrome-muted">Market · IOC</span>
      </div>
      <form
        onSubmit={handleSubmit}
        className="grid grid-cols-[120px_120px_1fr_auto_auto] items-center gap-3"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor="trade-ticker" className="label-eyebrow">
            Symbol
          </label>
          <input
            id="trade-ticker"
            data-testid="trade-ticker"
            type="text"
            value={ticker}
            onChange={(e) => {
              userTouchedRef.current = true;
              setTicker(e.target.value.toUpperCase());
            }}
            placeholder="AAPL"
            maxLength={10}
            className="input-cell uppercase"
            disabled={busy}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="trade-qty" className="label-eyebrow">
            Quantity
          </label>
          <input
            id="trade-qty"
            data-testid="trade-quantity"
            type="number"
            step="0.0001"
            min="0"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="0.00"
            className="input-cell"
            disabled={busy}
          />
        </div>
        <div className="flex flex-col gap-1">
          <span className="label-eyebrow">Estimated</span>
          <div
            className={`font-mono text-sm tabular ${
              insufficient ? "text-down" : "text-chrome-bright"
            }`}
            data-testid="trade-estimate"
          >
            {estimate != null ? fmtUSD(estimate, 2) : "—"}
            {tick && (
              <span className="ml-2 text-2xs text-chrome-muted">
                @ {fmtUSD(tick.price, 2)}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          data-testid="trade-buy"
          className="btn-action btn-buy"
          onClick={() => submit("buy")}
          disabled={busy || insufficient}
        >
          Buy
        </button>
        <button
          type="button"
          data-testid="trade-sell"
          className="btn-action btn-sell"
          onClick={() => submit("sell")}
          disabled={busy}
        >
          Sell
        </button>
      </form>
      <div className="min-h-[16px] text-2xs">
        {error && <span className="font-mono text-down" data-testid="trade-error">{error}</span>}
        {success && (
          <span className="font-mono text-up" data-testid="trade-success">
            ✓ {success}
          </span>
        )}
      </div>
    </section>
  );
}
