/**
 * Shared API types — kept in lockstep with the FastAPI response shapes in
 * backend/app/api/*.py. If anything changes server-side, update this file
 * first and let TypeScript surface the call sites.
 */

// ─── Market data (SSE) ─────────────────────────────────────────────────────

export type PriceDirection = "up" | "down" | "flat";

/**
 * One entry from the SSE `data:` payload. The payload itself is keyed
 * by ticker symbol, mapping to a PriceTick.
 */
export interface PriceTick {
  ticker: string;
  price: number;
  previous_price: number;
  /** Price recorded the first time this SSE connection saw the ticker. */
  open_price: number;
  /** Unix seconds. */
  timestamp: number;
  change: number;
  change_percent: number;
  direction: PriceDirection;
}

export type PricesPayload = Record<string, PriceTick>;

// ─── Portfolio ─────────────────────────────────────────────────────────────

export interface Position {
  ticker: string;
  quantity: number;
  avg_cost: number;
  current_price: number | null;
  market_value: number;
  unrealized_pnl: number;
  pnl_percent: number;
  updated_at: string;
}

export interface PortfolioResponse {
  cash: number;
  positions: Position[];
  positions_value: number;
  total_value: number;
}

export type TradeSide = "buy" | "sell";

export interface TradeRequest {
  ticker: string;
  side: TradeSide;
  quantity: number;
}

export interface TradeResult {
  trade_id: string;
  ticker: string;
  side: TradeSide;
  quantity: number;
  price: number;
  executed_at: string;
}

export interface PortfolioSnapshot {
  total_value: number;
  recorded_at: string;
}

export interface PortfolioHistoryResponse {
  snapshots: PortfolioSnapshot[];
}

// ─── Watchlist ─────────────────────────────────────────────────────────────

export interface WatchlistEntry {
  ticker: string;
  price: number | null;
  change: number | null;
  change_percent: number | null;
  direction: PriceDirection | null;
}

export interface WatchlistResponse {
  tickers: WatchlistEntry[];
}

// ─── Chat ──────────────────────────────────────────────────────────────────

export interface ChatRequestBody {
  message: string;
}

export interface ChatWatchlistChange {
  ticker: string;
  action: "add" | "remove";
}

export interface ChatResponse {
  message: string;
  trades: TradeResult[];
  errors: string[];
  watchlist_changes: ChatWatchlistChange[];
}

// ─── Connection status (frontend-only) ─────────────────────────────────────

export type ConnectionStatus = "connecting" | "connected" | "reconnecting" | "disconnected";
