"use client";

import { useEffect, useRef, useState } from "react";
import { fmtPercent, fmtUSD } from "@/lib/format";
import { squarifiedTreemap } from "@/lib/treemap";
import type { Position } from "@/types/api";

interface HeatmapTreemapProps {
  positions: Position[];
  onSelect: (ticker: string) => void;
}

/**
 * Map a P&L percent to a CSS color in our up/down palette.
 *
 * The choice of "5% saturates the scale" is deliberate: it gives noticeable
 * differentiation on a paper-trading account that's only been running for
 * a few hours. For a real platform you'd anchor this to position-level
 * volatility, but for visual impact, fixed clamping is right.
 */
function pnlColor(pct: number): string {
  const t = Math.max(-1, Math.min(1, pct / 5));
  if (t >= 0) {
    // green ramp
    const alpha = 0.15 + t * 0.5;
    return `rgba(63,185,80,${alpha.toFixed(3)})`;
  }
  const alpha = 0.15 + Math.abs(t) * 0.5;
  return `rgba(248,81,73,${alpha.toFixed(3)})`;
}

export function HeatmapTreemap({ positions, onSelect }: HeatmapTreemapProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const e = entries[0];
      if (!e) return;
      setSize({ width: e.contentRect.width, height: e.contentRect.height });
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const placed = squarifiedTreemap(
    positions.map((p) => ({ value: Math.max(p.market_value, 0.01), item: p })),
    { x: 0, y: 0, width: size.width, height: size.height },
  );

  return (
    <section className="panel flex h-full flex-col overflow-hidden" aria-label="Portfolio heatmap">
      <header className="flex items-center justify-between border-b border-chrome-border px-3 py-2">
        <span className="label-eyebrow !text-brand-purple">Allocation · P&amp;L Heatmap</span>
        <span className="label-eyebrow">Area = weight · Hue = unrealized</span>
      </header>
      <div ref={ref} className="relative flex-1 min-h-[180px]" data-testid="heatmap">
        {positions.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center text-xs text-chrome-muted">
            No positions to visualize.
          </div>
        ) : (
          <svg
            width={size.width}
            height={size.height}
            className="absolute inset-0"
            aria-label="Portfolio treemap"
          >
            {placed.map((node) => {
              const p = node.item;
              const fill = pnlColor(p.pnl_percent);
              const colorState =
                p.pnl_percent > 0 ? "up" : p.pnl_percent < 0 ? "down" : "flat";
              // Skip rendering text in very small tiles.
              const showLabel = node.width > 48 && node.height > 28;
              const showPnl = node.width > 70 && node.height > 44;
              return (
                <g
                  key={p.ticker}
                  onClick={() => onSelect(p.ticker)}
                  className="cursor-pointer"
                  data-testid={`heatmap-cell-${p.ticker}`}
                  data-color={colorState}
                >
                  <rect
                    x={node.x}
                    y={node.y}
                    width={node.width}
                    height={node.height}
                    fill={fill}
                    stroke="#0d1117"
                    strokeWidth={1.5}
                  />
                  <rect
                    x={node.x}
                    y={node.y}
                    width={node.width}
                    height={node.height}
                    fill="transparent"
                    stroke={p.pnl_percent >= 0 ? "#3fb950" : "#f85149"}
                    strokeOpacity={0.35}
                    strokeWidth={1}
                  />
                  {showLabel && (
                    <text
                      x={node.x + 8}
                      y={node.y + 16}
                      fill="#e5e9f2"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={11}
                      fontWeight={600}
                    >
                      {p.ticker}
                    </text>
                  )}
                  {showLabel && (
                    <text
                      x={node.x + 8}
                      y={node.y + 30}
                      fill="#aeb6c9"
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={9}
                    >
                      {fmtUSD(p.market_value, 0)}
                    </text>
                  )}
                  {showPnl && (
                    <text
                      x={node.x + node.width - 8}
                      y={node.y + node.height - 8}
                      textAnchor="end"
                      fill={p.pnl_percent >= 0 ? "#3fb950" : "#f85149"}
                      fontFamily="JetBrains Mono, monospace"
                      fontSize={10}
                      fontWeight={500}
                    >
                      {fmtPercent(p.pnl_percent)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </section>
  );
}
