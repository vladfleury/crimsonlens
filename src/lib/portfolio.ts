// Shared helpers and the pure portfolio ledger for the investment portfolio UI.
// No React and no imports, so the math can be tested on its own.

export const CURRENCY_SYMBOLS: Record<string, string> = { USD: "$", EUR: "€", PLN: "zł", BYN: "Br" };

// "$1,234.56", "€27.03"; negatives carry a true minus before the symbol.
export function fmtMoney(n: number, currency = "USD", decimals = 2): string {
  const sym = CURRENCY_SYMBOLS[currency] ?? currency + " ";
  const abs = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return (n < 0 ? "−" : "") + sym + abs;
}

// "+$1.29" / "−$27.15"
export function fmtSigned(n: number, currency = "USD", decimals = 2): string {
  return (n >= 0 ? "+" : "") + fmtMoney(n, currency, decimals);
}

export function fmtPct(n: number, decimals = 2): string {
  return (n >= 0 ? "+" : "−") + Math.abs(n).toFixed(decimals) + "%";
}

// Stable identity colors per holding rank (largest position first).
export function holdingColors(isDark: boolean): string[] {
  return isDark
    ? ["#2BB89D", "#8FA3BF", "#D9C27E", "#8FE6D4", "#A99BD9", "#6E7683"]
    : ["#188A74", "#1F2A3A", "#D6A636", "#7AD6C2", "#8E7CC3", "#9A9A9F"];
}

// ── Ledger ──────────────────────────────────────────────────────────────────
// Every row in investment_transactions is a buy or a sell (shares always
// positive). Transactions replay in date order, and within a day in the order
// they were entered (id). Sales are matched at AVERAGE COST: each sale removes
// avgCost × shares from the cost basis and books
//   realized = sale price × shares − sale fee − avgCost × shares.
// Buy fees are part of the cost basis, so they surface in realized/unrealized
// P/L, never as spending. Each sale's realized P/L is frozen in USD at the
// rate stored on the row (fx_rate), so later FX moves never re-value it.

export type TxSide = "buy" | "sell";

export interface LedgerTx {
  id: number;
  date: string; // YYYY-MM-DD
  ticker: string;
  currency: string;
  price: number | string; // numeric columns arrive as strings from PostgREST
  shares: number | string;
  fee?: number | string | null;
  side?: string | null; // null/undefined = buy (rows from before sells existed)
  quote_symbol?: string | null;
  fx_rate?: number | string | null; // sells: USD per 1 unit of currency when logged
}

export interface Quote {
  price: number;
  currency: string;
  name: string | null;
  asOf: number;
}

export interface Position {
  ticker: string;
  currency: string; // from the latest buy
  symbol: string; // quote symbol from the latest buy
  shares: number; // open shares
  cost: number; // native cost basis of the open shares
  realized: number; // native realized P/L of all sales
  sharesSold: number;
  sales: number;
}

export interface SaleResult {
  id: number;
  ticker: string;
  currency: string;
  date: string;
  price: number;
  shares: number; // shares on the sale row
  heldBefore: number; // shares held just before this sale
  matched: number; // shares actually matched (= shares unless oversold)
  avgCost: number; // native cost per share just before this sale
  proceeds: number; // native: price × matched − fee
  costBasis: number; // native: avgCost × matched
  realized: number; // native: proceeds − costBasis
  fxRate: number | null; // USD per 1 unit of currency, frozen on the row
  oversold: boolean; // sale exceeds the shares held at that point
}

export interface Ledger {
  positions: Record<string, Position>; // every ticker ever traded, open or closed
  sales: Record<number, SaleResult>;
}

// Share quantities are stored with 8 decimals; anything below this is dust.
export const SHARE_EPS = 1e-6;

const num = (v: number | string | null | undefined) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function isSell(tx: { side?: string | null }): boolean {
  return String(tx.side ?? "buy").toLowerCase() === "sell";
}

// Yahoo symbol for a position: explicit override, else EUR listings on Xetra.
export function quoteSymbolFor(tx: { ticker: string; currency: string; quote_symbol?: string | null }): string {
  if (tx.quote_symbol) return tx.quote_symbol.toUpperCase();
  const t = tx.ticker.toUpperCase();
  return tx.currency === "EUR" ? `${t}.DE` : t;
}

