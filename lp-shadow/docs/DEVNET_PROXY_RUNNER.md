# Devnet proxy runner: staged preparation

Status: **local preparation, pre-sign readiness validation, sign-only
validation, and un-deployed approval ledger only**. The Stage 0 finalizer
constructs an unsigned transaction only after it recomputes and matches a fresh
review record. A separate read-only pre-sign readiness gate can rebuild and
strictly revalidate that reviewed message, but its result grants no authority.
The isolated sign-only seam can attach and locally verify one signature for
that exact reviewed message, but it has no RPC client, custody adapter, or
broadcast method. The approval-ledger migration has only been applied to
isolated local scratch testing; it is not deployed to a signing workflow or
connected to a real signer. No real wallet is used by the repository tests and
no Devnet transaction is sent by this workflow.

> **Beginner-safe warning - do not run `pnpm e2e:devnet` or any old Devnet
> script for this test.** Those legacy scripts are outside this workflow and
> can perform custody or cleanup actions that this capped proxy deliberately
> forbids. Nothing in this document is a command or approval to move funds.

This runner is for a controlled **customizable-pool proxy**, not a launch. It
keeps the reviewed opening price and active bin while using a much smaller
Devnet amount:

| Item | Proxy value |
| --- | ---: |
| Wrapped-SOL liquidity leg | 2 SOL |
| Maximum total spend | 2.4 SOL |
| Required remaining native-SOL reserve | 2.5 SOL |
| Disposable test-token leg | 151,515.151515 tokens |
| Intended opening price | 0.0000132 SOL per token |
| Active bin | -868 |
| Position account / funded bins | 70 / 69 |
| Distribution | Spot |

The price-preserving token amount is important. Using 10,000,000 test tokens
with 2 SOL would create a different price and a different active bin, so the
blueprint rejects it.

The proposed server-owned, approval-only user flow is described in
[DEVNET_STAGE0_APPROVAL_FLOW.md](DEVNET_STAGE0_APPROVAL_FLOW.md). The local bot
can render an already server-prepared review and record one approval, but the
migration is not deployed for signing, no candidate-preparation worker is
configured, and no signer or sender is connected. It cannot prepare, sign, or
send a Devnet transaction.

## Stages

### Stage 0 - construct an unsigned disposable test-mint transaction

The Stage 0 finalizer accepts an already-vetted test-mint setup plan, fresh
public facts, and the earlier review record. It recomputes the review ID from
all three and refuses to construct anything if the wallet, run, blockhash,
rent quote, or plan has changed. Only then does it construct one **legacy,
unsigned Solana transaction** for human and programmatic inspection. In this
fixed order, it contains exactly these four instructions:

1. Create the fresh mint account at the deterministic project-wallet/run-ID
   address, with the SPL legacy token program as its owner.
2. Initialize that mint with six decimals, the project wallet as mint
   authority, and no freeze authority.
3. Idempotently create the project wallet's associated token account (ATA) for
   that mint.
4. Mint exactly `151,515,151,515` atomic units (`151,515.151515` tokens) to
   that project ATA - never to another wallet.

The finalizer uses only the reviewed project wallet, blockhash, and mint-rent
quote. It rejects a stale, forged, or mismatched review record. The underlying
unsigned builder then verifies the payer, create-with-seed base, ATA owner,
mint authority, and minted-token destination are all the expected project
wallet. It also rejects a changed mint address, token program, decimals,
supply, blockhash, or rent amount.

This is still only preparation. The builder has no private key, signer,
connection/RPC client, database, filesystem, custody adapter, or broadcast
method. Its result remains `executionAuthorization: NOT_GRANTED`; constructing
it changes neither the wallet nor Devnet. It does not prove the mint address is
free, that the rent amount is current, that the supplied blockhash is valid, or
that the wallet can afford the eventual transaction.

### Stage 0.5 - local sign-only verification, still no broadcast

If a future approved custody adapter is added, the sign-only seam will rebuild
the Stage 0 transaction from the plan and fresh facts itself. It gives that
adapter only a copy of the exact transaction-message bytes, requires one
64-byte signature from the reviewed project wallet, and verifies the signature
locally before returning a transaction object marked
`NOT_GRANTED_TO_BROADCAST`.

The repository now includes a durable **approval-ledger design**: a dedicated
approval row plus one consumption row, atomic compare-and-swap transitions,
server-generated identifiers, and a fixed five-minute database-clock expiry.
It derives the bound run, wallet, review digest, exact message hash, and debit
cap from the reviewed transaction rather than accepting caller-supplied values.
It has not been deployed or invoked here, and it is not a human-authentication
system by itself. A future bot confirmation handler must establish the user’s
identity before it asks the ledger to issue an approval.
That custody gateway must also be egress-restricted and trusted to honor the
message-only contract: this module has no send route, but an arbitrary injected
signer could submit something outside the module. Once a real valid signature
exists, it is a bearer artifact that another program could broadcast. Therefore
the real execution decision must be made before (or atomically with) real
signing; a later local "do not broadcast" label cannot revoke a signature.

### Stage 0.75 - pre-sign readiness report, still no signing

