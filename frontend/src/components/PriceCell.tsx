"use client";

import { useFlash } from "@/hooks/useFlash";
import { fmtUSD } from "@/lib/format";

interface PriceCellProps {
  price: number | null;
  /**
   * `compact`: drops the "$" and uses fewer decimals; used inside the
   * dense watchlist grid.
   */
  compact?: boolean;
  className?: string;
  "data-testid"?: string;
}

/**
 * A price label that briefly flashes green/red when the value changes.
 *
 * The animation is CSS keyframe-driven (see globals.css → flashUp/flashDown).
 * We mount the animation by toggling a class — no JS-driven color tween.
 */
export function PriceCell({
  price,
  compact = false,
  className = "",
  ...rest
}: PriceCellProps) {
  const flash = useFlash(price);
  const flashCls =
    flash === "up"
      ? "animate-flash-up"
      : flash === "down"
        ? "animate-flash-down"
        : "";

  if (price == null) {
    return (
      <span className={`font-mono tabular text-chrome-muted ${className}`} {...rest}>
        —
      </span>
    );
  }

  const text = compact ? price.toFixed(2) : fmtUSD(price, 2);
  return (
    <span
      data-flash={flash ?? "none"}
      className={`inline-block font-mono tabular px-1 ${flashCls} ${className}`}
      {...rest}
    >
      {text}
    </span>
  );
}
