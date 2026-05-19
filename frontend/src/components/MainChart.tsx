"use client";

import { useEffect, useRef } from "react";
import {
  AreaSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import type { TickerStateMap } from "@/hooks/usePriceStream";
import { dirClass, fmtPercent, fmtUSD } from "@/lib/format";

interface MainChartProps {
  ticker: string | null;
  prices: TickerStateMap;
}

/**
 * The big price chart for the currently selected watchlist ticker.
 *
 * We build the data series from `prices[ticker].history` — the SSE history
 * we've been accumulating since page load. This means the chart "fills in"
 * over time rather than showing days of context, which is the right
 * behavior for a live trading simulation.
 */
export function MainChart({ ticker, prices }: MainChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Area"> | null>(null);

  // Create the chart once, on mount.
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: {
        background: { color: "transparent" },
        textColor: "#aeb6c9",
        fontFamily: "JetBrains Mono, ui-monospace, monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "#1c2230" },
        horzLines: { color: "#1c2230" },
      },
      rightPriceScale: {
        borderColor: "#262d3d",
      },
      timeScale: {
        borderColor: "#262d3d",
        timeVisible: true,
        secondsVisible: true,
      },
      crosshair: {
        vertLine: { color: "#ecad0a", width: 1, style: 3, labelBackgroundColor: "#ecad0a" },
        horzLine: { color: "#ecad0a", width: 1, style: 3, labelBackgroundColor: "#ecad0a" },
      },
    });

    const series = chart.addSeries(AreaSeries, {
      lineColor: "#209dd7",
      topColor: "rgba(32,157,215,0.30)",
      bottomColor: "rgba(32,157,215,0.0)",
      lineWidth: 2,
      priceLineVisible: true,
      priceLineColor: "#ecad0a",
      priceLineWidth: 1,
      priceLineStyle: 2,
      priceFormat: { type: "price", precision: 2, minMove: 0.01 },
    });

    chartRef.current = chart;
    seriesRef.current = series;

    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
    };
  }, []);

  // Push data to the series whenever the ticker or its history changes.
  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    if (!ticker) {
      series.setData([]);
      return;
    }
    const history = prices[ticker]?.history ?? [];
    if (history.length === 0) {
      series.setData([]);
      return;
    }
    // Deduplicate timestamps (lightweight-charts requires strictly ascending).
    const dataMap = new Map<number, number>();
    for (const h of history) {
      const t = Math.floor(h.t / 1000);
      dataMap.set(t, h.p);
    }
    const sorted = Array.from(dataMap.entries()).sort((a, b) => a[0] - b[0]);
    series.setData(
      sorted.map(([t, p]) => ({ time: t as Time, value: p })),
    );
    chart.timeScale().fitContent();
  }, [ticker, prices]);

  const tick = ticker ? prices[ticker]?.tick : null;
  const sessionPct =
    tick && tick.open_price > 0
      ? ((tick.price - tick.open_price) / tick.open_price) * 100
      : null;
  const sessionDir =
    sessionPct == null ? null : sessionPct > 0 ? "up" : sessionPct < 0 ? "down" : "flat";

  return (
    <section className="panel flex h-full flex-col overflow-hidden" aria-label="Price chart">
      <div className="flex items-center justify-between border-b border-chrome-border px-4 py-2">
        <div className="flex items-baseline gap-4">
          <span className="label-eyebrow !text-brand-blue">Chart</span>
          <span className="font-display text-2xl tracking-tight text-chrome-bright">
            {ticker ?? "—"}
          </span>
          {tick && (
            <span className="font-mono text-base text-chrome-bright tabular">
              {fmtUSD(tick.price, 2)}
            </span>
          )}
          {sessionPct != null && (
            <span className={`font-mono text-xs ${dirClass(sessionDir)}`}>
              {fmtPercent(sessionPct)} session
            </span>
          )}
        </div>
        <div className="font-mono text-2xs text-chrome-muted">
          Live · since page load · {prices[ticker ?? ""]?.history.length ?? 0} samples
        </div>
      </div>
      <div ref={containerRef} className="flex-1 min-h-[200px]" data-testid="main-chart" />
    </section>
  );
}
