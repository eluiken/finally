"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Returns "up" | "down" | null for the most recent change in `value`, then
 * clears itself after `duration` ms. Used to drive the CSS flash animations
 * on price cells.
 *
 * The first observation does NOT flash — we don't know which direction
 * the ticker is moving until the second sample.
 */
export function useFlash(value: number | null | undefined, duration = 600): "up" | "down" | null {
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  const prevRef = useRef<number | null | undefined>(undefined);

  useEffect(() => {
    if (value == null) return;
    const prev = prevRef.current;
    if (prev != null && value !== prev) {
      setFlash(value > prev ? "up" : "down");
      const handle = window.setTimeout(() => setFlash(null), duration);
      prevRef.current = value;
      return () => window.clearTimeout(handle);
    }
    prevRef.current = value;
  }, [value, duration]);

  return flash;
}
