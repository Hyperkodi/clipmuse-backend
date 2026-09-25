# Initial-liquidity research results

Status as of 2026-08-14: **research complete for the current Meteora DLMM
scope**. All collection and replay work was read-only. No transaction was
signed or sent.

## Decision

For a permanent initial position, retain **Spot / balanced / 69 bins** as the
single-position default. It is the simplest defensible compromise between
opening depth, fees, capital preservation, and time in range.

The preferred next architecture is two permanent positions:

- 80% of capital in a balanced 69-bin Spot core.
- 20% in a balanced 15-bin Curve opening-depth sleeve.
- Neither position may be withdrawn, rebalanced, or compounded autonomously.

On the untouched 400-launch holdout, this 80/20 split more than doubled
modeled opening depth within 1% impact and increased fees by 68% versus Spot
69. It gave up some range durability and had 17% worse median performance
relative to holding. The split should therefore replace Spot 69 only after the
bot supports two separately governed permanent positions and a devnet replay
confirms the account/rent workflow.

## Sample and method

The study scanned the 15,000 newest Meteora DLMM pool records available during
the run and found 4,003 distinct mature SOL-paired candidates. It retained the
first 2,000 paths with usable first-72-hour hourly OHLCV; 262 attempted paths
were unavailable and remain counted as exclusions rather than silently
disappearing.

| Measure | Result |
| --- | ---: |
| Qualified paths | 2,000 |
| Unavailable attempted paths | 262 (11.6%) |
| Qualified date range | 2026-04-16 through 2026-08-11 |
| Training / validation / holdout | 1,200 / 400 / 400 |
| Candidate configurations | 12 |
| Pump.fun-origin labels | 1,697 (84.9%) |
| Manual/unlabelled | 192 (9.6%) |
| Lost at least 50% in 72 hours | 613 (30.7%) |
| Gained at least 100% in 72 hours | 93 (4.7%) |

Paths were sorted chronologically. Strategy selection used the oldest 60%; the
newest 20% was not used to choose the configurations. The baseline report uses
the same normalized **$10,000 position** and $100,000 modeled pool TVL for
every strategy so the result isolates distribution shape and width. Dollar
depth scales approximately with capital, but it is not an estimate of the
historical pools' actual TVL.

## Holdout results

| Permanent configuration | Median vs HODL | Avg. max drawdown | Fees | Time in range | Opening depth at 1% | Later depth at 1% |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| BidAsk 69 | -$476 | 34.6% | $55 | 55.9% | $82 | $68 |
| Spot 69 | -$784 | 35.0% | $80 | 55.9% | $182 | $103 |
| **80% Spot 69 + 20% Curve 15** | **-$915** | **35.1%*** | **$134** | **51.8%*** | **$404** | **$165** |
| Curve 15 | -$1,406 | 35.8% | $225 | 35.6% | $1,291 | $414 |

\* Composite drawdown and time in range are capital-weighted component
metrics. Exact combined drawdown requires a shared per-tick equity curve.

The average result versus HODL was negative for every configuration. That does
not mean the LP always lost dollars; it means passive LP underperformed simply
holding the same opening token/SOL inventory on average over these volatile
72-hour paths. The bot should not advertise LP as a return-enhancing strategy.

BidAsk 69 was best for capital preservation and range durability, but its
opening depth was too weak for the initial-market objective. Curve 15 was best
for depth and fee capture, but it left range much sooner. Spot 69 sits between
them. The 80/20 split buys meaningful opening depth without accepting the full
Curve-only tradeoff.

Average simulated slippage is intentionally excluded from the decision table.
Out-of-range and partially filled paths create extreme arithmetic-mean
outliers; depth-at-impact and fill rate are more stable decision metrics.

## Translation to the 132 SOL / 10 million-token plan

At the planned 50-bps opening bin, the 132 SOL and 10,000,000 token deposit is
worth approximately **$20,018** at the represented opening price. The
size-matched rerun uses that value, still against a fixed $100,000 modeled pool
TVL, and preserves the same chronological 400-launch holdout.

