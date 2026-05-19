import { describe, expect, it } from "vitest";
import { dirClass, fmtPercent, fmtSignedUSD, fmtUSD, pnlClass } from "@/lib/format";

describe("formatters", () => {
  it("formats USD with 2 decimals by default", () => {
    expect(fmtUSD(1234.5)).toBe("$1,234.50");
  });

  it("supports 0-decimal USD for compact contexts", () => {
    expect(fmtUSD(1234.56, 0)).toBe("$1,235");
  });

  it("formats percent with sign", () => {
    expect(fmtPercent(1.234)).toBe("+1.23%");
    expect(fmtPercent(-2.5)).toBe("-2.50%");
    expect(fmtPercent(0)).toBe("0.00%");
  });

  it("formats percent from a ratio when ratio flag is set", () => {
    expect(fmtPercent(0.05, true)).toBe("+5.00%");
  });

  it("formats signed USD with the typographer minus", () => {
    expect(fmtSignedUSD(-12.5)).toContain("$12.50");
    expect(fmtSignedUSD(-12.5)).toContain("−"); // U+2212
  });

  it("classifies P&L direction colors", () => {
    expect(pnlClass(1)).toBe("text-up");
    expect(pnlClass(-1)).toBe("text-down");
    expect(pnlClass(0)).toBe("text-flat");
  });

  it("classifies tick direction colors", () => {
    expect(dirClass("up")).toBe("text-up");
    expect(dirClass("down")).toBe("text-down");
    expect(dirClass("flat")).toBe("text-flat");
    expect(dirClass(null)).toBe("text-flat");
  });
});
