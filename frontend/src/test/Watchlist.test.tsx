import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, waitFor } from "@testing-library/react";
import { Watchlist } from "@/components/Watchlist";

vi.mock("@/lib/api", () => ({
  addToWatchlist: vi.fn().mockResolvedValue({ ticker: "PLTR", added: true }),
  removeFromWatchlist: vi.fn().mockResolvedValue({ ticker: "AAPL", removed: true }),
}));

import * as api from "@/lib/api";

const makeTick = (ticker: string, price: number, open: number) => ({
  tick: {
    ticker,
    price,
    previous_price: price - 0.1,
    open_price: open,
    timestamp: Date.now() / 1000,
    change: 0.1,
    change_percent: 0.1,
    direction: "up" as const,
  },
  history: [{ t: Date.now(), p: price }],
  rev: 1,
});

describe("Watchlist", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders rows for each ticker", () => {
    const prices = {
      AAPL: makeTick("AAPL", 190.5, 189),
      GOOGL: makeTick("GOOGL", 175.25, 174),
    };
    const { getByTestId } = render(
      <Watchlist
        tickers={["AAPL", "GOOGL"]}
        prices={prices}
        selected={null}
        onSelect={() => {}}
        onMutate={() => {}}
      />,
    );
    expect(getByTestId("watchlist-row-AAPL")).toBeInTheDocument();
    expect(getByTestId("watchlist-row-GOOGL")).toBeInTheDocument();
  });

  it("computes session % from price vs. open_price", () => {
    const prices = { AAPL: makeTick("AAPL", 192, 190) }; // +1.0526%
    const { getByTestId } = render(
      <Watchlist
        tickers={["AAPL"]}
        prices={prices}
        selected={null}
        onSelect={() => {}}
        onMutate={() => {}}
      />,
    );
    expect(getByTestId("watchlist-chg-AAPL").textContent).toContain("+1.05%");
  });

  it("selects a row when clicked", () => {
    const onSelect = vi.fn();
    const { getByTestId } = render(
      <Watchlist
        tickers={["AAPL"]}
        prices={{ AAPL: makeTick("AAPL", 190, 189) }}
        selected={null}
        onSelect={onSelect}
        onMutate={() => {}}
      />,
    );
    fireEvent.click(getByTestId("watchlist-row-AAPL"));
    expect(onSelect).toHaveBeenCalledWith("AAPL");
  });

  it("calls addToWatchlist with uppercased input on submit", async () => {
    const onMutate = vi.fn();
    const { getByLabelText, getByText } = render(
      <Watchlist
        tickers={["AAPL"]}
        prices={{}}
        selected={null}
        onSelect={() => {}}
        onMutate={onMutate}
      />,
    );
    const input = getByLabelText(/add ticker/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "pltr" } });
    fireEvent.click(getByText("+"));
    await waitFor(() => {
      expect(api.addToWatchlist).toHaveBeenCalledWith("PLTR");
      expect(onMutate).toHaveBeenCalled();
    });
  });

  it("removes a ticker when the remove button is clicked", async () => {
    const onMutate = vi.fn();
    const { getByLabelText } = render(
      <Watchlist
        tickers={["AAPL"]}
        prices={{ AAPL: makeTick("AAPL", 190, 189) }}
        selected={null}
        onSelect={() => {}}
        onMutate={onMutate}
      />,
    );
    fireEvent.click(getByLabelText("Remove AAPL"));
    await waitFor(() => {
      expect(api.removeFromWatchlist).toHaveBeenCalledWith("AAPL");
      expect(onMutate).toHaveBeenCalled();
    });
  });
});
