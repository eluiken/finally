"use client";

import { useMemo } from "react";

interface SparklineProps {
  /** Newest-last array of price samples. */
  points: number[];
  width?: number;
  height?: number;
  /**
   * If provided, draws a horizontal "open" reference line, and tints
   * the stroke green/red depending on which side the current price is on.
   */
  baseline?: number;
  className?: string;
}

/**
 * Pure-SVG sparkline. Lightweight Charts is overkill for an inline
 * 80x24 widget that rerenders ~2x/sec.
 *
 * We intentionally accept an empty/short array so the watchlist can render
 * immediately on first paint; the line "fills in" as SSE data arrives.
 */
export function Sparkline({
  points,
  width = 84,
  height = 22,
  baseline,
  className = "",
}: SparklineProps) {
  const path = useMemo(() => {
    if (points.length < 2) return null;
    const min = Math.min(...points, baseline ?? Number.POSITIVE_INFINITY);
    const max = Math.max(...points, baseline ?? Number.NEGATIVE_INFINITY);
    const span = max - min || 1;
    const stepX = width / (points.length - 1);
    let d = "";
    points.forEach((p, i) => {
      const x = i * stepX;
      const y = height - ((p - min) / span) * height;
      d += `${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)} `;
    });

    let baselineY: number | null = null;
    if (baseline != null) {
      baselineY = height - ((baseline - min) / span) * height;
    }
    return { d, baselineY };
  }, [points, width, height, baseline]);

  if (!path) {
    return (
      <svg
        width={width}
        height={height}
        className={className}
        role="img"
        aria-label="No price history yet"
      >
        <line
          x1={0}
          x2={width}
          y1={height / 2}
          y2={height / 2}
          stroke="#262d3d"
          strokeDasharray="2 3"
        />
      </svg>
    );
  }

  const last = points[points.length - 1];
  const isUp = baseline == null ? true : last >= baseline;
  const stroke = isUp ? "#3fb950" : "#f85149";
  const fill = isUp ? "rgba(63,185,80,0.10)" : "rgba(248,81,73,0.10)";

  // Build an area under the line by closing the path to the bottom.
  const areaPath = `${path.d}L${width},${height} L0,${height} Z`;

  return (
    <svg width={width} height={height} className={className} role="img" aria-label="Sparkline">
      <path d={areaPath} fill={fill} stroke="none" />
      <path d={path.d} fill="none" stroke={stroke} strokeWidth={1.25} strokeLinejoin="round" />
      {path.baselineY != null && (
        <line
          x1={0}
          x2={width}
          y1={path.baselineY}
          y2={path.baselineY}
          stroke="#6b7693"
          strokeDasharray="1 2"
          opacity={0.6}
        />
      )}
    </svg>
  );
}
