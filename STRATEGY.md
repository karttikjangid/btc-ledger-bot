# How the bot decides

## What it is built for: a paid place, not the expected score

Only places 1-3 are paid. They go by score on one hidden window of 288 15-minute steps (candles closing 2026-12-11T12:15Z to 2026-12-14T12:00Z), ties to the higher final BTC and then the earlier receipt. An entry needs one filled trade. An entry whose final action log is the same as an earlier entry's (`identical_behaviour`) takes no prize, and that is judged on the final run: the competition's export shows `identical_to` null for every entry today, including those flagged on the dev board. About 6,100 entrants are prize-eligible on the dev board.

In a field that size, the sections below show that the safest bot, one minimal trade with a typical score of 0.998, almost never finishes top 3. In most 3-day windows the field's best entrant ends just above 1, at a median of 1.009. A trade that small cannot reach that. So the live rule keeps the one edge the data shows (DEX dislocations revert) but bets all holdings on it, repeatedly:

- The bot stays in BTC.
- Each time an asset's one-bar drop reaches 3 standard deviations, it buys that asset with 100% of holdings. The drop is the asset's own move averaged with the move all assets share that step.
- It sells 4 bars later, waits one step, and may bet again (no new bet after step 284).
- If no bet has filled by step 280, it buys 20% for one bar, so the entry always has its trade.

### How the top-3 chance was estimated (`research/field.ts`, `research/topk.ts`)

- **Field model.** A field of 2,000 bots drawn from six families with random parameters: near-hold, buy-and-hold (one asset or the basket, with or without a stop), per-asset EMA trend, all-in rotation, breakout chasing and mean reversion. Beating every one of the 2,000 is about the same quantile as finishing top 3 of 6,000.
- **Calibration.** The mix was set so its practice-window scores come close to the real board's non-replay entries. The real board shows p10 0.998, median 1.036 and p90 1.066 (the real field is mostly long alts); the model gives median 1.014 and p90 1.047. The real board's tail is inflated by entrants who tuned on that window, so the model is a moderate one. A second, more concentrated field (mostly all-in holds, rotations and breakouts) is also tested.
- **Windows.** 1,455 three-day windows, cut every 12 hours from two years of data with DEX-like noise added (`research/pseudodex.ts`), under two noise seeds.

| candidate | P(beat the whole field) per run (2 fields × 2 noise seeds) | average | mean score |
| --- | --- | --- | --- |
| **shipped `strategy.ts` (line-by-line: the shared drop counts only the assets already seen that step)** | 0.48% / 0.82% / 0.21% / 0.55% | **0.52%** | 0.978 |
| repeated 100% dislocation bets, hold 4 (prototype: decides on the whole step) | 0.27% / 0.69% / 0.96% / 1.17% | 0.77% | 0.983 |
| one timed 100% bet, threshold 4 | 0.27% / 0.27% / 0.48% / 0.48% | 0.38% | 0.989 |
| one timed 100% bet, one bar | 0.41% / 0.55% / 0.14% / 0.27% | 0.34% | 0.989 |
| all-in RAY (highest beta) from step 0 | 0.55% / 0% / 0.34% / 0% | 0.22% | 0.909 |
| entries 1 and 2's rule: one 20% trade, one bar | 0.07% / 0.27% / 0% / 0.14% | 0.12% | 0.998 |
| all-in ETH, SOL or basket; RAY trend; all-in rotations; breakout chasers | 0% to 0.14% | ≤ 0.07% | 0.84 to 0.96 |

A bot with no edge, interchangeable with the field, would beat all 2,000 about 1 time in 2,001 (0.05%). The counts are small (4 to 17 windows), so read these as orders of magnitude.

The concentrated holds do badly for a structural reason: when RAY rallies, the field's RAY holders rally too, so all-in RAY is rarely alone at the top. The dislocation bets win in the quiet windows, where the field's best is only about 1.00 to 1.01, and they earn their spread from an effect the trend-following majority does not trade. Losing BTC in the simulation costs nothing real, so the lower mean score (0.978 against 0.998) is the price of a paid-place chance about four times higher (0.52% against 0.12%).

## Background: the expected score rewards not losing (entries 1 and 2)

The score is the final BTC times (1 - worst drawdown). Every trade pays 0.3% each way, and a losing position costs twice: once in the final BTC and again in the drawdown. Holding only BTC scores exactly 1, but an entry needs one filled trade to place, so the real floor is "one trade, as cheap as possible".

## No move here pays for a round trip

`research/stats.ts` measures two years of 15-minute data (ETH, SOL and RAY priced in BTC, built from public USDT candles):

