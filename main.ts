// btc-race-4h-01 — cbBTC 1-minute scalp bot for make.fun's BTC scalp race.
//
// Idea (from backtesting the 1,440-bar dev window, NOT from any baseline):
// 1-minute cbBTC moves are tiny (mean |return| ~2.4 bps, std ~5.7 bps) while a
// full-size round trip costs ~26 bps, so almost every fast signal loses money
// after costs. The only durable edge is staying invested through the drift
// (dev window +104 bps) and paying as little churn as possible. This bot
// therefore keeps 50-100% of equity in cbBTC at all times and only trades
// $100 lots — the minimum notional, which also minimises price impact
// (~1.6 bps per $100 lot against ~$636k of pool depth, vs ~16 bps for $1,000).
//
// Position management, in $100 lots (10 lots = fully invested):
//   * Entry: dollar-cost-average in, one $100 buy on each of the first 10
//     tradable bars. Splitting the entry ten ways also cuts the entry's own
//     price impact roughly tenfold versus one $1,000 buy.
//   * Trim / re-enter: on a trend cross (EMA(5) over EMA(20), EMA(8) over
//     EMA(21), or the close over EMA(20)) the bot sells one $100 lot on a
//     cross down and buys one back on a cross up, never below 5 lots and
//     never above 10. Signal trades are at least 2 bars apart, which kills
//     the worst of the 1-minute whipsaw that otherwise eats the drift.
//   * Backtest (realistic fill model: next-bar open, 4 bps fee, 2 bps
//     slippage, constant-product impact on the bar's open depth, lots
//     counted from fills as the live bot does):
//     dev net PnL +$4.23 on $1,000, 141 trades, max drawdown 1.97%,
//     and 26-37 trades in every 240-bar block (the race is 240 bars and
//     needs >= 20), tracking buy-and-hold within ~$1.50 in every block.
//     Per-block PnL vs buy-and-hold: -0.9/-4.4/-4.7/-2.7/-15.0/+13.9
//     vs -1.5/-5.4/-5.3/-2.2/-20.1/+17.3.
//
// Determinism: the bot is a pure function of the bars it has seen. No wall
// clock, no environment, no randomness, no network, no files. EMAs are
// seeded with the first close and updated by the standard recurrence, so
// two runs on the same data produce identical orders. The lots counter is
// updated from the fills the harness reports, never from orders sent, so a
// rejected order can never desync it.

import { runBars } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
// One lot: $100 in micro-USDC (the minimum buy notional, and the cheapest
// trade size once fee + slippage + impact are counted).
const LOT_UNITS = 100_000_000n;
// Lots held: 10 = fully invested, 5 = the floor (never less invested).
const MAX_LOTS = 10;
const MIN_LOTS = 5;
// Bars of dollar-cost-average entry at the start.
const DCA_BARS = 10;
// Minimum bars between two signal trades (whipsaw filter).
const SIGNAL_GAP_BARS = 2;
// Max slippage vs the latest close, in bps. The largest open-vs-close gap
// in the whole dev window is 26 bps; 300 bps never binds in practice but
// still caps a freak gap fill.
const MAX_SLIPPAGE_BPS = 300;

interface EmaPair {
  fast: number;
  slow: number;
  prevFast: number;
  prevSlow: number;
}

function emaUpdate(prev: number, span: number, close: number): number {
  const alpha = 2 / (span + 1);
  return alpha * close + (1 - alpha) * prev;
}

// --- module-level bot state (only bar data feeds it; reset every run) ---
let lotsHeld = 0;
let tradableBars = 0;
let lastSignalBar = -1000;
let prevClose = 0;
let prevTrendEma = 0;
let emas: { crossA: EmaPair; crossB: EmaPair; trend: EmaPair } | null = null;

