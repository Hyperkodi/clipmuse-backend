# Devnet Stage 0 approval-only flow

Status: **local no-send implementation; not deployed.** The bot has a
`/stage0review` review-and-record interface, but it can only read a previously
server-prepared durable candidate and record a one-time approval. The approval
migration has only been applied in isolated local scratch testing; no trusted
candidate-preparation worker is configured, and no signer, sender, or Devnet
transaction path is connected. Until those separate prerequisites exist, the
command fails closed and this document is not permission to use the protected
Devnet wallet.

The local implementation also has a separate **pre-sign readiness gate**. It
can rebuild and revalidate a previously reviewed Stage 0 message through
injected read-only sources, but it has no database client, RPC client, custody
capability, private key, signer, sender, or state-changing method. Its result
is deliberately a non-authorization report, not a command to sign or a
permission to use the wallet.

This document describes the only acceptable user experience for a later,
separately reviewed **Stage 0** test-mint approval. Stage 0 is not a token
launch. It can create one disposable Devnet test mint and its project-owned
token account; it cannot create a pool, add liquidity, transfer funds to
another wallet, withdraw, rebalance, clean up, or send a transaction.

For the technical proxy boundaries, see
[DEVNET_PROXY_RUNNER.md](DEVNET_PROXY_RUNNER.md). For the capped test scope,
see [DEVNET_CAPPED_TEST_PLAN.md](DEVNET_CAPPED_TEST_PLAN.md).

## The important distinction

The words below must not be blurred in the bot copy or in operator reports.

| State | What it means | What has not happened |
| --- | --- | --- |
| **Review ready** | The server has checked a fresh candidate and rendered it for the user. | No approval, signature, or Devnet change exists. |
| **Approval recorded** | A short-lived, one-use permission has been stored for one exact reviewed message. | No signature, pool, liquidity, or Devnet change exists. |
| **Pre-sign readiness reported** | A future isolated worker has received a sanitized `READY_FOR_FUTURE_SIGNER` result after strict, read-only revalidation of the exact candidate and original message. | The result grants no execution, signing, or broadcast authority; no signature or Devnet change exists. |
| **Signature attempted** | A future isolated signer was asked once to sign the exact message. | A signature is not proof that the transaction was broadcast or confirmed. |
| **Broadcast/confirmed** | A separate future execution stage would submit and confirm a transaction. | This is deliberately outside Stage 0 approval-only work. |

An actual Solana signature is a **broadcastable bearer artifact** while its
blockhash remains valid. Therefore a button labelled “sign only” must never be
presented as harmless or reversible. The approval-only bot flow stops after it
records consent; it must not automatically wake a signer, retry a signer, or
send anything.

## Server-owned candidate: never trust chat data

The chat client may request that a candidate be prepared, but it may never
provide or choose the facts that make it safe. In particular, a Telegram
message, callback payload, URL parameter, or browser request must never be
accepted as the source of a plan, wallet, run ID, mint/ATA address, rent quote,
fee quote, blockhash, balance, review digest, approval digest, expiry, debit
cap, or approval state.

The server must build the candidate from its own trusted sources, immediately
before displaying it:

1. Resolve the authenticated tenant and its registered project wallet from the
   server database. Do not accept a tenant or wallet ID from the callback.
2. Generate and reserve a fresh named run server-side, then derive the only
   permitted disposable SPL legacy mint and project ATA from that wallet and
   run. The mint and ATA must be unallocated.
3. Read the canonical Devnet genesis hash, configured signer public address,
   wallet balance, and clean run state from trusted server-side readers.
4. Obtain fresh mint/ATA rent, fee, and recent-blockhash facts from the
   approved Devnet RPC, bind the quote to that blockhash, and enforce the
   0.4-SOL setup ceiling, 2.4-SOL total ceiling, and 2.5-SOL reserve.
5. Rebuild the reviewed unsigned message server-side and bind the displayed
   candidate to its review digest and message digest.

The existing pure review contracts validate that supplied facts are internally
consistent. They do not make caller-supplied facts true on-chain. A future
fact collector and signer gateway must therefore collect and re-check the
facts themselves; merely recomputing a digest from client JSON is not enough.

The local code includes an injected, no-argument preparer and a narrow
read-only Solana RPC adapter to make this boundary testable. Neither is wired
to a real RPC endpoint, database snapshot source, wallet, candidate worker,
signer, or sender in this repository workflow.

## Beginner-safe approval ceremony

The first user-facing version should be deliberately small and stop at a
durable approval record.

1. **Prepare review.** The user asks to prepare the Devnet test. The server
   collects the facts above. If any check fails, it shows a blocker and offers
   only “Start a new review”; it does not show an approval button.
