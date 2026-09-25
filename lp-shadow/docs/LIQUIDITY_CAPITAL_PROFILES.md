# Permanent initial-liquidity capital profiles

Status as of 2026-08-14: **read-only simulation only**. No transaction was
signed or sent.

## Question tested

How do 15 SOL, 65 SOL, and 132 SOL permanent initial positions compare for
buyer depth, seller depth, price impact, and position-side exhaustion?

This comparison isolates liquidity capital. It holds the opening price and
implied FDV constant by scaling the token deposit in the same proportion as
SOL. Keeping 10,000,000 tokens in every profile would instead compare three
different launch prices and valuations.

## Fixed assumptions

| Item | Value |
| --- | ---: |
| Reference deposit | 10,000,000 tokens + 132 SOL |
| Total supply | 1,000,000,000 tokens |
| SOL/USD display price | $75.89 |
| Token decimals | 6, provisional |
| Distribution | Spot |
| Funded bins | 69 |
| Bin step | 50 bps |
| Base fee | 30 bps |
| Position policy | Permanent initial; no autonomous withdrawal |

The model measures only this position. It excludes other LPs, aggregators,
routing, dynamic fees, and market reaction. Swap fees are reported separately
where requested; they are not folded into the price-impact calculation.

## Results

| Profile | SOL | Tokens | Represented TVL | Buy capacity at 1% | Sell capacity at 1% | Buy-side exhaustion | Sell-side exhaustion |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Lean | 15 | 1,136,364 | 29.98 SOL | 1.75 SOL | 1.77 SOL | 16.34 SOL | 16.37 SOL |
| Standard | 65 | 4,924,242 | 129.89 SOL | 7.57 SOL | 7.66 SOL | 70.81 SOL | 70.93 SOL |
| Deep | 132 | 10,000,000 | 263.78 SOL | 15.37 SOL | 15.55 SOL | 143.80 SOL | 144.03 SOL |

"Buy-side exhaustion" is the SOL required to purchase every token offered by
this position across its funded upper bins. "Sell-side exhaustion" is the
opening-price value of the tokens needed to consume every SOL reserve across
the funded lower bins. The position pays exactly its deposited quote reserve
at complete seller-side exhaustion: 15, 65, or 132 SOL respectively.

### Symmetric order tests

Each sell order contains the number of tokens worth the stated SOL amount at
the opening price, allowing like-for-like comparison with the buy.

| Profile | Order | Buy fill / impact | Sell fill / impact | SOL paid to seller |
| --- | ---: | ---: | ---: | ---: |
| Lean | 1 SOL | 100% / 0.56% | 100% / 0.56% | 0.9944 |
| Lean | 5 SOL | 100% / 2.85% | 100% / 2.76% | 4.8619 |
| Lean | 10 SOL | 100% / 5.64% | 100% / 5.33% | 9.4669 |
| Lean | 25 SOL | 65.4% / 9.12% | 65.5% / 8.36% | 15.0000 |
| Standard | 1 SOL | 100% / 0.03% | 100% / 0.03% | 0.9997 |
| Standard | 5 SOL | 100% / 0.65% | 100% / 0.64% | 4.9678 |
| Standard | 10 SOL | 100% / 1.32% | 100% / 1.30% | 9.8702 |
| Standard | 25 SOL | 100% / 3.28% | 100% / 3.17% | 24.2076 |
| Standard | 50 SOL | 100% / 6.49% | 100% / 6.09% | 46.9567 |
| Deep | 1 SOL | 100% / 0.00% | 100% / 0.00% | 1.0000 |
| Deep | 5 SOL | 100% / 0.31% | 100% / 0.31% | 4.9846 |
| Deep | 10 SOL | 100% / 0.64% | 100% / 0.63% | 9.9369 |
| Deep | 25 SOL | 100% / 1.62% | 100% / 1.59% | 24.6030 |
| Deep | 50 SOL | 100% / 3.23% | 100% / 3.12% | 48.4391 |

The Lean profile cannot fully absorb a 25 SOL order from this position alone.
The Standard and Deep profiles fill all tested orders, but Standard exceeds 6%
modeled impact at 50 SOL. Deep keeps a 10 SOL order below 1% and a 50 SOL order
near 3.2% in either direction.

## Reproduce

```powershell
pnpm strategy:capital
pnpm strategy:capital -- --json
```

The simulator is deterministic. The JSON form is intended for later bot and
report integration.
