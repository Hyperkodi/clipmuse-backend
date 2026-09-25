# Capped Devnet initial-liquidity proxy test

Status: **local preparation only**. The durable Stage 0 approval ledger is
implemented as code and has only been applied in isolated local scratch testing;
no Devnet transaction is authorized or sent by this plan.

## Purpose

This is the replacement for the legacy disposal-style E2E proof when testing
from the project wallet that currently holds 5 Devnet SOL. It should prove only
that a narrowly specified initial-liquidity proxy can first set up a disposable
test mint, then create a pool and open the planned position. It must preserve a
known native-SOL reserve and stop after reporting what happened.

> **Do not run the legacy `pnpm e2e:devnet` command for this plan.** It is a
> different disposal-style workflow. The Stage 0 builder produces an unsigned
> transaction for inspection. A separate local sign-only seam can verify one
> signature for the exact reviewed message, but it has no network-send method
> and does not authorize a later execution.

The planned position is a Spot position account spanning 70 bins with 69
funded bins. It is not a test of a production launch and it must not alter any
existing initial-liquidity position.

## Important limitation

Public Devnet has no observed Standard-pool preset matching the reviewed 50 bps
bin step and 30 bps base fee. A test that uses a Devnet-customizable pool is
therefore a **proxy test**, not evidence that the exact production Standard
pool configuration can be created. The preset check remains read-only:

```powershell
pnpm devnet:presets
```

## Required preflight gates

Before a future runner can sign anything, it must reject the run unless all of
these are true:

1. The requested public wallet exactly matches the intended wallet. The runner
   must not discover or reuse a wallet by a generic name.
2. The RPC endpoint is genuinely Solana Devnet, verified by its genesis hash,
   rather than merely containing the word `devnet`.
3. The run ID is new, non-empty, and not `current`; a local manifest records it
   before the first transaction.
4. The wallet's fresh on-chain balance covers the explicitly approved capital
   cap, a fixed native-SOL reserve, and a conservative rent-and-fee allowance.
   All amounts are integer lamports, never floating-point SOL values.
5. The wallet has no unknown open positions, token accounts, or unreconciled
   intents that could make the result ambiguous.
6. The pool proxy requests are limited to pool creation and opening the new
   test position. The separate Stage 0 setup plan is limited to creating the
   deterministic disposable mint, its project ATA, and its exact initial
   supply. Each requested on-chain amount must remain within the cap.
7. After authenticated user confirmation, a future isolated worker may use the
   no-sign Stage 0 readiness gate to rebuild and read-only revalidate the exact
   reviewed message. It must retain the original blockhash and match the exact
   message digest, fee, rent, candidate, and approval; a `READY_FOR_FUTURE_SIGNER`
   result grants no authority to sign, send, or execute.
8. A future signer must use the deployed Stage 0 approval ledger only after an
   authenticated user confirmation. That ledger must atomically claim the exact
   reviewed message once; the readiness gate does not make that claim, and the
   signing workflow is not deployed in this local environment.

The 5 SOL currently visible in the wallet is **not itself an approved spending
amount**. A later execution review must state the exact capital cap, native-SOL
reserve, and fee/rent allowance together.

## Read-only candidate inspection

The following command checks only public Devnet facts: the canonical genesis
hash, wallet SOL balance, and legacy/Token-2022 account counts. It accepts all
budget values in lamports so there is no decimal-SOL rounding. It cannot load a
key, sign, request an airdrop, create a pool, or move funds.

```powershell
pnpm devnet:preflight -- DqjRQTAqUWzAYNFvcRJUGH9A3tzRhzcNEwjCA13g4jXV devnet-proxy-candidate-20260814 2400000000 2000000000 400000000 2500000000
```

The values above mean a 2.4 SOL total ceiling, 2.0 SOL intended liquidity,
0.4 SOL overhead allowance, and a 2.5 SOL retained reserve. The command is
designed to end as `READ_ONLY` / `NOT_AUTHORIZED`, even when those public facts
look healthy. A custody-aware runner must still verify wallet control, a fresh
run ID, database intents, exact simulation costs, and the recorded manifest.
An exit code of zero means only that the public inspection completed; it never
means the candidate is approved to transact.