| Permanent configuration | Avg. vs HODL | Median vs HODL | Average fees | Time in range |
| --- | ---: | ---: | ---: | ---: |
| BidAsk 69 | -$3,536 | -$967 | $97 | 55.6% |
| Spot 69 | -$3,796 | -$1,571 | $143 | 55.6% |
| **80% Spot 69 + 20% Curve 15** | **-$3,854** | **-$1,844** | **$238** | **51.7%*** |
| Curve 15 | -$4,389 | -$3,030 | $310 | 35.9% |

"Versus HODL" means the final marked value of passive LP minus holding the
same-value 50/50 opening SOL/token basket. That is within rounding distance of
the supplied 132 SOL and 10,000,000 tokens at the represented price. It is not
a forecast that the position loses those dollar amounts: both LP and HODL move
with the token price. The number says how much the passive LP trailed that
like-for-like HODL basket over each historical 72-hour path.

For the fixed 50-bps launch plan, a single 132-SOL Spot 69 position supports a
15.37 SOL buyer order at 1% average modeled impact. Splitting it 80/20 gives
the Spot core about 12.29 SOL and the Curve sleeve about 22.47 SOL at that same
limit; together that is at least about **34.77 SOL** of 1%-impact opening
capacity when routed across both positions. The tradeoff is that the Curve
sleeve is only in range for roughly +/-3.5% around its opening price, while the
Spot core covers roughly -15.6% / +18.5%.

The two-position setup also needs a second position account. The current local
estimate is an additional 0.05740608 SOL of known position-account rent before
network/priority fees; a fresh unsigned preflight remains required because
existing accounts and conditional rent change the final amount.

The size-matched machine-readable result is
`research/large-liquidity-replay-132sol.json`.

## Exact initial-provision reconstruction

A second read-only study reconstructed the first Meteora AddLiquidity
transaction for a systematic 30-pool manual/unlabelled sample. Public archival
history was sufficient for 9 pools; 21 could not be decoded within the bounded
history window, so this is exploratory evidence rather than a population
estimate.

Among the 9 reconstructed pools:

- 4 opened two-sided and 5 opened one-sided.
- Two-sided SOL deposits ranged from 0.01 to 610 SOL; the four-observation
  median was 1.6 SOL and is not stable enough to set policy.
- 3 showed a removal in the first 12 early transactions; 1 was within 10
  minutes and 2 were within 60 minutes.
- 6 now have less than $1 TVL and 8 have less than $1,000, demonstrating that
  current TVL cannot reconstruct initial provision.

The transaction decoder also verified a separate SOL-JFY example that opened
with approximately 10 SOL and 1,000 tokens and removed essentially all quoted
liquidity about 89 seconds later. This is why the bot's permanent-initial
policy must be enforced by position governance, not inferred from what other
launchers commonly do.

## What the research does and does not establish

It establishes a defensible distribution/width choice for a **Meteora DLMM,
permanent, balanced initial position** under a normalized replay. It also shows
that observed launch funding is extremely skewed and that survivor snapshots
are not valid initial-deposit measurements.

It does not establish a universal cross-protocol launch benchmark. Historical
per-bin liquidity, historical TVL, ownership/lock state, and cross-protocol
CPMM paths were not available in one consistent dataset. Launchpad labels
describe token provenance and do not prove that the sampled DLMM was each
token's canonical launch pool.

## Reproduce

```powershell
pnpm strategy:large-replay -- --target 2000 --discovery 15000 --lookback-days 120
pnpm strategy:manual-provision -- --target 30 --discovery 15000
pnpm strategy:capital
```

Machine-readable outputs are in
`research/large-liquidity-replay.json` and
`research/manual-provision-sample.json`.

## Primary source interfaces

- [Meteora DLMM pools API](https://docs.meteora.ag/api-reference/dlmm/pools/pools)
- [Solana `getSignaturesForAddress`](https://solana.com/docs/rpc/http/getsignaturesforaddress)
- [Solana `getTransaction`](https://solana.com/docs/rpc/http/gettransaction)
- [Solana clusters and public RPC limits](https://solana.com/docs/references/clusters)
- [Pump.fun bonding curve](https://pump.fun/docs/bonding-curve)
- [Raydium LaunchLab bonding curve](https://docs.raydium.io/products/launchlab/bonding-curve)
