"use client";

import { useCallback, useEffect, useState } from "react";
import { getPortfolio, getPortfolioHistory } from "@/lib/api";
import type { PortfolioResponse, PortfolioSnapshot } from "@/types/api";
import type { TickerStateMap } from "@/hooks/usePriceStream";

/**
 * Polls the portfolio + history endpoints and exposes a refresh handle.
 *
 * The portfolio is fast (it reads from the in-memory price cache server-side),
 * so a 5s poll keeps the positions table responsive while live prices come
 * from the SSE stream.
 *
 * `livePrices` is layered on top: position market values and unrealized P&L
 * are recomputed client-side using the freshest tick we have, so the table
 * doesn't lag the watchlist by 5 seconds.
 */
export function usePortfolio(livePrices: TickerStateMap) {
  const [portfolio, setPortfolio] = useState<PortfolioResponse | null>(null);
  const [history, setHistory] = useState<PortfolioSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [pf, hist] = await Promise.all([getPortfolio(), getPortfolioHistory(500)]);
      setPortfolio(pf);
      setHistory(hist.snapshots);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
    const id = window.setInterval(refresh, 5000);
    return () => window.clearInterval(id);
  }, [refresh]);

  // Layer live prices over the polled portfolio so the positions table
  // updates every tick rather than every 5 seconds.
  const live = portfolio
    ? {
        ...portfolio,
        positions: portfolio.positions.map((p) => {
          const tick = livePrices[p.ticker]?.tick;
          if (!tick) return p;
          const current = tick.price;
          const market_value = p.quantity * current;
          const unrealized_pnl = (current - p.avg_cost) * p.quantity;
          const pnl_percent =
            p.avg_cost > 0 ? ((current - p.avg_cost) / p.avg_cost) * 100 : 0;
          return {
            ...p,
            current_price: current,
            market_value: Math.round(market_value * 100) / 100,
            unrealized_pnl: Math.round(unrealized_pnl * 100) / 100,
            pnl_percent: Math.round(pnl_percent * 100) / 100,
          };
        }),
      }
    : null;

  // Recompute total value live too
  const liveTotal = live
    ? live.cash + live.positions.reduce((acc, p) => acc + p.market_value, 0)
    : null;

  return { portfolio: live, total: liveTotal, history, loading, error, refresh };
}
