"use client";

import { fmtPercent, fmtQty, fmtSignedUSD, fmtUSD, pnlClass } from "@/lib/format";
import type { Position } from "@/types/api";

interface PositionsTableProps {
  positions: Position[];
  onSelect: (ticker: string) => void;
  selected: string | null;
}

export function PositionsTable({ positions, onSelect, selected }: PositionsTableProps) {
  return (
    <section className="panel flex h-full flex-col overflow-hidden" aria-label="Positions">
      <header className="flex items-center justify-between border-b border-chrome-border px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="label-eyebrow !text-brand-blue">Positions</span>
          <span className="font-mono text-2xs text-chrome-muted">[{positions.length}]</span>
        </div>
        <span className="label-eyebrow">Open · Long</span>
      </header>
      <div className="grid grid-cols-[2fr_1fr_1.2fr_1.2fr_1.3fr_1fr] gap-x-3 border-b border-chrome-divider px-3 py-1.5 text-right">
        <div className="label-eyebrow text-left">Symbol</div>
        <div className="label-eyebrow">Qty</div>
        <div className="label-eyebrow">Avg</div>
        <div className="label-eyebrow">Last</div>
        <div className="label-eyebrow">Unrealized</div>
        <div className="label-eyebrow">P&amp;L%</div>
      </div>
      <div className="flex-1 overflow-y-auto" data-testid="positions-table">
        {positions.length === 0 ? (
          <div className="flex h-full items-center justify-center px-4 py-10 text-center text-xs text-chrome-muted">
            No open positions. Use the trade bar or ask the AI to buy something.
          </div>
        ) : (
          positions.map((p) => {
            const isSelected = selected === p.ticker;
            return (
              <button
                key={p.ticker}
                onClick={() => onSelect(p.ticker)}
                className={`grid w-full grid-cols-[2fr_1fr_1.2fr_1.2fr_1.3fr_1fr] gap-x-3 border-b border-chrome-divider/60 px-3 py-1.5 text-right transition-colors hover:bg-bg-hover/40 ${
                  isSelected ? "bg-brand-yellow/[0.05]" : ""
                }`}
                data-testid={`position-row-${p.ticker}`}
              >
                <span className="text-left">
                  <span className="font-mono text-sm text-chrome-bright">{p.ticker}</span>
                </span>
                <span
                  className="font-mono text-xs text-chrome-text tabular"
                  data-testid={`position-row-${p.ticker}-quantity`}
                >
                  {fmtQty(p.quantity)}
                </span>
                <span className="font-mono text-xs text-chrome-text tabular">
                  {fmtUSD(p.avg_cost, 2)}
                </span>
                <span className="font-mono text-xs text-chrome-bright tabular">
                  {p.current_price != null ? fmtUSD(p.current_price, 2) : "—"}
                </span>
                <span className={`font-mono text-xs tabular ${pnlClass(p.unrealized_pnl)}`}>
                  {fmtSignedUSD(p.unrealized_pnl)}
                </span>
                <span className={`font-mono text-xs tabular ${pnlClass(p.pnl_percent)}`}>
                  {fmtPercent(p.pnl_percent)}
                </span>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
