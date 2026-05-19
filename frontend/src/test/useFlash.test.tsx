import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { useFlash } from "@/hooks/useFlash";

function Probe({ value }: { value: number | null }) {
  const flash = useFlash(value, 100);
  return <div data-testid="probe">{flash ?? "none"}</div>;
}

describe("useFlash", () => {
  it("returns null on first observation (no direction known yet)", () => {
    const { getByTestId } = render(<Probe value={100} />);
    expect(getByTestId("probe").textContent).toBe("none");
  });

  it("returns 'up' when value increases", () => {
    const { getByTestId, rerender } = render(<Probe value={100} />);
    rerender(<Probe value={101} />);
    expect(getByTestId("probe").textContent).toBe("up");
  });

  it("returns 'down' when value decreases", () => {
    const { getByTestId, rerender } = render(<Probe value={50} />);
    rerender(<Probe value={49.5} />);
    expect(getByTestId("probe").textContent).toBe("down");
  });

  it("clears the flash after the duration", async () => {
    vi.useFakeTimers();
    try {
      const { getByTestId, rerender } = render(<Probe value={10} />);
      rerender(<Probe value={11} />);
      expect(getByTestId("probe").textContent).toBe("up");
      await act(async () => {
        vi.advanceTimersByTime(150);
      });
      expect(getByTestId("probe").textContent).toBe("none");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing when value is null", () => {
    const { getByTestId, rerender } = render(<Probe value={null} />);
    rerender(<Probe value={null} />);
    expect(getByTestId("probe").textContent).toBe("none");
  });
});