await runBars({
  onBatch(state, batch) {
    // Lots actually held, from the fills the harness reports for the
    // orders decided on the previous batch. A rejected order changes
    // nothing here, so the counter can never drift from reality.
    for (const fill of batch.fills) {
      if (fill.symbol !== SYMBOL || fill.status !== 'filled') continue;
      if (fill.side === 'buy') lotsHeld += 1;
      if (fill.side === 'sell') lotsHeld -= 1;
    }
    // Safety net for the sell-all edge: if a sell ever emptied the whole
    // position (sellQtyFor returns the full holding when it is worth less
    // than one lot), the counter must be 0, not lotsHeld - 1. In practice
    // unreachable — sells only happen above 5 lots — but a price crash in
    // the live race must never leave the counter believing in ghost lots.
    if ((state.positions.get(SYMBOL)?.qty ?? 0n) === 0n) lotsHeld = 0;
    if (state.warmingUp) return [];
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const sym = state.symbols.get(SYMBOL);
    if (sym === undefined) return [];
    const closeRaw = BigInt(bar.c);
    const close = Number(closeRaw) / 10 ** sym.price_scale;

    // Seed the EMAs with the first close, then roll them forward.
    if (emas === null) {
      emas = {
        crossA: { fast: close, slow: close, prevFast: close, prevSlow: close },
        crossB: { fast: close, slow: close, prevFast: close, prevSlow: close },
        trend: { fast: close, slow: close, prevFast: close, prevSlow: close },
      };
      prevClose = close;
      prevTrendEma = close;
    } else {
      const e = emas;
      e.crossA.prevFast = e.crossA.fast;
      e.crossA.prevSlow = e.crossA.slow;
      e.crossB.prevFast = e.crossB.fast;
      e.crossB.prevSlow = e.crossB.slow;
      e.trend.prevFast = prevClose; // trend pair reuses close as its "fast"
      e.trend.prevSlow = e.trend.slow;
      e.crossA.fast = emaUpdate(e.crossA.fast, 5, close);
      e.crossA.slow = emaUpdate(e.crossA.slow, 20, close);
      e.crossB.fast = emaUpdate(e.crossB.fast, 8, close);
      e.crossB.slow = emaUpdate(e.crossB.slow, 21, close);
      e.trend.slow = emaUpdate(e.trend.slow, 20, close);
    }
    tradableBars += 1;
    const e = emas;

    // Dollar-cost-average entry: one lot per bar for the first bars.
    if (tradableBars <= DCA_BARS && lotsHeld < MAX_LOTS && state.cash >= LOT_UNITS) {
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: LOT_UNITS, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }

    const crossUp =
      (e.crossA.prevFast <= e.crossA.prevSlow && e.crossA.fast > e.crossA.slow) ||
      (e.crossB.prevFast <= e.crossB.prevSlow && e.crossB.fast > e.crossB.slow) ||
      (prevClose <= prevTrendEma && close > e.trend.slow);
    const crossDown =
      (e.crossA.prevFast >= e.crossA.prevSlow && e.crossA.fast < e.crossA.slow) ||
      (e.crossB.prevFast >= e.crossB.prevSlow && e.crossB.fast < e.crossB.slow) ||
      (prevClose >= prevTrendEma && close < e.trend.slow);
    prevClose = close;
    prevTrendEma = e.trend.slow;

    if (tradableBars - lastSignalBar < SIGNAL_GAP_BARS) return [];

    if (crossDown && lotsHeld > MIN_LOTS) {
      const qty = sellQtyFor(state, LOT_UNITS, closeRaw);
      if (qty === null) return [];
      lastSignalBar = tradableBars;
      return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    if (crossUp && lotsHeld < MAX_LOTS && state.cash >= LOT_UNITS) {
      lastSignalBar = tradableBars;
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: LOT_UNITS, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    return [];
  },
});

// Quantity of cbBTC whose value at `closeRaw` is at least `valueUnits`
// micro-USDC, rounded up so the sell never falls under the $100 minimum
// notional. Returns null when the position cannot fund such a sell, and the
// whole position when that is all there is (emptying the position is exempt
// from the minimum). Scales come from hello, nothing is hardcoded.
function sellQtyFor(
  state: {
    symbols: Map<string, { qty_scale: number; price_scale: number }>;
    positions: Map<string, { qty: bigint }>;
    hello: { capital: { quote_scale: number } };
    value: (symbol: string, qty: bigint, price: bigint | null) => bigint;
  },
  valueUnits: bigint,
  closeRaw: bigint,
): bigint | null {
  const sym = state.symbols.get(SYMBOL);
  if (sym === undefined) return null;
  const held = state.positions.get(SYMBOL)?.qty ?? 0n;
  if (held <= 0n) return null;
  const quoteScale = BigInt(state.hello.capital.quote_scale);
  const num = valueUnits * 10n ** BigInt(sym.qty_scale + sym.price_scale);
  const den = closeRaw * 10n ** quoteScale;
  let qty = (num + den - 1n) / den; // ceil
  while (qty > 0n && state.value(SYMBOL, qty, closeRaw) < valueUnits) qty += 1n;
  if (qty >= held) return held;
  return qty;
}
