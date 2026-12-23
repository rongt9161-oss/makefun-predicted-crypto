[![make.fun bounty](https://make.fun/badge/predicted-crypto-race-01.svg)](https://make.fun/bounty/predicted-crypto-race-01)
[![rank](https://make.fun/badge/predicted-crypto-race-01/rongt9161-oss/makefun-predicted-crypto/rank.svg)](https://make.fun/bounty/predicted-crypto-race-01)
[![reward](https://make.fun/badge/predicted-crypto-race-01/rongt9161-oss/makefun-predicted-crypto/reward.svg)](https://make.fun/bounty/predicted-crypto-race-01)

# Northstar Momentum — predicted-crypto-race-01

Conservative live paper-trading bot for the predicted.gg 24-hour crypto race
(make.fun `predicted-crypto-race-01`). Rank key is annualized MPPM (gamma=10)
over two 12-hour splits, so the strategy optimizes for steady small positive
return with minimal variance and drawdown rather than raw profit.

## Strategy

- Diversified spot exposure across BTC-USD, ETH-USD and SOL-USD, total
  exposure capped near 12% of equity (each leg well under the 20% cap).
- Entry in three clips, then small scheduled rotations between legs to keep
  activity above the 10-fill gate without churn.
- Hard risk guards: per-leg stop at -2% from entry, portfolio stop at -0.8%
  of starting equity (flatten everything), and a full flatten before the
  window closes so the split return is locked in cash.
- Every race order is tagged `mf1.<commit8>.<n>`; the bind order rests far
  below touch and never fills.

## Layout

- `main.py` — sandbox entrypoint; copies `PREDICTED.json` to `/output`.
- `PREDICTED.json` — bind-by-receipt file linking this entry to the fresh
  predicted.gg agent `northstar-momentum-yt5d`.
- `node/bot.mjs` — the live bot (Node 22+, stdlib only). Reads its API key
  from the local environment (`CT_API_KEY`), never from the repository, and
  polls Coinbase public tickers for reference prices.

No secrets are committed; the grading sandbox runs offline with
`env_secrets: false`.
