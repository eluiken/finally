import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { PriceCell } from "@/components/PriceCell";

describe("PriceCell", () => {
  it("renders an em-dash when price is null", () => {
    const { container } = render(<PriceCell price={null} />);
    expect(container.textContent).toContain("—");
  });

  it("formats price as USD with two decimals by default", () => {
    const { container } = render(<PriceCell price={123.4} />);
    expect(container.textContent).toContain("$123.40");
  });

  it("applies the flash-up animation class when price increases", () => {
    const { container, rerender } = render(<PriceCell price={100} />);
    rerender(<PriceCell price={101} />);
    const span = container.querySelector("span");
    expect(span?.className).toContain("animate-flash-up");
    expect(span?.getAttribute("data-flash")).toBe("up");
  });

  it("applies the flash-down animation class when price decreases", () => {
    const { container, rerender } = render(<PriceCell price={100} />);
    rerender(<PriceCell price={99} />);
    const span = container.querySelector("span");
    expect(span?.className).toContain("animate-flash-down");
    expect(span?.getAttribute("data-flash")).toBe("down");
  });

  it("uses compact (decimals-only) formatting when compact prop is set", () => {
    const { container } = render(<PriceCell price={50.123} compact />);
    expect(container.textContent).toContain("50.12");
    expect(container.textContent).not.toContain("$");
  });
});
