import { describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import { PositionsTable } from "@/components/PositionsTable";
import type { Position } from "@/types/api";

const sample: Position[] = [
  {
    ticker: "AAPL",
    quantity: 10,
    avg_cost: 180,
    current_price: 190,
    market_value: 1900,
    unrealized_pnl: 100,
    pnl_percent: 5.56,
    updated_at: new Date().toISOString(),
  },
  {
    ticker: "TSLA",
    quantity: 3,
    avg_cost: 250,
    current_price: 230,
    market_value: 690,
    unrealized_pnl: -60,
    pnl_percent: -8,
    updated_at: new Date().toISOString(),
  },
];

describe("PositionsTable", () => {
  it("renders one row per position", () => {
    const { getByTestId } = render(
      <PositionsTable positions={sample} onSelect={() => {}} selected={null} />,
    );
    expect(getByTestId("position-row-AAPL")).toBeInTheDocument();
    expect(getByTestId("position-row-TSLA")).toBeInTheDocument();
  });

  it("shows the empty-state message when there are no positions", () => {
    const { container } = render(
      <PositionsTable positions={[]} onSelect={() => {}} selected={null} />,
    );
    expect(container.textContent).toContain("No open positions");
  });

  it("renders gain in green and loss in red", () => {
    const { getByTestId } = render(
      <PositionsTable positions={sample} onSelect={() => {}} selected={null} />,
    );
    expect(getByTestId("position-row-AAPL").innerHTML).toContain("text-up");
    expect(getByTestId("position-row-TSLA").innerHTML).toContain("text-down");
  });

  it("fires onSelect when a row is clicked", () => {
    const onSelect = vi.fn();
    const { getByTestId } = render(
      <PositionsTable positions={sample} onSelect={onSelect} selected={null} />,
    );
    fireEvent.click(getByTestId("position-row-AAPL"));
    expect(onSelect).toHaveBeenCalledWith("AAPL");
  });
});
