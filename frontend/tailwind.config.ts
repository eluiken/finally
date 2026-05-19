import type { Config } from "tailwindcss";

/**
 * Custom dark "trading floor" palette.
 *
 * The aesthetic mixes three families:
 *   - chrome   : grays for borders, panels, dividers
 *   - signal   : up (green), down (red), flat
 *   - brand    : the three project accents (yellow, blue, purple)
 */
const config: Config = {
  content: [
    "./src/app/**/*.{ts,tsx}",
    "./src/components/**/*.{ts,tsx}",
    "./src/hooks/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Backgrounds — never pure black
        bg: {
          base: "#0d1117",
          panel: "#131822",
          sunken: "#0a0e15",
          raised: "#1a2030",
          hover: "#1f2638",
        },
        // Chrome (borders, dividers, low-emphasis text)
        chrome: {
          border: "#262d3d",
          divider: "#1c2230",
          muted: "#6b7693",
          text: "#aeb6c9",
          bright: "#e5e9f2",
        },
        // Signal — up/down/flat
        up: {
          DEFAULT: "#3fb950",
          dim: "#1f5e2a",
          glow: "rgba(63,185,80,0.18)",
        },
        down: {
          DEFAULT: "#f85149",
          dim: "#5e1f1f",
          glow: "rgba(248,81,73,0.18)",
        },
        flat: "#7c869b",
        // Brand
        brand: {
          yellow: "#ecad0a",
          blue: "#209dd7",
          purple: "#753991",
        },
      },
      fontFamily: {
        // Headings and brand
        display: ["var(--font-display)", "Georgia", "serif"],
        // Body / chrome
        sans: ["var(--font-sans)", "ui-sans-serif", "system-ui"],
        // Numerics, tables, tickers
        mono: ["var(--font-mono)", "ui-monospace", "SFMono-Regular", "monospace"],
      },
      fontSize: {
        // Tighter scale for data density
        "2xs": ["10px", "12px"],
        xs: ["11px", "14px"],
        sm: ["12px", "16px"],
        base: ["13px", "18px"],
      },
      letterSpacing: {
        widest: "0.18em",
      },
      keyframes: {
        flashUp: {
          "0%": { backgroundColor: "rgba(63,185,80,0.45)" },
          "100%": { backgroundColor: "rgba(63,185,80,0)" },
        },
        flashDown: {
          "0%": { backgroundColor: "rgba(248,81,73,0.45)" },
          "100%": { backgroundColor: "rgba(248,81,73,0)" },
        },
        pulseDot: {
          "0%,100%": { opacity: "1", transform: "scale(1)" },
          "50%": { opacity: "0.45", transform: "scale(0.85)" },
        },
        shimmer: {
          "0%": { backgroundPosition: "200% 0" },
          "100%": { backgroundPosition: "-200% 0" },
        },
        scan: {
          "0%": { transform: "translateY(-100%)" },
          "100%": { transform: "translateY(100%)" },
        },
      },
      animation: {
        "flash-up": "flashUp 600ms ease-out",
        "flash-down": "flashDown 600ms ease-out",
        "pulse-dot": "pulseDot 1.6s ease-in-out infinite",
        shimmer: "shimmer 1.6s linear infinite",
        scan: "scan 8s linear infinite",
      },
    },
  },
  plugins: [],
};

export default config;
