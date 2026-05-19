import { describe, expect, it } from "vitest";
import { squarifiedTreemap } from "@/lib/treemap";

describe("squarifiedTreemap", () => {
  it("returns an empty array for empty input", () => {
    expect(squarifiedTreemap([], { x: 0, y: 0, width: 100, height: 100 })).toEqual([]);
  });

  it("fills the bounding rectangle exactly", () => {
    const placed = squarifiedTreemap(
      [
        { value: 6, item: "a" },
        { value: 3, item: "b" },
        { value: 1, item: "c" },
      ],
      { x: 0, y: 0, width: 600, height: 400 },
    );
    const area = placed.reduce((acc, n) => acc + n.width * n.height, 0);
    expect(area).toBeCloseTo(600 * 400, 1);
  });

  it("makes each rectangle's area proportional to its weight", () => {
    const placed = squarifiedTreemap(
      [
        { value: 4, item: "big" },
        { value: 1, item: "small" },
      ],
      { x: 0, y: 0, width: 500, height: 500 },
    );
    const big = placed.find((p) => p.item === "big")!;
    const small = placed.find((p) => p.item === "small")!;
    const ratio = (big.width * big.height) / (small.width * small.height);
    expect(ratio).toBeCloseTo(4, 1);
  });

  it("filters out non-positive weights", () => {
    const placed = squarifiedTreemap(
      [
        { value: 5, item: "a" },
        { value: 0, item: "b" },
        { value: -1, item: "c" },
      ],
      { x: 0, y: 0, width: 100, height: 100 },
    );
    expect(placed.map((p) => p.item)).toEqual(["a"]);
  });
});