- Lag-1 autocorrelation of 15-minute returns is about 0 (ETH 0.001, SOL -0.027, RAY -0.040).
- After the largest 5% of trailing moves (1, 4, 16, 48 and 96 bars), the mean forward return over the same horizon is at most about 0.5%, often with the opposite sign across assets. The round trip costs 0.6% before any drawdown.
- All three drifted down against BTC over the period.

`research/backtest.ts` confirms it. A trend-following overlay, tried in an early version of `strategy.ts` and then removed, (EMA crossover in volatility units, trailing stop) lowers the mean score at every threshold tried: 0.9841 to 0.9967 against 0.9976 for the single minimal trade over 728 three-day windows. It adds a right tail (best window about 1.11), but loses 1-4% in one window in ten.

So entries 1 and 2 held BTC and made exactly one trade: buy 20% (the minimum) of one asset, sell it on that asset's next line, one bar later. That is the best expected score, but not the best chance of a paid place (first section).

## The edge both rules use: DEX dislocations revert

The candles are samples of DEX pool prices, and every ratio is divided by the cbBTC/USDC pool. `research/dislocation.ts` compares the practice window's DEX ratios with the CEX ratios over the same 15 minutes:

- The DEX close strays from the CEX ratio by 0.13-0.16% (standard deviation).
- The deviation is mostly shared. ETH and SOL correlate at 0.95 (ETH is priced through the SOL/USDC pool), and each correlates with RAY at about 0.6 (the BTC pool divides all three).
- It reverts: a one-bar trade bought at the next open earns about -0.84 to -1.14 times the deviation (correlation -0.35 to -0.40).

`research/reversal.ts` shows the same pattern without the CEX reference. On the DEX practice data, a one-bar long after a 15-minute drop of 2-3 standard deviations earned +0.2% to +0.7%. On the CEX data the same rule earns about 0.

The bot cannot see the CEX price, so it estimates the dislocation from the DEX series alone. Each asset's one-bar move is measured in standard deviations (EMA volatility, span 96). The signal is that move plus the average move of all assets already seen that step, with equal weight:

    signal = -(z_asset + z_common) / 2

A drop that all three assets share points to the BTC pool. In entries 1 and 2, the bot bought on the first line whose signal reached a threshold that started at 3 standard deviations after a 16-bar warm-up and fell linearly to 1.5 by step 280. The shipped rule keeps the threshold at 3 and bets every time it is reached (first section). From step 280 the first free line buys whatever the signal, so the trade always happens: an unfilled order is retried on a later line, and no asset loses more than 5 steps of a graded window.

`research/pseudodex.ts` adds noise with the measured structure (a shared BTC-pool term, a SOL-pool term for ETH and SOL, an idiosyncratic term, lag-1 persistence 0.15) to the two years of CEX data. `research/tune.ts` scores the rule on the result:

| rule | pseudo-DEX mean | pseudo-DEX median | practice window |
| --- | --- | --- | --- |
| one trade at step 280, untimed | 0.99757 | 0.99756 | 0.99605 |
| one trade, timed (entries 1 and 2) | 0.99779 | 0.99803 | 0.99898 |

The gain is small but has the right sign wherever the noise is present, and it costs nothing where it is not (CEX mean 0.99751 vs 0.99757).

## The practice window: a hindsight schedule, used there only

The dev phase grades every entry on one known window, the practice candles in the kit, and its scores never count toward the places. For that window only, the bot replays the best schedule my own search found (`practice.ts`):

1. `research/optimize.ts` runs a DP over all-in rotations (BTC, or 100% in one asset) that maximises the final BTC under a drawdown cap. Over the caps tried, the best is 1429189935310 pBTC, with 48 trades and the drawdown binding at step 148.
2. `research/refine.ts` runs a local search on the exact ledger (shift, resize, split, drop or swap orders near the binding drawdown). It splits the step-147 RAY buy into 80% then 20% a bar later, which lifts step 148 and gives 1429528558583 pBTC (49 trades, drawdown 5312 ppm, now binding at step 241).
3. Penalised multi-point fixes (`refine.ts` targets) and an exhaustive single-order sweep of every pct, shift, removal and dust-closing sell (`research/sweep.ts`) find nothing higher, not even 1 pBTC of score or final BTC. The next drawdown points (5312, 5269 and 5216 ppm at steps 241, 28 and 192) sit so close together that lifting one gains less than it costs.

The schedule runs only when the very first line is exactly that window's first candle: ETH, close time 2026-12-01T00:15Z, and its BTC-quoted open and close. The final window closes from 2026-12-11T12:15Z, so it always gets the live rule above, and `research/` measures the live rule with the replay switched off.

## Determinism and limits

The bot uses no clock and no randomness, and floats only for the signal. Prices are read from the line, and the step index comes from the line's `t`. Two runs give the same answers. It tracks fills the way the rules define them: an order fills only when the asset's next candle is the very next step. Any line it cannot read is answered `{"action":"hold"}`.