export function replayOrder<T extends { id: number; date: string }>(txs: T[]): T[] {
  return [...txs].sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.id - b.id));
}

export function computeLedger(txs: LedgerTx[]): Ledger {
  const positions: Record<string, Position> = {};
  const sales: Record<number, SaleResult> = {};

  for (const tx of replayOrder(txs)) {
    const ticker = tx.ticker.trim().toUpperCase();
    const price = num(tx.price);
    const shares = num(tx.shares);
    const fee = num(tx.fee);
    let pos = positions[ticker];
    if (!pos) {
      pos = { ticker, currency: tx.currency, symbol: quoteSymbolFor(tx), shares: 0, cost: 0, realized: 0, sharesSold: 0, sales: 0 };
      positions[ticker] = pos;
    }

    if (!isSell(tx)) {
      pos.shares += shares;
      pos.cost += price * shares + fee;
      pos.currency = tx.currency;
      pos.symbol = quoteSymbolFor(tx);
      continue;
    }

    const heldBefore = pos.shares;
    const avgCost = heldBefore > SHARE_EPS ? pos.cost / heldBefore : 0;
    const oversold = shares > heldBefore + SHARE_EPS;
    const closes = shares >= heldBefore - SHARE_EPS; // sells everything that is left
    const matched = closes ? Math.max(heldBefore, 0) : shares;
    const costBasis = closes ? Math.max(pos.cost, 0) : avgCost * matched;
    // An oversold row only books the part that was actually held (fee pro rata);
    // the UI blocks saving such rows, this just keeps the math sane.
    const feeBooked = shares > 0 ? fee * Math.min(1, matched / shares) : fee;
    const proceeds = price * matched - feeBooked;
    const realized = proceeds - costBasis;

    pos.shares = closes ? 0 : heldBefore - matched;
    pos.cost = closes ? 0 : pos.cost - costBasis;
    pos.realized += realized;
    pos.sharesSold += matched;
    pos.sales += 1;

    const fx = tx.fx_rate == null || tx.fx_rate === "" ? null : num(tx.fx_rate);
    sales[tx.id] = {
      id: tx.id, ticker, currency: pos.currency, date: tx.date, price, shares,
      heldBefore, matched, avgCost, proceeds, costBasis, realized,
      fxRate: fx !== null && fx > 0 ? fx : null, oversold,
    };
  }

  return { positions, sales };
}

// ── Portfolio summary (what the dashboard, widget and Portfolio tab show) ──

export interface PortfolioHolding {
  ticker: string;
  currency: string; // native currency of the position
  symbol: string; // quote symbol used for pricing
  shares: number; // open shares
  cost: number; // native cost basis of the open shares
  price: number | null; // latest native price, null while unpriced
  value: number; // native; falls back to cost while unpriced
  gain: number; // native, unrealized
  costUsd: number;
  valueUsd: number;
  gainUsd: number;
  share: number; // 0-100, of total value
  priced: boolean;
}

export interface RealizedByTicker {
  ticker: string;
  currency: string;
  sharesSold: number;
  sales: number;
  realized: number; // native
  realizedUsd: number;
  open: boolean;
}

export interface PortfolioSummary {
  holdings: PortfolioHolding[]; // open positions only, largest first
  totalCostUsd: number; // cost basis of open positions
  totalValueUsd: number; // market value of open positions
  gainUsd: number; // unrealized
  gainPct: number; // unrealized, of cost basis
  realizedUsd: number; // all-time realized from sales
  totalGainUsd: number; // unrealized + realized: what the expense math strips out
  realized: RealizedByTicker[];
  sales: Record<number, SaleResult>;
  hasSales: boolean;
  oversoldCount: number;
  quotes: Record<string, Quote>;
  quotesUpdatedAt: number | null;
  hasPositions: boolean;
}

