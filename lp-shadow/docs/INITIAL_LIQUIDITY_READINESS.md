# Initial liquidity readiness

Status as of 2026-08-14: **planning and guarded devnet scaffolding only**. No
launch transaction has been signed or sent.

## Funded-wallet Devnet test status

The public Devnet project wallet `DqjRQTAqUWzAYNFvcRJUGH9A3tzRhzcNEwjCA13g4jXV`
was read-only checked after its 5 SOL funding transaction. The 5 SOL is still
there; no new pool, liquidity, or launch transaction has used it.

Do **not** use the old `pnpm e2e:devnet` runner with that wallet. It is a
legacy disposal proof whose final step intentionally sweeps the wallet. The
replacement is a separate, capped proxy-test design documented in
[`DEVNET_CAPPED_TEST_PLAN.md`](DEVNET_CAPPED_TEST_PLAN.md). Its current local
policy permits exactly one new pool creation plus one new position opening,
and rejects rebalances, exits, withdrawals, and sweeps.

For later review, the conservative *candidate* sizing is 2.0 SOL of liquidity,
at most 2.4 SOL total test spending, and at least 2.5 SOL retained as native
reserve. Those are guardrail inputs, **not approval to spend**: an unsigned
preflight must verify fresh rent and fee costs, durable run state, and the
wallet balance before any signing is considered.

Public Devnet cannot exactly model the proposed Standard 50-bps / 30-bps pool:
the read-only preset discovery currently finds four presets, all 10 bps / 1,000
bps, with zero matching the target. A configurable 50/30 pool could test the
SOL wrapping, start price, 70-bin account, and 69-funded-bin Spot mechanics,
but must be called a proxy test rather than a production launch rehearsal.

## Founder inputs and provisional assumptions

| Item | Value |
| --- | ---: |
| Project tokens | 10,000,000 |
| SOL deposited | 132 |
| Total supply | 1,000,000,000 |
| SOL/USD display price | $75.89 |
| Token decimals | 6, provisional until verified from the real mint |
| Shape / funded bins | Spot / 69 |
| Bin step / base fee | 50 bps / 30 bps, provisional until a Standard preset exists |

The token/SOL ratio implies 0.0000132 SOL per token. Meteora bin rounding maps
that to active bin -868 and 0.0000131782698211 SOL per token, an implied FDV of
about $1,000,098.90 at the supplied SOL/USD display price.

## Current strategy decision

Use a dual-sided DLMM **Standard pool**, not Meteora's separately named
one-sided Launch Pool. Use a wide 69-bin Spot position as the shipping
single-position default. The research-preferred next architecture is 80% in
that core plus 20% in a 15-bin Curve depth sleeve. Both are
`PERMANENT_INITIAL`: the bot may open and observe them, but cannot autonomously
compound, rebalance, settle fees, exit, or withdraw them. Explicit founder
withdrawal remains available. Later liquidity must use separate positions and
policy.

This is not a return claim. In the 400-launch holdout, the 80/20 split produced
2.2 times Spot 69's opening 1%-impact depth and 1.7 times its fees, but had 17%
worse median performance versus HODL and lower weighted time in range. See
[`LARGE_LIQUIDITY_RESEARCH.md`](LARGE_LIQUIDITY_RESEARCH.md) for the complete
2,000-path result and limitations.

## Modeled trade-offs

The permanent-capital comparison now covers 15, 65, and 132 SOL tiers while
holding launch price and FDV constant. See
[`LIQUIDITY_CAPITAL_PROFILES.md`](LIQUIDITY_CAPITAL_PROFILES.md) for symmetric
buy/sell tests and position-side exhaustion. The deterministic report is
available through `pnpm strategy:capital`.

The larger market study is sized at 2,000 qualified launches discovered from
approximately 15,000 raw pools. Its cohorts, measurements, bias controls, and
chronological holdout are defined in
[`LIQUIDITY_STUDY_DESIGN.md`](LIQUIDITY_STUDY_DESIGN.md).

For Spot / 69 / 50 bps, the funded range is approximately -15.60% to +18.48%.
Buyer capacity contributed by this position alone is approximately 7.67 SOL at
0.5%, 15.37 SOL at 1%, 30.84 SOL at 2%, and 77.88 SOL at 5% maximum modeled
average impact. These figures exclude other LPs, routing, dynamic fees, and
market reaction.

| Bin step | Approximate coverage | Opening capacity at 1% average impact |
| ---: | ---: | ---: |
| 10 bps | -3.34% / +3.46% | 76.79 SOL |
| 25 bps | -8.14% / +8.86% | 30.76 SOL |
| 50 bps | -15.60% / +18.48% | 15.37 SOL |
| 100 bps | -28.70% / +40.26% | 7.70 SOL |
| 200 bps | -49.00% / +96.07% | 3.83 SOL |

## Genuine blockers

1. The real project-token mint is unknown. Its token program, decimals,
   current supply, authorities, and Token-2022 extensions cannot yet be
   verified.
2. Public devnet currently has four `PresetParameter2` accounts; all observed
   on 2026-08-14 use a 10 bps bin step and a 1,000 bps base fee. None matches
   the provisional 50/30 Standard-pool requirement.
3. The represented-price position value is about 263.78 SOL before known
   creation rent. It exceeds the current placeholder execution caps: 10 SOL
   per transaction, 50 SOL per project per 24 hours, and 250 SOL globally per
   24 hours. Cap changes require deliberate treasury approval.
4. Exact conditional account rent, transaction fees, priority fees, existing
   account credits, wallet balance, and transaction simulation require a fresh
   unsigned preflight with the real mint, wallet, and verified preset.
5. Founder review of the exact represented price and an explicit confirmation
   ceremony are required before any execution workflow.
6. Database-backed integration tests remain unavailable until the pending
   migrations are reviewed and deliberately applied; no live migration was
   applied during this work.

## Reproducible read-only checks

```powershell
pnpm strategy:plan -- --token 10000000 --token-decimals 6 --sol 132 --supply 1000000000 --sol-price 75.89 --bin-step 50 --fee-bps 30 --shape SPOT --bins 69
pnpm devnet:presets
pnpm launch:mint -- <mint> <founder-address> 6 1000000000
```

The first two commands have been run successfully. The mint check cannot run
until the real mint and founder withdrawal address are supplied. None of these
commands has a keypair, signer, or send path.

## Primary references

- [Meteora DLMM strategies and use cases](https://docs.meteora.ag/core-products/dlmm/strategies-and-use-cases)
- [Meteora pool creation guide](https://docs.meteora.ag/user-guides/creating-a-liquidity-pool)
- [Meteora TypeScript SDK reference](https://docs.meteora.ag/developer-guides/dlmm/typescript-sdk/reference)
- [Meteora DLMM overview](https://docs.meteora.ag/core-products/dlmm/what-is-dlmm)
