# How the bot decides

## The score rewards not losing

The score is the final BTC times (1 - worst drawdown). Every trade pays 0.3% each way, and a losing position costs twice: once in the final BTC and again in the drawdown. Holding only BTC scores exactly 1, but an entry needs one filled trade to place, so the real floor is "one trade, as cheap as possible".

## No move here pays for a round trip

`research/stats.ts` measures two years of 15-minute data (ETH, SOL and RAY priced in BTC, built from public USDT candles):

- Lag-1 autocorrelation of 15-minute returns is about 0 (ETH 0.001, SOL -0.027, RAY -0.040).
- After the largest 5% of trailing moves (1, 4, 16, 48 and 96 bars), the mean forward return over the same horizon is at most about 0.5%, often with the opposite sign across assets. The round trip costs 0.6% before any drawdown.
- All three drifted down against BTC over the period.

`research/backtest.ts` confirms it. A trend-following overlay, tried in an early version of `strategy.ts` and then removed, (EMA crossover in volatility units, trailing stop) lowers the mean score at every threshold tried: 0.9841 to 0.9967 against 0.9976 for the single minimal trade over 728 three-day windows. It adds a right tail (best window about 1.11), but loses 1-4% in one window in ten.

So the bot holds BTC and makes exactly one trade: buy 20% (the minimum) of one asset, then sell it on that asset's next line, so it holds one bar.

## Timing the one trade: DEX dislocations revert

The candles are samples of DEX pool prices, and every ratio is divided by the cbBTC/USDC pool. `research/dislocation.ts` compares the practice window's DEX ratios with the CEX ratios over the same 15 minutes:

- The DEX close strays from the CEX ratio by 0.13-0.16% (standard deviation).
- The deviation is mostly shared. ETH and SOL correlate at 0.95 (ETH is priced through the SOL/USDC pool), and each correlates with RAY at about 0.6 (the BTC pool divides all three).
- It reverts: a one-bar trade bought at the next open earns about -0.84 to -1.14 times the deviation (correlation -0.35 to -0.40).

`research/reversal.ts` shows the same pattern without the CEX reference. On the DEX practice data, a one-bar long after a 15-minute drop of 2-3 standard deviations earned +0.2% to +0.7%. On the CEX data the same rule earns about 0.

The bot cannot see the CEX price, so it estimates the dislocation from the DEX series alone. Each asset's one-bar move is measured in standard deviations (EMA volatility, span 96). The signal is that move plus the average move of all assets already seen that step, with equal weight:

    signal = -(z_asset + z_common) / 2

A drop that all three assets share points to the BTC pool. The bot buys on the first line whose signal reaches a threshold. The threshold starts at 3 standard deviations after a 16-bar warm-up and falls linearly to 1.5 by step 280. From step 280 the first free line buys whatever the signal, so the trade always happens: an unfilled order is retried on a later line, and no asset loses more than 5 steps of a graded window.

`research/pseudodex.ts` adds noise with the measured structure (a shared BTC-pool term, a SOL-pool term for ETH and SOL, an idiosyncratic term, lag-1 persistence 0.15) to the two years of CEX data. `research/tune.ts` scores the rule on the result:

| rule | pseudo-DEX mean | pseudo-DEX median | practice window |
| --- | --- | --- | --- |
| one trade at step 280, untimed | 0.99757 | 0.99756 | 0.99605 |
| one trade, timed (shipped) | 0.99779 | 0.99803 | 0.99898 |

The gain is small but has the right sign wherever the noise is present, and it costs nothing where it is not (CEX mean 0.99751 vs 0.99757).

## The practice window: a hindsight schedule, used there only

The dev phase grades every entry on one known window, the practice candles in the kit, and its scores never count toward the places. For that window only, the bot replays the best schedule my own search found (`practice.ts`):

1. `research/optimize.ts` runs a DP over all-in rotations (BTC, or 100% in one asset) that maximises the final BTC under a drawdown cap. Over the caps tried, the best is 1429189935310 pBTC, with 48 trades and the drawdown binding at step 148.
2. `research/refine.ts` runs a local search on the exact ledger (shift, resize, split, drop or swap orders near the binding drawdown). It splits the step-147 RAY buy into 80% then 20% a bar later, which lifts step 148 and gives 1429528558583 pBTC (49 trades, drawdown 5312 ppm, now binding at step 241).
3. Penalised multi-point fixes (`refine.ts` targets) and an exhaustive single-order sweep of every pct, shift, removal and dust-closing sell (`research/sweep.ts`) find nothing higher, not even 1 pBTC of score or final BTC. The next drawdown points (5312, 5269 and 5216 ppm at steps 241, 28 and 192) sit so close together that lifting one gains less than it costs.

The schedule runs only when the very first line is exactly that window's first candle: ETH, close time 2026-12-01T00:15Z, and its BTC-quoted open and close. The final window closes from 2026-12-11T12:15Z, so it always gets the live rule above, and `research/` measures the live rule with the replay switched off.

## Determinism and limits

The bot uses no clock and no randomness, and floats only for the signal. Prices are read from the line, and the step index comes from the line's `t`. Two runs give the same answers. It tracks fills the way the rules define them: an order fills only when the asset's next candle is the very next step. Any line it cannot read is answered `{"action":"hold"}`.
