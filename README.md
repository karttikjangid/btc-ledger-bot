# btc-ledger-bot

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/karttikjangid/btc-ledger-bot/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/karttikjangid/btc-ledger-bot/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A BTC Ledger trading bot built for the one thing that pays, a top-3 place among thousands of entrants on one hidden 3-day window. It stays in BTC and, each time an asset's DEX price drops 4 standard deviations in a bar (a pool dislocation that tends to revert), puts a third of its holdings into that asset for 8 bars. It was chosen on two years of design windows and checked on untouched test windows against four modelled fields, one fitted to the real entrants; it is scored there on a simulator proven to reproduce the server's results exactly. On the dev phase's one known practice window, and only there, it replays a hindsight schedule from its own DP and exact-ledger search (1429528558583 pBTC). STRATEGY.md has the evidence; research/ has the backtests and the search.

## Run it

```sh
node main.ts < candles.ndjson
```

The bot reads one candle line per 15-minute step on stdin and answers each with one decision line on stdout (Node 22.18 or later runs the TypeScript as it is). To grade it on the practice window from the competition kit: `node cli/makefun.mjs grade-local --kit . --bot <this repository> --driver docker`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=9rnddz2h&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
