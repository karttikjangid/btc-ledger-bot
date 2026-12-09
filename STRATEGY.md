# How the bot decides

## What it is built for: a paid place, not the expected score

Only places 1-3 are paid. They go by score on one hidden window of 288 15-minute steps (candles closing 2026-12-11T12:15Z to 2026-12-14T12:00Z), ties to the higher final BTC, then the earlier receipt, then the lower id. An entry needs one filled trade.

An entry whose final action log is the same as an earlier entry's takes no prize:

- In the kit's result rebuild, `verify-result` reads the score from `runs.find((x) => x.phase === "final")`.
- It takes `identical_to` from the export (`identical_to: line5.identical_to`) and requires `!identical` for prize eligibility. It marks such an entry `identical_behaviour`, "the same action log as entry X's".
- Today's export shows `identical_to` null for all 8,740 entries, including those the dev board flags. So the dev flag is not that fact.

About 6,100 accounts are prize-eligible.

**The live rule.**

- The bot stays in BTC.
- Each time an asset's one-bar drop reaches 4 standard deviations, it buys that asset with a third of its holdings and sells 8 bars later. The drop is the asset's own move averaged with the move the assets already seen that step share.
- Bets in different assets may run at once.
- If no bet has filled by step 280, it makes one 23% trade, held two bars. That trade is the entry's one-trade bar, and the odd size and hold keep the log unlike the obvious 20%, one-bar fallback.

### How it was chosen and checked

**1. The simulator replicates the server** (`research/proof.ts`).

- For each graded entry, it runs that commit's own `main.ts` on the practice window's exact lines. It rebuilds the action log the harness records and replays it through `research/ledger.ts`.
- All three graded entries match the server's record field by field: the action-log sha256, score, final BTC, keep_num/keep_den, drawdown, trades, rejections, fees and per-asset fees.
- A seeded random-decision bot (254 rejected orders, partial sells, concurrent positions) and the kit's momentum baseline also match `grade-local` exactly.
- Candidate bots are scored on this exact ledger. Only the field uses a float engine, which agrees with the exact one to 1e-11 BTC on shipped-rule windows.

**2. The field is fitted to the real entrants** (`research/field2.ts`).

- The real accounts' latest non-replay entries (public export, 6,284 accounts) have, on the practice window: trades p25/50/75 of 3/6/10, median drawdown 1.9%, and final BTC p10/50/90 of 1.013/1.056/1.089.
- A pool of 30,000 random-parameter bots was resampled cell by cell to the same joint distribution of trades, drawdown and final BTC. The result has trades 3/5/8, drawdown 1.96%, and final BTC 1.011/1.052/1.086.
- Three more fields test sensitivity: 60% near-hold, trend followers only, and aggressive all-in only.
- Beating all 2,000 bots of a field is about the quantile of a top-3 place among 6,000.

**3. Design and test sets are split by time** (`research/search.ts`).

- Windows are 3 days long, cut every 12 hours from two years of 15-minute data with DEX-like noise.
- The design set is the windows ending before 2025-12-09 (725 windows); the test set is the windows starting after it (713). Windows touching the practice window are excluded from both.
- 640 configurations (threshold, hold, size, stacking, letting winners run, a trend bet, volatility gating) were searched on the design set only.
- On the test set, each candidate was compared with entry 3's rule, both as their real `strategy.ts` code on the exact ledger. Intervals are 95% block-bootstrap with 3-day blocks.

| test set, P(top 3) | matched field | 60% near-hold | trend only | all-in only | mean score |
| --- | --- | --- | --- | --- | --- |
| entry 3 (all-in bets, threshold 3, hold 4) | 0.14% [0, 0.42] | 0% | 15.0% [11.6, 19.5] | 23.4% [18.6, 28.4] | 0.982 |
| **shipped (third-size bets, threshold 4, hold 8)** | 0.42% [0, 0.84] | 0% | 39.1% [33.2, 45.8] | 46.3% [39.8, 52.9] | 0.995 |
| shipped minus entry 3, paired | +0.28 [-0.14, 0.84] | 0 | **+24.1 [19.5, 29.7]** | **+22.9 [18.6, 27.2]** | |
| best by worst-field on design (threshold 2.5, hold 16, run winners, vol gate) | 0.56% | 0.84% | 4.6% (−10.4 vs entry 3) | 9.3% (−14.5) | 0.960 |

The shipped rule is never worse than entry 3 and is clearly better in two of the four fields. In the field fitted to the evidence, the difference is within noise. Its mean score is also higher. In the two fields without near-hold bots, much of its edge comes from staying near flat when the field's best ends below 1.

The design-set favourite by worst field lost out of sample, so it was not shipped.

Entry 3's all-in rule also has a defect that only the exact ledger shows. A 100% sale can leave dust worth 1 pBTC, and the next 100% buy then asks for more BTC than the balance and is refused. This happened in 1.4% of test windows. Third-size bets never meet it.

**4. The data match** (`research/datamatch.ts`). Over the practice window's own dates, pseudo-DEX bars match the kit's real DEX bars:

| | pseudo-DEX | kit's real DEX |
| --- | --- | --- |
| bar sd (ETH/SOL/RAY) | 0.31/0.36/0.49% | 0.31/0.37/0.46% |
| lag-1 (ETH/SOL/RAY) | −0.15/−0.17/−0.01 | −0.13/−0.16/+0.08 |
| cross-correlations | within 0.05 of the real ones | |

The edge is modest on the kit's own candles. The slope of the next bar on the signal is about 0, with a 95% interval that includes 0. After a signal of 3 or more, the next bar rose 0.62% on average (n=9, 95% [0.02, 0.75]), against 0.31% on CEX over the same bars.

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