export function buildPortfolio(
  txs: LedgerTx[],
  quotes: Record<string, Quote>,
  toUsd: (amount: number, currency: string) => number,
  quotesUpdatedAt: number | null = null
): PortfolioSummary {
  const ledger = computeLedger(txs);
  const all = Object.values(ledger.positions);

  const rows = all
    .filter((p) => p.shares > SHARE_EPS)
    .map((p) => {
      const q = quotes[p.symbol];
      const price = q && q.price > 0 ? q.price : null;
      const value = price !== null ? price * p.shares : p.cost;
      const gain = value - p.cost;
      const costUsd = toUsd(p.cost, p.currency);
      const valueUsd = toUsd(value, p.currency);
      return {
        ticker: p.ticker, currency: p.currency, symbol: p.symbol, shares: p.shares, cost: p.cost,
        price, value, gain, costUsd, valueUsd, gainUsd: valueUsd - costUsd, share: 0, priced: price !== null,
      };
    });
  const totalValueUsd = rows.reduce((s, r) => s + r.valueUsd, 0);
  const totalCostUsd = rows.reduce((s, r) => s + r.costUsd, 0);
  const holdings: PortfolioHolding[] = rows
    .map((r) => ({ ...r, share: totalValueUsd > 0 ? (r.valueUsd / totalValueUsd) * 100 : 0 }))
    .sort((a, b) => b.valueUsd - a.valueUsd);
  const gainUsd = totalValueUsd - totalCostUsd;

  // Realized P/L in USD, per sale at its frozen rate (live rate only for a row without one).
  const saleList = Object.values(ledger.sales);
  const realizedUsdByTicker: Record<string, number> = {};
  for (const s of saleList) {
    const usd = s.fxRate !== null ? s.realized * s.fxRate : toUsd(s.realized, s.currency);
    realizedUsdByTicker[s.ticker] = (realizedUsdByTicker[s.ticker] ?? 0) + usd;
  }
  const realized: RealizedByTicker[] = all
    .filter((p) => p.sales > 0)
    .map((p) => ({
      ticker: p.ticker, currency: p.currency, sharesSold: p.sharesSold, sales: p.sales,
      realized: p.realized, realizedUsd: realizedUsdByTicker[p.ticker] ?? 0, open: p.shares > SHARE_EPS,
    }))
    .sort((a, b) => Math.abs(b.realizedUsd) - Math.abs(a.realizedUsd));
  const realizedUsd = realized.reduce((s, r) => s + r.realizedUsd, 0);

  return {
    holdings,
    totalCostUsd,
    totalValueUsd,
    gainUsd,
    gainPct: totalCostUsd > 0 ? (gainUsd / totalCostUsd) * 100 : 0,
    realizedUsd,
    totalGainUsd: gainUsd + realizedUsd,
    realized,
    sales: ledger.sales,
    hasSales: saleList.length > 0,
    oversoldCount: saleList.filter((s) => s.oversold).length,
    quotes,
    quotesUpdatedAt,
    hasPositions: holdings.length > 0,
  };
}

// For the add/edit/delete flows: which sales would exceed holdings if `txs`
// were the ledger. Returns them oldest first.
export function oversoldSales(txs: LedgerTx[]): SaleResult[] {
  return replayOrder(Object.values(computeLedger(txs).sales)).filter((s) => s.oversold);
}

// Most shares the sale row `saleId` in `txs` can sell without making it or any
// later sale of the same ticker exceed the shares held at that point.
export function maxSellable(txs: LedgerTx[], saleId: number): number {
  const probe = txs.map((t) => (t.id === saleId ? { ...t, shares: 0 } : t));
  const order = replayOrder(probe);
  const at = order.findIndex((t) => t.id === saleId);
  if (at < 0) return 0;
  const ticker = order[at].ticker.trim().toUpperCase();
  const { sales } = computeLedger(probe);
  let max = sales[saleId]?.heldBefore ?? 0;
  for (const t of order.slice(at + 1)) {
    if (!isSell(t) || t.ticker.trim().toUpperCase() !== ticker) continue;
    const s = sales[t.id];
    if (s) max = Math.min(max, s.heldBefore - s.shares); // every later holding shrinks by what this row sells
  }
  return Math.max(0, max);
}