## Allowed scope

- A fresh deterministic, six-decimal SPL legacy test-token mint paired with
  wrapped SOL / `NATIVE_MINT`.
- Stage 0 setup only: create the mint, initialize it with the project wallet as
  mint authority and no freeze authority, idempotently create that wallet's
  ATA, and mint exactly `151,515.151515` tokens to that ATA. Its unsigned
  transaction cannot be signed or sent by the builder. The isolated sign-only
  seam may later attach a locally verified signature only after an exact
  review-bound approval; it still cannot send that transaction.
- One new proxy pool and one new recorded test position.
- Pool creation and position opening only.
- Read-only reporting of signatures, addresses, position state, native SOL,
  wrapped SOL, and token balances.

## Explicitly forbidden

- Faucet requests for the protected wallet.
- Rebalance, compounding, fee settlement, removal, exit, withdrawal, closure,
  or any action with a sweep flag.
- Imports or use of `WithdrawalSweepBuilder`.
- Automatic cleanup or a second transfer if the post-run reserve check fails.
- Sending funds to a founder, treasury, or any external address.

If the test later needs cleanup, it is a different command requiring separate
approval. It may act only on the pool and position recorded in that run's
manifest and return assets to the same verified project wallet.

## Required result record

The runner must write a local manifest before each transaction with the run ID,
expected wallet, approved cap, reserve, permitted mint/pool/position addresses,
and transaction signatures. The final report must state whether the reserve was
preserved. It must never print private keys, KMS material, or seed phrases.

## Authorization checkpoint

After preflight is implemented and tested, the operator must review the exact
proxy limitation, wallet, capital cap, reserve, and planned transaction. A
future custody-bound signer path would then require a separate, explicit
approval for the **Stage 0 test-mint setup transaction only**, after confirming
the mint is unallocated and the fresh Devnet balance, rent, blockhash, and
reserve are safe. Its review record must exactly match the plan and the exact
blockhash/rent values used to construct the unsigned transaction; a stale or
mismatched review is rejected. The new approval-ledger code derives those
fields again from the reviewed transaction, assigns a fixed five-minute
database-clock expiry, and atomically records one claim before a future signer
could run. It is not deployed as part of a signer workflow. The current bot can
only show a server-prepared review and record one approval; it cannot prepare
the review, sign, send, or independently prove human consent beyond trusted bot
ingress. Its local bot capability is not a cryptographic authentication token.
A later no-sign readiness gate can rebuild the exact reviewed message from
trusted durable work and revalidate the candidate/approval links, original
blockhash, exact message fee, rent, reserve, account allocation, and approval
expiry. It returns only `READY_FOR_FUTURE_SIGNER` or `BLOCKED`, with execution,
signing, and broadcast authorization all `NOT_GRANTED`; it does not return a
message, claim an approval, sign, or send. A ready report is a point-in-time
precondition check, not a signing permission.
A real signing integration must use the deployed ledger after an
authenticated confirmation and be egress-restricted: the seam itself cannot
send, but a valid signature is a bearer artifact that another program could
submit. Therefore a trusted production custody boundary must verify and
atomically consume the explicit approval before it creates a real signature; a
later local "do not broadcast" flag cannot revoke that signature. That approval
would not authorize pool creation, position opening, liquidity addition,
cleanup, or any other transaction. Until those checkpoints, all work remains
local or read-only.

The staged no-send runner design, its price-preserving 2 SOL proxy inputs, and
its future approval checkpoints are described in
[DEVNET_PROXY_RUNNER.md](DEVNET_PROXY_RUNNER.md). The proposed beginner-safe,
server-owned approval-only confirmation flow is documented separately in
[DEVNET_STAGE0_APPROVAL_FLOW.md](DEVNET_STAGE0_APPROVAL_FLOW.md). Its local
review/approval UI remains no-send until a trusted candidate worker, deployed
ledger, and separate signer gateway are available.
