# LP bot liquidity study design

Status as of 2026-08-14: the 2,000-path Meteora DLMM replay is complete. The
broader cross-protocol cohort design below remains future work. Collection and
transaction decoding were read-only; no launch or wallet action was part of
this study. Results are in
[`LARGE_LIQUIDITY_RESEARCH.md`](LARGE_LIQUIDITY_RESEARCH.md).

## Decision

Discover approximately **15,000 raw pools** across a 120-day window and retain
**2,000 qualified, distinct token launches**, with 500 in each cohort:

1. Manual concentrated-liquidity pools (DLMM/CLMM).
2. Manual constant-product pools (CPMM/DAMM).
3. Graduated bonding-curve launches with a real AMM pool.
4. Non-graduated bonding-curve launches, including dead and abandoned tokens.

At the conservative 50% proportion, 1,068 observations are required for a 95%
confidence interval with a ±3% margin. A 2,000-token sample has an approximate
overall margin of ±2.19%; each 500-token cohort has an approximate margin of
±4.38%. These margins apply to proportions, not heavy-tailed dollar metrics,
which will use medians, quantiles, and bootstrap confidence intervals.

## Why the raw target is much larger

A live read-only scan of Meteora's 10,000 newest DLMM pools on 2026-08-14 found:

| Measure | Count |
| --- | ---: |
| Raw pools | 10,000 |
| Time covered | 2026-04-08 through 2026-08-14 |
| SOL-paired pools | 7,511 |
| Distinct SOL-paired token mints | 4,388 |
| Manual/unlabelled distinct SOL tokens | 485 |
| Manual tokens with nonzero current TVL | 360 |
| Manual tokens with at least $1,000 current TVL | 31 |
| Manual tokens with at least $10,000 current TVL | 16 |

The scarcity of manual pools means a 50-token or single-day sample would be
dominated by Pump.fun and would not answer the product question. Ten thousand
raw Meteora pools still produced only 485 manual candidates before rejecting
supplemental pools, duplicates, or incomplete transaction history. The
15,000-pool cross-protocol target provides roughly 30% attrition room while
preserving the 500-token manual concentrated-liquidity quota.

## Qualification rules

- Solana token with SOL as the launch quote asset.
- One canonical launch record per token mint, never per ticker.
- Creation time and protocol/program must be identifiable.
- Creation transaction or first-liquidity transaction must be decodable.
- Initial token and quote amounts must be measured, not inferred from current
  FDV.
- No exclusion based on later failure, zero liquidity, or poor returns.
- Supplemental pools for an already-trading token are labeled separately and
  excluded from primary-launch comparisons.

The last two rules prevent survivorship and duplicate-pool bias.

## Measurements

Capture state at launch, 1 hour, 6 hours, 24 hours, 7 days, and 30 days:

- Initial token amount, SOL amount, price, FDV, pool type, fee, bin step,
  funded range, and observable distribution.
- Liquidity/TVL, quote reserve, net liquidity added or removed, and whether LP
  ownership is locked, burned, protocol-owned, or creator-controlled.
- Price, maximum drawdown, high-water mark, volume, buys, sells, unique traders,
  and quote-reserve depletion.
- Survival/graduation status and time to graduation or effective failure.
- Standardized 1, 5, 10, 25, and 50 SOL buyer and seller execution metrics.

Current reserve snapshots cannot substitute for initial provisioning. Initial
amounts will come from pool-creation and first-liquidity transactions; Solana's
address-signature history and transaction endpoints provide the raw chain
records.

## Strategy analysis

Every qualifying price/liquidity path will replay the same bot configurations,
making comparisons paired rather than comparing unrelated tokens:

- Capital tiers derived from empirical P10/P25/P50/P75/P90 initial SOL, while
  retaining the current 15/65/132 SOL benchmarks.
- Spot, Curve, and BidAsk distributions.
- 15, 31, 51, and 69 funded-bin widths.
- 10, 25, 50, 100, and 200 bps bin steps where protocol-compatible.
- Permanent initial position with no autonomous withdrawal, rebalance, or
  compounding. Later liquidity is analyzed as separate positions.

Primary outcomes are 7-day SOL-liquidity retention, standardized buyer/seller
slippage, and quote-side survival. Secondary outcomes include fees, volume,
impermanent loss, drawdown, time in range, and 30-day retention.

## Train, validate, hold out

Sort by launch time rather than randomly mixing the future into the past:

| Split | Tokens | Purpose |
| --- | ---: | --- |
| Oldest 60% | 1,200 | Develop filters and tune candidates |
| Next 20% | 400 | Select finalists and freeze rules |
| Newest 20% | 400 | Untouched final evaluation |

Protocol and cohort quotas apply inside each split. The final winner must
improve the relevant outcome across cohorts and time windows; a result driven
only by one launchpad or a handful of outliers is rejected.

## Reproduce the sizing calculation

```powershell
pnpm strategy:study-plan
pnpm strategy:study-plan -- --json
```

## Data sources

- Meteora official pool APIs for DLMM pool creation metadata and current state.
- Protocol-specific Pump.fun, PumpSwap, Meteora DBC/DAMM, and Raydium pool
  metadata for launch-mechanism classification.
- DexScreener and GeckoTerminal for independent pair discovery and snapshot
  enrichment.
- Solana RPC transaction history for initial deposit and ownership decoding.

All downloaded records must retain source, retrieval time, and raw identifiers
so derived metrics can be audited and recomputed.