2. **Show one review card.** The card must plainly show:
   - `Devnet test only: not a token launch`;
   - the full project wallet and a short display form, plus the new run ID;
   - the deterministic disposable mint and project ATA;
   - the four exact actions: create the mint, initialize six decimals with no
     freeze authority, create the project ATA, and mint exactly
     `151,515.151515` test tokens to that ATA;
   - the fresh Stage 0 rent-and-fee estimate and its 0.4-SOL ceiling;
   - the current balance, the retained 2.5-SOL reserve, and a clear note that
     the future 2-SOL liquidity leg is **not approved by this step**;
   - the hard exclusions: no pool, position, liquidity deposit, external
     recipient, withdrawal, cleanup, rebalance, sweep, mainnet, or broadcast;
     and
   - when the review facts and blockhash were collected, plus the short review
     digest for support/audit comparison.
3. **Require a second deliberate confirmation.** The first card offers
   “Review Stage 0 details.” A replacement card then offers
   “Create one-time test-mint approval - no signing or sending.” It must also
   say that any later signing step is separate and that a signature would be
   broadcastable. Never use a button called “Launch”, “Confirm”, “Execute”,
   or “Send”.
4. **Record one approval and stop.** On the second confirmation, the server
   authenticates the chat user again, re-derives the candidate, and issues the
   one-use approval with its server-clock expiry. It returns:
   “Approval recorded. No transaction has been signed, broadcast, or confirmed.”
   There must be no automatic worker, queue, webhook, retry, or callback that
   turns the new `PENDING` record into a signing attempt.
   The review card's expiry is only the deadline to confirm that review. It
   must never be displayed as the later approval-ledger expiry; the current
   no-send receipt deliberately omits a potentially misleading expiry time.
5. **End the conversation.** The user can view the non-sensitive approval
   status, cancel the chat flow before approval, or start a fresh review after
   expiry. A later signing or execution ceremony needs a new specification,
   review, and explicit user decision.

The approval button's callback carries only an opaque, short-lived UI nonce.
It is not the security record: on every Stage 0 command/callback the bot
requires a direct private chat and re-resolves its active tenant from the
trusted GrammY update. The bot then receives a tenant-scoped in-process
capability from its composition root; later calls carry no chat or tenant ID
from the callback. The durable candidate is bound server-side to the tenant,
wallet, run ID, review digest, exact message digest, and expiry. Do not use the
regular in-memory bot `PendingState` map as durable authorization: a restart,
duplicate callback, or another process must not be able to change the
candidate being approved.

That local object capability is **not** cryptographic user authentication. It
prevents accidental exposure of Stage 0 through the ordinary service or an
HTTP-style caller, but code trusted inside the same process could still misuse
the capability if it is handed one. A cross-process implementation needs an
independently verified ingress/session assertion and replay policy.

## Pre-sign readiness gate: revalidate, then stop

The readiness gate is a later internal check for a future isolated worker. It
has no chat, HTTP, or command input: its source must load one server-owned
snapshot containing an `ISSUED` candidate, its linked `PENDING` approval, the
reviewed plan and observed facts, the prior review, and the durable wallet/run
context. It defensively copies and validates that complete data shape before
doing any public or identity read. A missing, expired, non-pending, malformed,
unclean, or mismatched record returns `BLOCKED`; it never asks a signer to
decide what a caller meant.

For an otherwise valid record, the gate rebuilds the original unsigned Stage 0
transaction itself. It then requires all of the following to agree exactly:

1. The rebuilt review digest, SHA-256 message digest, and Stage 0 debit equal
   both the issued candidate and the pending approval.
2. The rebuilt message is unsigned, has exactly one required signer, names the
   reviewed project wallet as that signer, and retains the original reviewed
   blockhash. The gate does not refresh, replace, or silently accept a new
   blockhash.
3. The approval is current at the beginning **and again at the end** of the
   read-only checks, so a slow check cannot report ready after expiry.
4. Fresh read-only facts still show canonical Devnet, the same public signer
   identity, a balance that preserves the required reserve, and unallocated
   deterministic mint and project ATA addresses.
5. Current mint rent, token-account rent, and the fee quoted for a defensive
   copy of that exact rebuilt message equal the original review quote, and the
   original reviewed blockhash is still valid.

The only successful result is a sanitized
`READY_FOR_FUTURE_SIGNER` report with all three authorizations set to
`NOT_GRANTED`: execution, signing, and broadcast. It exposes neither the
transaction/message nor an approval identifier. `READY_FOR_FUTURE_SIGNER`
therefore means only that the strict checks passed at that instant; it is not a
reservation, durable claim, signature request, or execution authorization.

Before actual signing could be considered, a separately deployed custody
gateway must still obtain trusted durable work, atomically claim the exact
one-use approval using database time, prove that the custody signer is the
project wallet, and contain any signing capability in an egress-restricted
boundary. It must fail closed if the claim or any fresh check cannot be made.
The readiness gate neither performs that claim nor turns a valid signature into
a safe or non-broadcastable artifact. A future execution/broadcast stage would
remain a different, separately reviewed decision.

## Status and error language

Show simple outcomes to a beginner while retaining coded details in a
server-side audit record. Do not show raw RPC, database, signer, stack-trace,
or cryptographic error text in chat.

