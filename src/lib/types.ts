export type SystemMode = 'paper' | 'ready' | 'live' | 'emergency';

export interface SystemState {
  id: number;
  mode: SystemMode;
  kill_switch: boolean;
  live_trading_enabled: boolean;
  updated_at: string;
}

export interface Platform {
  id: string;
  name: string;
  api_key: string | null;
  api_secret: string | null;
  environment: 'testnet' | 'live';
  read_perm: boolean;
  trade_perm: boolean;
  withdraw_perm: boolean;
  connection_status: 'connected' | 'disconnected' | 'error' | 'testing';
  exchange: 'binance' | 'manual';
  last_check_error: string | null;
  last_checked_at: string | null;
  created_at: string;
}

/** Platform fields safe to return to the browser. The API secret is never selected. */
export type PlatformPublic = Omit<Platform, 'api_secret'>;

export interface Market {
  id: string;
  symbol: string;
  timeframe: string;
  spread: number | null;
  liquidity: number | null;
  enabled: boolean;
  created_at: string;
}

export interface Candle {
  id: string;
  symbol: string;
  timeframe: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  opened_at: string;
}

export interface PriceAlert {
  id: string;
  symbol: string;
  condition: 'above' | 'below';
  target_price: number;
  active: boolean;
  triggered_at: string | null;
  created_at: string;
}

export interface OrderBookLevel {
  price: number;
  quantity: number;
}

export interface OrderBook {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  best_bid: number | null;
  best_ask: number | null;
  spread_pct: number | null;
}

export interface MarketDataResponse {
  symbol: string;
  timeframe: string;
  price: number | null;
  indicators: {
    sma20?: number | null;
    sma50?: number | null;
    rsi14?: number | null;
    macd?: number | null;
    macd_signal?: number | null;
    bollinger?: { upper: number; lower: number; mid: number } | null;
  } | null;
  order_book?: OrderBook | null;
  klines: { open: number; high: number; low: number; close: number; volume: number; opened_at: string }[] | null;
  triggered_alerts?: { symbol: string; condition: string; target: number; price: number }[];
  circuit_breaker_triggered?: boolean;
  source: string;
  error?: string;
}

export interface Strategy {
  id: string;
  name: string;
  version: string;
  status: 'draft' | 'backtesting' | 'paper' | 'production' | 'retired';
  entry_rules: string | null;
  exit_rules: string | null;
  stop_loss_pct: number | null;
  take_profit_pct: number | null;
  trailing_stop_pct: number | null;
  backtest_results: {
    total_trades?: number;
    win_rate?: number;
    profit_factor?: number;
    max_drawdown_pct?: number;
    total_return_pct?: number;
    final_equity?: number;
    data_points?: number;
    symbol?: string;
    timeframe?: string;
    strategy_kind?: string;
    buy_hold_return_pct?: number;
    alpha_pct?: number;
    expectancy_pct?: number;
    average_win_pct?: number;
    average_loss_pct?: number;
    exposure_pct?: number;
    sharpe_ratio?: number | null;
    equity_curve?: number[];
    trades?: {
      entryIndex: number;
      exitIndex: number;
      entryPrice: number;
      exitPrice: number;
      returnPct: number;
      reason: string;
    }[];
  } | null;
  approved: boolean;
  auto_copy: boolean;
  created_at: string;
}

export interface AiSignal {
  id: string;
  strategy_id: string | null;
  symbol: string;
  direction: 'long' | 'short' | 'neutral';
  confidence: number;
  reasons: string | null;
  proposed_action: string | null;
  risk_engine_decision: 'pending' | 'approved' | 'rejected' | 'modified';
  risk_engine_reason: string | null;
  created_at: string;
}

export interface RiskLimits {
  id: number;
  max_order_size: number;
  max_exposure: number;
  max_daily_loss_pct: number;
  max_slippage_pct: number;
  max_orders_per_hour: number;
  circuit_breaker_enabled: boolean;
  circuit_breaker_threshold_pct: number;
  // Added by the paper-atomic-ledger consolidation migration. Optional in
  // the type so a not-yet-migrated database fails visibly in the UI instead
  // of crashing; the RPC applies the same defaults server-side.
  max_weekly_loss_pct?: number;
  max_open_positions?: number;
  max_symbol_exposure_pct?: number;
  risk_per_trade_pct?: number;
  min_reward_risk?: number;
  updated_at: string;
}

export interface Order {
  id: string;
  platform_id: string | null;
  symbol: string;
  side: 'buy' | 'sell';
  order_type: 'market' | 'limit' | 'stop';
  quantity: number;
  price: number | null;
  stop_price: number | null;
  exchange_order_id: string | null;
  status: 'pending' | 'filled' | 'cancelled' | 'rejected';
  mode: 'paper' | 'live';
  created_at: string;
}

export interface PaperAccount {
  id: number;
  starting_balance: number;
  balance: number;
  equity: number;
  updated_at: string;
}

export interface PaperPosition {
  id: string;
  symbol: string;
  side: 'long' | 'short';
  quantity: number;
  entry_price: number;
  current_price: number | null;
  pnl: number;
  status: 'open' | 'closed';
  opened_at: string;
  closed_at: string | null;
  client_order_id?: string | null;
  stop_loss_price?: number | null;
  take_profit_price?: number | null;
}

export interface AuditLog {
  id: string;
  category: string;
  action: string;
  details: Record<string, unknown> | null;
  severity: 'info' | 'warning' | 'critical';
  created_at: string;
}

export interface Alert {
  id: string;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical';
  read: boolean;
  created_at: string;
}

export interface SecuritySettings {
  id: number;
  session_timeout_minutes: number;
  require_admin_pin: boolean;
  two_fa_enabled: boolean;
  ip_allowlist: string[];
  webhook_url: string | null;
  webhook_enabled: boolean;
  updated_at: string;
}

export interface GithubUpdate {
  id: string;
  title: string;
  source_url: string | null;
  stage:
    | 'verify'
    | 'secrets_scan'
    | 'static_analysis'
    | 'deps_check'
    | 'tests'
    | 'backtest'
    | 'paper'
    | 'approval'
    | 'deployed';
  status: 'pending' | 'passed' | 'failed' | 'approved' | 'deployed';
  notes: string | null;
  created_at: string;
}
