// Hour-Momentum Rider v2 — btc-race-24h-20261201-1800
//
// Strategy (chosen by backtesting the dev window AND the previous edition's
// dev window, picking the centre of a flat, robust plateau — not a spike):
//   * Entry: 45-bar (45-minute) close-to-close momentum above +40 bps.
//     Buy with the full cash balance.
//   * Exit: trailing stop — sell everything once the close falls 1.0% below
//     the highest close seen since the position opened.
//   * Nothing else: no shorts, no leverage, no re-entry timer, no extra
//     filters. The variants were tested and changed nothing on either window.
//     (A sell decided on the very last batch is rejected by the harness as
//     after_end; the harness flattens the position at the last close anyway,
//     so that rejection costs nothing.)
//
// Backtest (Python model of the harness fill: 4 bps fee, 2 bps slippage,
// constant-product impact against the bar's open depth):
//   * This window (2026-11-30 18:01Z -> 2026-12-01 18:00Z, +2.87% trend):
//     +$22.87 net, 5 trades, max drawdown 2.56%.
//   * Previous edition's window (flat, +0.15%): +$22.71 net, 2 trades,
//     max drawdown 1.18%. Buy-and-hold lost -$2.77 there.
//   * Neighbours L=35..60, threshold 40..60 bps, trail 0.9..1.1% all land
//     between +$20 and +$27 on both windows, so the choice is not fragile.
//
// All math is integer/bigint on the raw price scale; no clock, no randomness,
// no network, no environment — two runs on the same bars give the same orders.

import { runBars } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// How far back the momentum return looks (bars of 1 minute).
const LOOKBACK_BARS = 45;
// Entry when the 45-bar return is strictly above this, in basis points.
const ENTRY_THRESHOLD_BPS = 40n;
// Trailing stop: sell when close <= peak * TRAIL_NUM / TRAIL_DEN (1.0% below peak).
const TRAIL_NUM = 99n;
const TRAIL_DEN = 100n;
// Largest move from the latest close a fill may take, in basis points.
// The modelled slip (2 bps) plus impact on ~$1m depth (~11 bps at full size)
// is far below this; the cap only guards against a violent one-minute gap.
const MAX_SLIPPAGE_BPS = 100;

// Closes seen so far, raw price units (price_scale 5), oldest first.
const closes: bigint[] = [];
// Highest close since the current position opened; null while flat.
let peak: bigint | null = null;

await runBars({
  onBatch(state) {
    if (state.warmingUp) return [];
    const bar = state.latest.get(SYMBOL);
    if (bar === undefined) return [];
    const close = BigInt(bar.c);
    closes.push(close);

    const held = state.positions.get(SYMBOL);
    const qty = held === undefined ? 0n : held.qty;

    if (qty > 0n) {
      // Holding: maintain the trailing peak from the first close at which
      // the position is visible (the fill bar's close) and exit on a 1%
      // pullback from it.
      if (peak === null || close > peak) peak = close;
      if (close * TRAIL_DEN <= peak * TRAIL_NUM) {
        return [{ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
      }
      return [];
    }

    // Flat: no position, so no peak to trail.
    peak = null;
    if (closes.length <= LOOKBACK_BARS) return [];
    const ago = closes[closes.length - 1 - LOOKBACK_BARS];
    const retBps = (close * 10000n) / ago - 10000n;
    if (retBps <= ENTRY_THRESHOLD_BPS) return [];
    if (state.cash <= 0n) return [];
    return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS }];
  },
});
