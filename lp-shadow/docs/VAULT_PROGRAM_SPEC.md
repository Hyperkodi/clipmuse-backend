# Vault Program Specification

Status: **revised after the P0 devnet tests**, 2026-08-19. No code written. The
headline change is that the scope shrank: most of what this program was for
turns out not to need a program.

Numbers and behaviours marked *measured* were observed on devnet through
`scripts/devnet-p0-tests.ts` and are reproducible.

## What this program is now for

The original spec assumed one workload: a bot that re-ranges a position
continuously, including at 3am during a volatility spike. That is what ruled out
the user signing every action, and everything else followed from it.

There are actually two workloads, and only one of them needs a program.

| Workload | Needs unattended action? | Needs a vault? |
|---|---|---|
| **Exit ladder** (persona B) | No | **No** |
| **Rebalancing sleeve** (persona A) | Yes | Yes |
| **Fee-claim crank** (free tier) | Yes | **No** |

### The exit ladder does not need a vault

*Measured:* native limit-order fills are terminal. After a fill, a retrace
through the same bin failed with `SWAP_QUOTE_INSUFFICIENT_LIQUIDITY`, because
the proceeds are held for the owner rather than offered back as liquidity.

So nothing degrades while the user is asleep. There is no harvest to land, no
cadence to keep, and no window in which inaction costs money.

*Measured from the IDL:* `cancel_limit_order` requires `owner` to sign and pays
to `owner_token_x` / `owner_token_y`. There is no permissionless variant. A
crank could not collect proceeds even if we built one.

That settles it in both directions. The exit ladder cannot be automated, and it
does not need to be. **Propose-and-sign covers it completely:** one signature to
place the ladder, one signature to collect, whenever the user chooses.

### The fee-claim crank does not need a vault either

*Measured:* with the permissionless ClaimFee bit set on a position, a stranger
claiming into its own token accounts is rejected with `WithdrawToWrongTokenAccount`
(6050). The same stranger claiming into the **owner's** accounts succeeds, and
the owner's balance rises.

So a third party can pay for and submit a claim, and the program guarantees the
proceeds land with the owner. That is a real free tier, built on a permission
the user grants directly on their own position. It needs no program of ours and
no key of ours.

### Only the rebalancing sleeve is left

Re-ranging genuinely requires removing and re-adding liquidity without the user
present. That is the only workload that justifies this program.

It is also, on the honest analysis, the weaker product: most tokens fail the
break-even test, and the calculator exists to say so. **The expensive custody
infrastructure is required only by the product least likely to be worth
running.** That tension should drive the sequencing decision below, not be
discovered after an audit is paid for.

## Roles

| Role | Held by | Can |
|---|---|---|
| **Depositor** | The user's own wallet | Everything: deposit, withdraw, close, set or revoke the crank |
| **Crank** | Our bot's hot key | Re-range only. Never moves value out of the vault |
| **Program upgrade** | See below, unresolved | Replace program logic |

The depositor is recorded at initialisation and is **immutable for the life of
the vault**. There is no instruction to change it. It is both the only permitted
destination for outflows and the only signer who can authorise them.

## Instruction surface

Smaller than the original spec, because harvesting is gone.

**Depositor-signed:** `initialize_vault(depositor)`, `deposit(amounts)`,
`withdraw(bps)`, `close_vault()`, `set_crank_authority(pubkey)`,
`revoke_crank()`.

**Crank-signed:** `crank_rebalance(new_lower_bin, new_upper_bin, min_out)`, which
atomically removes from the current range and re-adds across the new one.

`crank_harvest` is **deleted**. It existed to make LP fills terminal, and on the
exit path fills are already terminal, while on the sleeve path there is nothing
to harvest that a re-range does not already move.

**Deliberately absent:** no `emergency_admin_withdraw`, no pause that blocks the
depositor, no instruction letting the crank choose an output account. If an
operator can drain under any circumstance, the design collapses to custody.

## Invariants

Each should have a test that fails when the invariant is removed.

1. **Outflow binding.** Every token transfer leaving the vault has the stored
   `depositor`'s associated token account as its destination. No code path takes
   a destination from instruction accounts. *This is the one the chain itself
   enforces for fee claims, and the pattern worth copying.*