| Condition | User-facing meaning | Required behavior |
| --- | --- | --- |
| Genesis, signer, wallet, mint, ATA, run, or reserve check fails | “Safety check did not match the reviewed Devnet test. Nothing was approved or moved.” | Block approval; discard the candidate. |
| Rent/fee quote or blockhash is stale | “The review expired before approval. Refreshing creates a new review; nothing moved.” | Do not reuse the old digest or message. |
| User cancels before approval | “Cancelled. Nothing was approved, signed, or sent.” | Delete only ephemeral display state. |
| Duplicate/stale button tap | “That review is no longer active. No new approval was created.” | Do not silently issue another approval. |
| Approval recorded (`PENDING`) | “One-time approval recorded until [time]. No transaction has been signed or sent.” | Do not auto-claim it. |
| Approval expires | “This approval expired without action. Start a fresh review and fresh run.” | Do not reuse the run or extend its expiry. |
| Future claim is already in progress (`CONSUMING`) | “A signing attempt is being reconciled. Do not approve or retry again.” | Treat the result as potentially unknown; no second attempt. |
| Future signer/worker failure or crash (`FAILED`) | “The attempt was stopped and will not retry automatically. A signature may be unknown, so start a new run after review.” | Never say “nothing happened” after a signer may have been invoked. |
| Future local signing succeeds (`CONSUMED`) | “The one local signing attempt finished; this is not broadcast or confirmation.” | Never call Stage 0 completed; do not expose a serialized transaction in chat. |

The approval ledger intentionally permits only one record for a wallet/run.
Expiry, failure, or an ambiguous worker crash burns that run for safety. The
recovery path is a new run and a new server-owned review, never a retry of the
old approval.

## No-sign/no-send boundaries

The intended boundary is three separate capabilities:

1. **Telegram bot:** asks for review and records authenticated consent through
   a service contract. It receives a sanitized review/status DTO only. It must
   never receive a `Transaction`, message bytes, signature, private key,
   custody adapter, RPC connection, or raw approval payload.
2. **Approval service:** recomputes the reviewed scope and persists/reads
   one-use state. It may not import a signer, custody code, transaction sender,
   generic execution pipeline, or Devnet RPC sender.
3. **Future signer gateway:** is a separately deployed, egress-restricted
   process. Before any signature it must atomically claim the exact durable
   approval using database time, independently re-collect fresh chain facts,
   inspect/simulate the rebuilt message, and prove the signer address matches
   the project wallet. It must never call a signer after a failed claim. It
   must terminally record success or a fail-closed unknown result after one
   attempt.

The current `signCappedInitialLiquidityStage0` seam is a local contract test,
not a production gateway: it accepts an injected signer and caller-provided
time so its behavior can be tested. Do not export it through the bot service,
call it from a chat handler, or treat it as proof that a durable approval was
claimed. In production, only the future gateway may invoke a signer, and it
must obtain time and approval state from the durable server boundary.

No component in this approval-only flow may import or call `DevnetRpc`,
`ExecutionPipeline`, `sendTransaction`, `sendRawTransaction`, confirmation
methods, faucet APIs, or the legacy `pnpm e2e:devnet` runner.

## Required tests before wiring it to chat

1. **Trust-boundary tests:** client-supplied plan/facts/digests/tenant or
   wallet IDs are ignored or rejected; the server-owned collector is the only
   source of candidate facts.
2. **Conversation tests:** wrong Telegram user/chat, expired review token,
   duplicate callback, restart, and two simultaneous taps cannot create more
   than one approval or alter its scope.
3. **State tests:** render every `PENDING`, `CONSUMING`, `CONSUMED`, `FAILED`,
   and expiry result with the semantics above, including the rule that a
   post-signer failure is not described as “nothing happened.”
4. **Gateway tests:** a failed/expired/racing durable claim invokes no signer;
   every signer attempt reaches exactly one terminal state; no path retries a
   claimed approval.
5. **Readiness tests:** invalid or mismatched durable work makes no public
   reads; the exact rebuilt message, original blockhash, rent, and exact-message
   fee must all match; expiry is checked both before and after revalidation;
   and a ready report exposes no message, approval ID, or authority.
6. **No-egress tests:** use a fake RPC/sender that fails if called and verify
   review, approval issue, readiness, claim, and local sign-only code never
   call it. Enforce an import graph that keeps bot, approval service, readiness
   gate, signer gateway, and sender separate.
7. **Artifact tests:** bot DTOs, logs, database approval records, and Telegram
   messages never include serialized transactions, message bytes, signatures,
   key material, KMS material, or seed phrases.
8. **Migration tests:** apply the approval-ledger migration only to a
   scratch database first; verify its one-use and terminal-state constraints
   before any real Devnet signer is connected.

Until every boundary and test above is in place, the product remains in
read-only preparation mode. The correct user-facing result is: **no Devnet
transaction has been signed, broadcast, or confirmed.**
