# btc-race-4h-01

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/MBOLANG30/btc-race-4h-01/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/MBOLANG30/btc-race-4h-01/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A 1-minute cbBTC scalp bot for make.fun's "BTC scalp race on 1-minute bars" bounty. It dollar-cost-averages $1,000 of paper USDC into cbBTC in ten $100 lots, then trims one lot on EMA trend crosses down (EMA(5)/EMA(20), EMA(8)/EMA(21), close vs EMA(20)) and buys one lot back on crosses up, never holding less than 5 lots or more than 10, with signal trades at least 2 bars apart to filter 1-minute whipsaw. Backtested on the frozen 1,440-bar dev window with realistic fills (next-bar open, 4 bps fee, 2 bps slippage, constant-product impact): net PnL +$4.23, 141 trades, max drawdown 1.97%, and 26-37 trades in every 240-bar block. Paper money only — nothing is traded for real.

## Run it

```sh
node cli/makefun.mjs grade-local --kit . --bot /path/to/btc-race-4h-01 --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=v52s17wh&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