2. **Depositor immutability.** No instruction writes `depositor` after
   initialisation.
3. **Crank cannot reduce value.** Any instruction signed only by the crank must
   leave the vault's total holdings, valued at the pre-instruction active bin, no
   lower than `pre_value - max_slippage_bps`. Checked post-CPI against decoded
   account state, not inferred from logs.
4. **Exit is always available.** `withdraw` and `close_vault` succeed for the
   depositor regardless of crank state, configuration, or any pause flag. The
   user's exit must not depend on us being alive, solvent, or cooperative.
5. **Atomicity of re-range.** `crank_rebalance` removes and re-adds in one
   instruction, so the vault never holds idle liquid tokens across a transaction
   boundary.
6. **Rent recipient binding.** Refundable rent returns to `depositor`, never to
   the crank or an operator account.
7. **Policy bounds are on-chain.** Maximum range width, re-ranges per window, and
   the rent burn cap live in the vault and are enforced by the program.

Invariants **3 and 5 exist solely to bound re-ranging**. If the sleeve is ever
dropped, they and the crank go with it, and what remains is a thin wrapper worth
questioning entirely.

Invariant 7 is what makes the off-chain rent budget in
`src/strategy/rebalancePolicy.ts` more than a promise. *Measured:* a new bin
array costs exactly 0.07143744 SOL and is never refundable, so a compromised
crank key that re-ranges repeatedly burns real user money. The on-chain bound
should carry the same numbers as the off-chain policy and sit slightly looser,
so ordinary operation never trips it.

## The crank griefing problem

A stolen crank key cannot steal, but it can re-range pointlessly and burn
unrecoverable rent. Mitigations, in order:

1. On-chain rent burn cap per rolling window (invariant 7). Hard stop.
2. On-chain minimum interval between crank re-ranges.
3. Require the new range to contain the current active bin, so a stolen key
   cannot park liquidity in irrelevant price territory.

## One risk that turned out to be absent

*Measured:* a customizable permissionless pool **cannot be disabled by its
creator**. The permissionless path returns `InvalidPoolType` (6043), and the
admin path requires a Meteora operator account no third party holds.

So "the pool creator disables the pool and strands our users" is not a live
threat on this pool type. Gate 3's `creator_pool_on_off_control` check stays, but
as a check on pool *type* rather than a live risk to mitigate.

**Still unverified:** whether `remove_liquidity` succeeds on a pool that has been
disabled by some other means. We could not produce a disabled pool to test
against, so invariant 4 remains an intention rather than a measured guarantee.
Do not promise an exit that Meteora may not permit.

## Upgrade authority, still unresolved

If a single key can upgrade the program, that key can replace every invariant
above, and the vault is custodial in substance while non-custodial in
description.

| Option | Cost | Honest description |
|---|---|---|
| **Revoke upgrade authority** | A discovered bug is unfixable; users must exit manually | Genuinely non-custodial |
| **Multisig plus timelock** | Operational overhead, published delay, monitoring | Non-custodial *if* the delay lets users exit first |
| **Single upgrade key** | None | Custodial. Must not be described otherwise |

Recommendation remains **multisig with a published timelock**, long enough that a
user can exit between an upgrade being announced and it landing.

**But this decision is no longer urgent**, because the program it governs is no
longer on the critical path. See sequencing.

## Sequencing, revised

The original plan put the four devnet tests first, then the program. The tests
came back and moved the program much further out.

1. **Ship the exit ladder on propose-and-sign.** Needs no program, no audit, and
   no key of ours. This is the product the analysis actually supports.
2. **Ship the fee-claim crank as the free tier.** Needs no program. The user sets
   a permission bit on their own position and the chain enforces the rest.
3. **Ship the break-even calculator and the sleeve as read-only advice**, which
   is where persona A is honest anyway.
4. **Only then consider this program**, and only if the sleeve demonstrates
   demand that propose-and-sign cannot serve.

Building it now would mean paying for an audit of machinery whose only consumer
is the weakest product in the set. If step 4 never arrives, that is a good
outcome, not a failure.
