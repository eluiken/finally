"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  AreaSeries,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type Time,
} from "lightweight-charts";
import { fmtSignedUSD, fmtUSD } from "@/lib/format";
import type { PortfolioSnapshot } from "@/types/api";

interface PnLChartProps {
  snapshots: PortfolioSnapshot[];
  liveTotal: number | null;
}

export function PnLChart({ snapshots, liveTotal }: PnLChartProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Area"> | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: {
        background: { color: "transparent" },
        textColor: "#aeb6c9",
        fontFamily: "JetBrains Mono, monospace",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: "transparent" },
        horzLines: { color: "#1c2230" },
      },
      rightPriceScale: { borderColor: "#262d3d" },
      timeScale: { borderColor: "#262d3d", timeVisible: true, secondsVisible: false },
      crosshair: {
        vertLine: { color: "#ecad0a", width: 1, style: 3 },
        horzLine: { color: "#ecad0a", width: 1, style: 3 },
      },
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: "#ecad0a",
      topColor: "rgba(236,173,10,0.30)",
      bottomColor: "rgba(236,173,10,0.0)",
      lineWidth: 2,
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

  // Build a deduplicated, monotonically-increasing time series. We also
  // append the live total as a "now" point so the curve tracks the
  // current value instead of lagging by 30s.
  const data = useMemo(() => {
    const map = new Map<number, number>();
    for (const s of snapshots) {
      const t = Math.floor(new Date(s.recorded_at).getTime() / 1000);
      map.set(t, s.total_value);
    }
    if (liveTotal != null) {
      map.set(Math.floor(Date.now() / 1000), liveTotal);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([t, v]) => ({ time: t as Time, value: v }));
  }, [snapshots, liveTotal]);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    series.setData(data);
    if (data.length > 1) chart.timeScale().fitContent();
  }, [data]);

  // Headline P&L since first snapshot
  const baseline = snapshots[0]?.total_value;
  const delta =
    baseline != null && liveTotal != null ? liveTotal - baseline : null;

  return (
    <section className="panel flex h-full flex-col overflow-hidden" aria-label="P&L chart">
      <header className="flex items-center justify-between border-b border-chrome-border px-3 py-2">
        <span className="label-eyebrow !text-brand-yellow">P&amp;L · Total Equity</span>
        <div className="flex items-baseline gap-3">
          {liveTotal != null && (
            <span className="font-mono text-sm text-chrome-bright tabular">
              {fmtUSD(liveTotal, 2)}
            </span>
          )}
          {delta != null && (
            <span
              className={`font-mono text-xs tabular ${
                delta > 0 ? "text-up" : delta < 0 ? "text-down" : "text-flat"
              }`}
            >
              {fmtSignedUSD(delta)}
            </span>
          )}
        </div>
      </header>
      <div ref={ref} className="flex-1 min-h-[140px]" data-testid="pnl-chart" />
      {data.length < 2 && (
        <div className="border-t border-chrome-divider px-3 py-1.5 font-mono text-2xs text-chrome-muted">
          Accumulating equity curve… first snapshot lands within 30s.
        </div>
      )}
    </section>
  );
}