Before a future isolated custody gateway is even allowed to consider a
signature, it may call the no-argument pre-sign readiness gate with
server-owned trusted work and an injected read-only revalidation port. The
gate validates one `ISSUED` candidate, its linked `PENDING` approval, the
durable wallet/run context, the plan, facts, and prior review. It rebuilds the
unsigned transaction itself and requires the rebuilt review digest, SHA-256
message digest, and exact Stage 0 debit to match both durable records.

It also requires the rebuilt transaction to remain unsigned with exactly one
required signer (the reviewed project wallet) and the **same original
blockhash**. It does not replace that blockhash. Through read-only checks, it
then confirms canonical Devnet, public signer identity, reserve-preserving
balance, mint/ATA non-allocation, identical rent values, an identical fee for
the exact rebuilt message, and validity of the original blockhash. Approval
expiry is checked before the public reads and again immediately before the
only ready result.

The output contains only a sanitized status and blockers. Even
`READY_FOR_FUTURE_SIGNER` carries `NOT_GRANTED` for execution, signing, and
broadcast; it returns no transaction, message bytes, approval ID, signing
request, or custody capability. It does not consume the approval, create a
reservation, sign, simulate, submit, or confirm anything. The future gateway
must still make an atomic durable one-use claim and enforce its own custody
boundary before it can involve a real signer.

### Stage 1 - no-send pool dry run

The runner validates the wallet, budget, exact proxy plan, and immutable
pre-transaction manifest. It may construct, inspect, and simulate only the
`CREATE_POOL` transaction. A successful simulation is not a signature or an
approval to send it.

### Stage 2 - stop before a position exists

`OPEN_POSITION` cannot be constructed until the pool exists on Devnet, so it
is intentionally reported as deferred instead of guessed.

### Later, separately approved execution stages

A future signer path would require a new wallet/reserve/durable-state check
before each of: test-token setup, pool creation, position initialization, and
liquidity add. It must stop after any failure; it must never rebalance,
withdraw, close, or sweep automatically.

## Safety boundaries

- The prior `pnpm e2e:devnet` command is not part of this workflow. It is a
  legacy disposal proof and ends by sweeping the wallet.
- The existing generic `ExecutionPipeline` is not used for dry runs because
  its normal path ultimately signs and sends a transaction.
- The Stage 0 reviewed-transaction finalizer is not an execution runner. It
  binds the review record to the exact four setup instructions and cannot
  obtain a key or submit its unsigned result to Devnet.
- The Stage 0 sign-only seam is not a broadcast runner. It has no connection
  or send function and reports `NOT_GRANTED_TO_BROADCAST`; that status is
  module metadata, not a way to revoke a real signature held by another
  program. A production signer must be egress-restricted and independently
  enforce its durable approval contract.
- The Stage 0 pre-sign readiness gate is not a signer or claim service. Its
  exact-message and original-blockhash checks only produce a sanitized
  non-authorization report; a future gateway must re-establish its durable
  one-use claim before it can touch custody.
- A successful dry run means only that a locally constructed pool-creation
  payload simulated. It is **not** authorization to sign or spend.
- The manifest carries only the project wallet, test-token/wrapped-SOL mints,
  planned pool/position stages, cap, reserve, and record-only signatures. It
  rejects recipient, founder, withdrawal, cleanup, sweep, and rebalance fields.

## Why this remains a proxy

Public Devnet still has no Standard pool preset matching the reviewed 50-bps
bin step and 30-bps base fee. The customizable pool tests the mechanics-SOL
wrapping, price orientation, 70/69 bin placement, and position opening-but it
does not prove production Standard-pool economics or preset behavior.

## What must be true before Stage 0 could ever be signed

1. A separately reviewed, custody-bound signer path proves that its signer is
   exactly the expected project wallet. It must use a deployed, durable
   approval ledger after an authenticated private-chat confirmation has
   established the approving tenant. The current local code has only the
   no-send review/approval UI; it does not deploy the ledger, prepare a
   candidate, or provide a signer gateway.
2. Fresh Devnet checks confirm the canonical Devnet genesis, wallet balance,
   retained 2.5 SOL reserve, supplied rent amount, and usable recent blockhash.
3. Fresh chain checks confirm that the deterministic Stage 0 mint address is
   unallocated and that the planned run ID has no prior durable intent, pool,
   position, or unknown LP assets.
4. The exact Stage 0 transaction, including all four instructions and its
   expected fees, is independently inspected and simulated against that fresh
   state.
5. A no-sign, read-only readiness check rebuilds the exact reviewed message and
   confirms its candidate/approval digests, original blockhash, quote, reserve,
   account allocations, and expiry still match. A `READY_FOR_FUTURE_SIGNER`
   result is not approval, a claim, or an authorization to sign.
6. The operator gives a new, explicit approval for **Stage 0 test-mint setup
   only**. The trusted production custody boundary must verify and consume that
   approval before it creates a real signature, because a valid signature could
   later be broadcast by its holder. It would not approve pool creation,
   position creation, liquidity addition, cleanup, withdrawal, or any later
   transaction.
