# Exit Ladder Design

Status: **rewritten after the P0 devnet tests**, 2026-08-19. Supersedes the
strategy set in the original pivot research for everything to do with the
laddered exit. Persona A (the sleeve and the break-even calculator) is
unchanged.

Every number below marked *measured* came off Solana devnet through
`scripts/devnet-p0-tests.ts` and is reproducible. Numbers marked *modelled*
are arithmetic on the bin grid and were never observed.

## What changed, and why it matters

The old design put the exit in an LP position and then withdrew filled bins on
a schedule. That harvest step existed for exactly one reason: liquidity that
has filled is still liquidity, so a price retrace spends the proceeds buying
the token back. Without harvesting, a full sweep up and back down returns the
original token count and zero quote asset.

P0 Q1 measured that native limit orders do not behave that way.

| Stage | unfilled X | filled X | swapped Y | status |
|---|---|---|---|---|
| After placing | 10 | 0 | 0 | 0 |
| After crossing up | 0 | 10 | 10.252831 | 2 |

Retracing back through the same bin then failed with
`SWAP_QUOTE_INSUFFICIENT_LIQUIDITY`. The proceeds are held for the owner as
`withdrawableY`, and are not offered back to the pool. A fill is final.

So the harvester is not core infrastructure. It is a fallback for pools that
cannot take limit orders. And that is the minority case: a customizable
permissionless pool created with default settings came back `functionType = 2`
with `isSupportLimitOrder = true`.

Three consequences follow, and only these three. Everything else in the
original analysis survives.

1. **The round-trip worst case does not apply to the primary path.** "This can
   convert your whole position and hand every lamport back" was the single
   scariest line in the old design. It is a property of LP liquidity, not of
   ladders.
2. **"Set and forget" becomes an honest description**, on that path only.
3. **The position is cheaper**, though not as much as the byte counts suggest.
   See the cost model.

## One strategy, two implementations

The user picks a ladder. The engine picks how to build it.

```
readPoolState(pool)
  -> isSupportLimitOrder(pool) ? LIMIT_ORDER : LP_LADDER
```

This is read per pool at analysis time and never cached. Pool configuration is
not a property of the token.

The rendered plan must **name the path in use**, because the honest disclosures
differ between them. A user on the fallback path needs the retrace warning; a
user on the primary path would be misled by it.

## What both paths share

The averaging drag is a property of the price grid, not of the mechanism, so
none of the original arithmetic changes. A ladder realises the **harmonic
mean** of its bin prices, not the top of its range.

| bin_step | Range top | Realised avg | Drag vs arithmetic mean |
|---|---|---|---|
| 20 bps | +15.01% | +7.26% | 0.16% |
| 50 bps | +41.78% | +18.76% | 1.02% |
| 100 bps | +100.68% | +39.53% | 3.95% |
| 250 bps | +463.1% | +112.8% | 21.6% |

*Modelled.* The crossover against a plain TWAP still sits near **50 bps and
+40% of range**. Wider than that, the drag swamps everything and selling on a
clock does better. That conclusion is unchanged by P0 and remains the binding
constraint on parameters.

Also unchanged:

- **Minimum notional.** Fixed costs do not scale down. See the cost model.
- **The fill barrier.** If the pool is not on the route Jupiter takes, the
  ladder never gets crossed. Gate 4 refuses on this.
- **Reflexivity.** A ladder sized as a real fraction of float pins the market
  and destroys its own fill probability.

## Primary path: native limit orders

**Placement.** One order account covering up to **50 bins**, starting at
`activeId + 1`. Fifty, not seventy: `MAX_BIN_PER_LIMIT_ORDER` is 50, so a
50 bps ladder reaches +28.32% rather than +41.78%. That sits inside the crossover
band, so it costs nothing strategically.

**Fills are terminal.** No harvest, no cadence, no uptime requirement. Proceeds
accumulate as `withdrawableY` on the order account and are collected with
`cancel_limit_order` over the filled bins, at a time of the user's choosing.

**Fee capture is real.** *Measured:* a fill of 10 X returned 10.252831 Y with
0.068179 Y of fees, on 10.389 Y of swap input. That is about **0.66%** against a
1% configured base fee. Fees are collected alongside the proceeds.

**Partial fills need no special handling.** Filled bins are settled; unfilled
bins remain live at their original prices. Price moving back down does not
disturb either.

**Re-laddering stays upward only, capped at three.** Unchanged. Each re-ladder
into new price territory sinks bin-array rent, and chasing price downward is a
slow market sell that pays rent for the privilege.

## Fallback path: LP ladder plus harvest

Used only when `isSupportLimitOrder` is false. Unchanged from the original
design, and it keeps every caveat that came with it:

- Spot shape, `activeId + 1` to `+70`.
- **Harvest rule:** remove filled bins once cumulative proceeds exceed 20% of
  the original notional, or weekly, whichever comes first.
- **This is an active bot with an uptime requirement.** Harvests must land
  during volatility, which is when priority fees peak and landing is least
  reliable.
- **The round-trip worst case applies.** State it in those words.

## Cost model, measured

Both paths pay bin-array rent. `placeLimitOrder` creates the arrays it needs
exactly as a position does, so `src/binArrayRent.ts` and its alignment work
apply to the primary path unchanged. This is the part the byte counts hide.

| Item | Cost | Recoverable |
|---|---|---|
| Position account (fallback path) | 0.05740608 SOL, 8120 bytes | Yes |
| Limit order, 1 bin | 0.0019488 SOL, 152 bytes | Yes |
| Limit order, 50 bins | 0.0128621 SOL, 1720 bytes | Yes |
| **Bin array, per new array** | **0.07143744 SOL** | **No, ever** |

*All measured.* A position in virgin bins cost exactly 0.07143744 SOL more than
one reusing existing arrays, matching `BIN_ARRAY_FEE` to the lamport. The 8120
byte figure also settles the 8112-versus-8120 contradiction in the earlier
spec, in favour of 8120.

So the limit-order path saves roughly 0.045 SOL of **refundable** rent and
nothing at all on the **sunk** rent, which is the part that actually hurts. A
ladder reaching into untouched price territory pays 0.0714 SOL per array on
either path.

**Minimum notional is therefore unchanged at about $5,000.** The saving is real
but it is on the recoverable line.

## What this does not change

P0 answered four narrow questions. It did not touch any of the following, and
each remains true.

**It conceals nothing.** `PositionV2` stores `owner` in plaintext at byte
offset 40, and limit orders are discoverable by program account filters on
owner and pool. Either way the bin range is the exact set of prices and sizes
at which the wallet intends to sell. A single-sided off-spot deposit is a
self-labelling action.

**It is not downside protection.** Full token exposure is carried for the
entire waiting period. It must never be described as a hedge.

**A fill is not guaranteed.** If price never arrives, nothing sells, and the
bin-array rent is spent regardless. That is the real cost of the strategy and
it is not recoverable.

**It is not obviously gentler on the market.** A permanently visible,
credibly-priced sell wall is bearish information that momentum traders fade.

## What to build, in order

1. **Pool capability read.** `isSupportLimitOrder` per pool, surfaced on the
   analysis report so the renderer can name the path.
2. **`exitLadderRecommendation.ts`**, pure, in the style of
   `addLiquidityRecommendation.ts`. Takes pool facts, token amount and urgency;
   returns bin range, realised-average projection, fill-fraction curve, the
   rent split with sunk called out separately, and the TWAP comparison with an
   explicit winner.
3. **Limit-order builder**, capped at 50 bins, starting at `activeId + 1`,
   routed through `src/binArrayRent.ts` for placement so array reuse is
   preferred. Note that `PlaceLimitOrderParams` requires a 16-byte `padding`
   field; omitting it makes the Anchor encoder walk off the instruction buffer.
4. **LP fallback builder**, the existing path, plus the harvest rule.
5. **Renderer changes**: name the path, and show the retrace warning only on
   the fallback.

Read-only throughout. Nothing here signs.

## Knock-on effect for the vault

A limit-order exit needs far less authority than a rebalancing position. There
is no re-ranging, so a crank does not need to remove and re-add liquidity, and
invariants 3 and 5 in `VAULT_PROGRAM_SPEC.md` exist specifically to bound that
operation. On this path a crank may need no authority at all, since fills settle
without intervention and collection can wait for the user.

That makes the audit smaller. `VAULT_PROGRAM_SPEC.md` should be revised before
any Rust is written, and the custody decision reconsidered in that lighter
light. P0 Q2 also measured that fee claiming is safe to expose: a third party
can crank a claim and the owner receives the proceeds, while redirecting them is
rejected on chain with `WithdrawToWrongTokenAccount`.
