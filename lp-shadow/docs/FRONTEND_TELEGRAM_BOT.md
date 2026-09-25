# lp-shadow - Telegram bot layer (front-end spec)

This document is the complete specification for the **Telegram front-end** of
lp-shadow Phase 1.5. It is written for an implementer who has *not* read the
rest of this repo. Everything the bot layer is allowed to touch is defined
here; the rest of the codebase is off-limits and enforced by ESLint.

Read `docs/PHASE_1_5_MULTI_TENANT.md` §3 for the product rationale. This file
is the buildable contract.

---

## 1. The split

| Side | Owns | Lives in |
| --- | --- | --- |
| **Back-end** (already built) | engine, ledger, pollers, reports, replay, and the **service layer** `src/service/` | everything except `src/bot/` |
| **Front-end** (this spec) | grammY bot: command routing, conversation state, HTML rendering, inline keyboards, onboarding copy, error presentation | `src/bot/**` only |

**The boundary rule (ESLint-enforced, allowlist):** files in `src/bot/` may
import only `src/service/index.js`, sibling files in `src/bot/`, `grammy`,
and `node:` built-ins. Every other import - deep service files, `ledger/`,
`poller/`, the generated Prisma client, `@prisma/*`, `@solana/web3.js`,
`scripts/`, anything - fails `pnpm lint`, and dynamic `import()` is banned
outright. All data access goes through the service contract below.

**The product guarantee:** this bot never asks for, receives, or stores a
private key, and has no code path that could sign a transaction. The repo's
lint rules fail the build on key-capable imports. The onboarding copy states
the guarantee out loud (see §5).

## 2. Runtime

- Entry point: `src/bot/main.ts`, started with `pnpm bot` (script exists).
- Library: `grammy` (already in `package.json`). Long polling, no webhook.
- Obtain the bot token via `service.getBotToken()`: do not read `process.env`.
  If the token is empty, log an error and exit with code 1.
- The bot process is separate from the shadow loop (`pnpm dev`). Both talk to
  the same Postgres through the service layer. The bot must not start the loop.
- Send all messages with `parse_mode: 'HTML'` and `link_preview_options:
  { is_disabled: true }`.
- Telegram messages cap at 4096 chars. Split longer payloads on line breaks
  into sequential messages; never truncate silently.
- Wrap every handler in a try/catch: `ServiceError` maps to friendly copy
  (§6); anything else logs the stack and replies
  "Something went wrong on my end - that's been logged. Try again in a minute."

## 3. The service contract

Everything below is exported from `src/service/index.js`. Signatures are
authoritative - the back-end implements exactly this.

```ts
import {
  createBotRuntime, createService,
  ServiceError,
  type LpShadowService,
  type TenantRef, type PoolSummary, type PoolPreview,
  type StatusReport, type WhyReport, type DecisionDetail,
  type StrategyInfo, type VerdictReport, type ReplayReport,
  type AdditionalLiquidityAnalysisRequest, type AdditionalLiquidityAnalysisReport,
  type DevnetStage0BotPort, type DevnetStage0BotTenantCapability,
  type DevnetStage0ReviewCandidate, type DevnetStage0ApprovalRequest,
  type DevnetStage0ApprovalReceipt,
  type AddLiquidityRecommendation,
} from '../service/index.js';

// The normal service has no Stage 0 surface. Only the Telegram composition root
// receives the separate, local-only Stage 0 port.
const { service, stage0 } = await createBotRuntime();

type LpShadowService = {
  /** Deep-link handoff: verify a one-time token from the parent bot, bind it to this chat. */
  redeemHandoff(token: string, telegramChatId: string): Promise<TenantRef>;
  /** null when this chat has never been handed off. */
  getTenantByChatId(telegramChatId: string): Promise<TenantRef | null>;

  /** Validate a pool address and fetch its public stats for the /add preview. */
  previewPool(poolAddress: string): Promise<PoolPreview>;
  /** Register a pool in SHADOW mode under the canonical strategy. */
  addPool(tenantId: string, input: {
    poolAddress: string; label: string; virtualNavUsd: number;
  }): Promise<PoolSummary>;
  listPools(tenantId: string): Promise<PoolSummary[]>;

  /**
   * poolRef may be a managedPoolId, a pool address, or a label
   * (case-insensitive). Omitted => the tenant's only non-stopped pool.
   */
  getStatus(tenantId: string, poolRef?: string): Promise<StatusReport>;
  getWhy(tenantId: string, poolRef?: string): Promise<WhyReport>;
  getVerdict(tenantId: string, poolRef?: string): Promise<VerdictReport>;
  /** Window defaults to the last 30 days; pass fromDays to widen or narrow. */
  runReplay(tenantId: string, poolRef?: string, opts?: { fromDays?: number }): Promise<ReplayReport>;
  getStrategy(): Promise<StrategyInfo>;
  /** Read-only initial-liquidity planning; never builds or sends a transaction. */
  planInitialLiquidity(input: InitialLiquidityPlanRequest): Promise<InitialLiquidityPlanningReport>;
  /**
   * Resolve a token mint to the best supported pool and rank curated, separate
   * add-on LP strategies. Read-only: never creates, changes, signs, or sends
   * a position or transaction.
   */
  analyzeAdditionalLiquidity(
    input: AdditionalLiquidityAnalysisRequest,
  ): Promise<AdditionalLiquidityAnalysisReport>;
  pausePool(tenantId: string, poolRef?: string): Promise<PoolSummary>;   // SHADOW -> PAUSED
  resumePool(tenantId: string, poolRef?: string): Promise<PoolSummary>;  // PAUSED -> SHADOW
  removePool(tenantId: string, poolRef?: string): Promise<PoolSummary>;  // -> STOPPED (history kept)

  getBotToken(): string;
  close(): Promise<void>;
};

type TenantRef = { tenantId: string; externalUserId: string; telegramChatId: string; label: string };

type PoolSummary = {
  managedPoolId: string; label: string; poolAddress: string;
  mode: 'SHADOW' | 'PAUSED' | 'STOPPED'; role: 'PRIMARY' | 'REFERENCE';
  virtualNavUsd: number; strategyVersion: number;
  createdAt: string;      // ISO 8601
  daysOfData: number;     // 0 when no snapshots yet
};

type PoolPreview = {
  poolAddress: string;
  name: string | null;        // e.g. "SOL-USDC"
  tvlUsd: number | null; vol24hUsd: number | null; fees24hUsd: number | null;
  binStepBps: number | null; currentPrice: number | null;
};

/**
 * The normal UI accepts only a token mint. A pool address is deliberately not
 * an input to this method: pool discovery and selection belong to the service.
 */
type AdditionalLiquidityAnalysisRequest = {
  tokenMint: string;           // required SPL token mint address
  budgetUsd: number;           // positive amount the user is considering adding
  objective?: 'BALANCED' | 'DURABILITY' | 'MARKET_DEPTH' | 'FEE_CAPTURE';
};

type AdditionalLiquidityAnalysisReport = {
  status: 'READ_ONLY';
  tokenMint: string;
  budgetUsd: number;
  /** The service-selected, compatible primary pool. Never ask the user to paste it. */
  pool: {
    poolAddress: string;
    poolName: string | null;
    projectTokenSide: 'X' | 'Y';
    candidateCount: number;
    selectedBecause: string;
    automaticallySelectedFromCloseCandidates: boolean;
    tvlUsd: number;
    volume24hUsd: number;
    fees24hUsd: number | null;
    binStepBps: number;
    baseFeeBps: number | null;
    poolAgeHours: number | null;
  };
  /** Fixed reviewed recipes with market summary, risks, allocation, and tradeoffs. */
  analysis: AddLiquidityRecommendation;
  /** Limits of the public-data analysis, shown directly to the user. */
  limitations: string[];
};

/**
 * Bot-composition-only port. The bot may call `forTrustedBotTenant` only after
 * it has validated the actual GrammY direct-private-chat update and resolved
 * the active TenantRef for that chat. This plain in-process object is not a
 * cross-process authentication token.
 */
type DevnetStage0BotPort = {
  forTrustedBotTenant(tenant: TenantRef): DevnetStage0BotTenantCapability;
};

/** Tenant is closure-bound; callback calls carry no tenant or chat ID. */
type DevnetStage0BotTenantCapability = {
  getReviewCandidate(): Promise<DevnetStage0ReviewCandidate>;
  recordApproval(input: DevnetStage0ApprovalRequest): Promise<DevnetStage0ApprovalReceipt>;
};

/** Sanitized display card only: never raw plan/facts, message bytes, signature, or approval ID. */
type DevnetStage0ReviewCandidate = {
  candidateId: string;
  state: 'PENDING_CONFIRMATION';
  expiresAt: string;
  runId: string;
  projectWalletAddress: string;
  disposableMintAddress: string;
  projectTokenAtaAddress: string;
  supplyAtomic: string;
  tokenDecimals: 6;
  stage0DebitLamports: string;
  maximumStage0DebitLamports: string;
  minimumReserveLamports: string;
  projectedRemainingLamports: string;
  reviewDigest: string;
  messageSha256: string;
  executionAuthorization: 'NOT_GRANTED';
};

type DevnetStage0ApprovalRequest = {
  candidateId: string;
  expectedReviewDigest: string;
};

type DevnetStage0ApprovalReceipt = {
  status: 'APPROVAL_RECORDED';
  candidateId: string;
  reviewDigest: string;
  approvalState: 'PENDING';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
};

type StatusReport = {
  pool: PoolSummary;
  /** Telegram-ready HTML (NAV vs HODL vs full-range, fees, costs, time in
   *  range, pool stats, recent decisions). Send as-is; do NOT re-escape. */
  html: string;
  verdictPass: boolean;
};

type DecisionDetail = { kind: string; ts: string; reasons: string[]; applied: boolean };

type WhyReport = {
  pool: PoolSummary;
  lastNonHold: DecisionDetail | null;  // most recent COMPOUND/REBALANCE/EXIT, any age
  latest: DecisionDetail | null;       // most recent decision of any kind
  decisions24h: Record<string, number>; // e.g. { HOLD: 91, COMPOUND: 1 }
};

type StrategyInfo = { version: number; note: string; createdAt: string; params: Record<string, unknown> };

type VerdictReport = {
  pool: PoolSummary;
  shadowDays: number; hasRegimeChange: boolean; regimeRatio: number;
  beatsHodl: boolean; pass: boolean;
  lines: string[];   // three pre-rendered "✅/❌ ..." plain-text lines - escape before embedding in HTML
};

type ReplayReport = {
  pool: PoolSummary;
  fromTs: string; toTs: string;
  snapshots: number;           // 0 => nothing to replay yet
  results: {
    variant: string; ticks: number;
    finalNavUsd: number; hodlNavUsd: number; netVsHodlUsd: number; fullRangeUsd: number;
    totalFeesUsd: number; totalCostsUsd: number;
    rebalances: number; compounds: number; timeInRange: number; exited: boolean;
  }[];
};
```

`ServiceError` has a `code` field (union below) and a human-oriented
`message`. Never show raw messages of *unexpected* errors to the user;
`ServiceError.message` is written to be shown.

```ts
type ServiceErrorCode =
  | 'HANDOFF_INVALID' | 'HANDOFF_EXPIRED' | 'CHAT_ALREADY_LINKED' | 'ACCOUNT_SUSPENDED'
  | 'NOT_REGISTERED'
  | 'POOL_NOT_FOUND' | 'POOL_AMBIGUOUS' | 'NO_POOLS' | 'DUPLICATE_POOL'
  | 'POOL_UNREACHABLE' | 'INVALID_INPUT'
  | 'TOKEN_NOT_FOUND' | 'NO_SUPPORTED_POOL' | 'INSUFFICIENT_LIQUIDITY_DATA'
  | 'DEVNET_STAGE0_REVIEW_UNAVAILABLE' | 'DEVNET_STAGE0_REVIEW_AMBIGUOUS'
  | 'DEVNET_STAGE0_REVIEW_STALE' | 'DEVNET_STAGE0_APPROVAL_BLOCKED'
  | 'DEVNET_STAGE0_APPROVAL_RECONCILING';
```

### Token-mint-only pool resolution

`/liquidity` is intentionally simpler than `/add`: the user supplies an SPL
token mint, never a pair or pool address. The service is responsible for
discovering, filtering, and selecting the compatible pool. The initial scope
is active Meteora DLMM token/SOL pools; unsupported DEXs and quote assets are
observed only when useful for risk context and are never selected for a
recommendation.

The resolver must:

1. validate that the input is a token mint, then discover every supported
   token/SOL pool for that mint;
2. reject unreachable, stale, duplicate, empty, or price-unreliable pools;
3. score the remaining pools using liquidity, recent volume/activity,
   price-data quality, age, and liquidity concentration;
4. choose the best supported pool and return the plain-language reasons for
   that choice; and
5. return `NO_SUPPORTED_POOL` rather than guess when no eligible pool remains.

If two candidates are close, the report may name the runner-up and explain the
recommendation, but it still does not request a pool address. The selected
address is implementation detail for the report and any future explicit add
flow, not normal user input.

### Curated-strategy rule

The analyzer may rank only the curated strategies in
`AdditionalLiquidityAnalysisReport`: **Broad Spot**, **Core + Depth**, and
**Curve Depth**. Its scorer may use market and pool conditions to rank them,
but it must not invent a novel live distribution, claim certainty, or make an
autonomous on-chain decision. Every ranking must include token-specific
rationale, tradeoffs, risk flags, and an evidence limit.

The initial curated profiles are fixed and explainable:

- `BROAD_SPOT`: 100% one wide, balanced 69-bin Spot position.
- `CORE_PLUS_DEPTH`: 80% wide 69-bin Spot core plus 20% narrow 15-bin Curve
  sleeve.
- `CURVE_DEPTH`: 100% one narrow 15-bin Curve position.

`CORE_PLUS_DEPTH` means two new, separately governed positions: a broad Spot
core plus a narrower Curve sleeve. It never edits, withdraws, rebalances, or
otherwise touches the initial position or any existing position. The report is
only an analysis and a sizing preview; it does not create a transaction.

## 4. Command tree

Register all commands with `setMyCommands` at boot so Telegram shows the menu.

| Command | Behavior |
| --- | --- |
| `/start <token>` | `redeemHandoff(token, chatId)`; on success send the welcome (§5). No token: if `getTenantByChatId` finds a tenant, send the returning-user greeting; otherwise send the not-registered copy. |
| `/help` | List commands with one-line descriptions, restate the keyless guarantee. |
| `/add <pool-address>` | **Pool shadowing only.** `previewPool`; render preview (name, TVL, 24h vol, 24h fees, bin step); ask "How much would you actually deploy, in USD?"; the next plain number message from that chat completes it; then an inline-keyboard confirm (Shadow it / Cancel) calls `addPool` with `label = preview.name ?? address.slice(0, 8)`. It is not an add-liquidity command and must not resolve a token mint. |
| `/liquidity <token-mint>` | **Read-only additional-liquidity analyzer.** Ask "How much new liquidity should I analyze, in USD?"; the next positive plain number calls `analyzeAdditionalLiquidity({ tokenMint, budgetUsd })`. Render the auto-selected pool, selection reasons, market/risk flags, and the three ranked curated strategies. Clearly say that no transaction was created, no existing LP was changed, and a later add would be a separate position. Never ask for a pool or pair address. |
| `/launchplan` | Prompt for token amount, SOL amount, total supply, verified token decimals, and SOL/USD. Render the read-only 69-bin Spot planning default, cost estimate, buyer-capacity curve, and remaining blockers. Explicitly say that nothing launches, signs, or moves funds. |
| `/stage0review` | **Devnet test review only.** Available only from a direct private chat (chat/user IDs must match). After the bot validates that real update and resolves its active tenant, it obtains a tenant-scoped local capability from the bot-only Stage 0 port. That capability's `getReviewCandidate()` accepts no wallet, run, plan, chain fact, chat ID, or tenant ID from chat. Its second-card `recordApproval({ candidateId, expectedReviewDigest })` call carries only opaque server values; then render the no-sign/no-send receipt and stop. The in-memory card nonce is UI-only. No candidate preparation, signer, transaction, broadcast, or worker is reachable from this command. |
| `/pools` | `listPools`; table of label, mode, size, days of data. Empty: point at `/add`. |
| `/status [pool]` | `getStatus`; send `html` as-is. |
| `/why [pool]` | `getWhy`; render §5 layout from the structured fields. |
| `/strategy` | `getStrategy`; version, note, date, then the gate parameters grouped (rebalance / compound / exit / golive keys) with one-line explanations from §5. |
| `/replay [pool]` | `runReplay`; `snapshots === 0` => "No stored snapshots yet - the loop needs to run first." Else render the variants as an aligned `<pre>` table (variant, net vs HODL, fees, costs, rebal, in-range). |
| `/verdict [pool]` | `getVerdict`; the three lines, then "GATE CLEAR - worth discussing next steps." or "KEEP SHADOWING." |
| `/pause [pool]`, `/resume [pool]` | `pausePool` / `resumePool`; confirm what changed. |
| `/remove [pool]` | Inline-keyboard confirm ("Stop shadowing - history is kept") then `removePool`. |

Every command except `/start` and `/help` first resolves the tenant via
`getTenantByChatId`; `null` => the not-registered copy (§5). `[pool]` is the
raw remainder of the message text, passed to the service verbatim (trimmed);
the service does the matching.

**Conversation state** (the pending `/add` and `/liquidity` size questions,
`/launchplan` input, and ordinary pending confirmations) may live in an in-memory
`Map<chatId, PendingState>` - this is
v1, a restart may drop a pending prompt mid-flow and that is acceptable. A
fresh `/add`, `/liquidity`, or `/cancel` clears the chat's pending state.

`/stage0review` is the exception: its in-memory nonce only disarms or
re-renders the card. The durable server-owned reviewed candidate and approval
ledger are the authorization records. A restart or stale callback must fail
closed, not select a new candidate or issue a second approval.

## 5. Copy

Verbatim where quoted; match the register elsewhere: plain, confident, no
hype, no emoji outside status marks (✅ ❌ ⚠️ 🚨).

**Welcome (after successful handoff):**
> I never ask for a private key and I cannot hold one. I watch your pool and
> tell you what active management *would* have earned, against just holding.
> When the evidence says it's worth doing, you decide what happens next.
>
> Add your first pool with /add - paste a Meteora DLMM pool address.

**Not registered:**
> This chat isn't linked to an account yet. Ask the Armara bot for an LP-agent
> link - it hands you off here with a one-time token.

**`/why` layout:** header with pool label; if `lastNonHold` exists: kind +
timestamp, then each reason as a `•` bullet line (escape HTML). Then "Since
then: HOLD ×N" from `decisions24h`. If `lastNonHold` is null: "No non-HOLD
decisions yet. The latest tick decided:" followed by `latest` reasons - that
trail shows which gates are open and how close the closed ones are.

**`/strategy` gate explanations (one line each, reuse verbatim):**
- exit: "leave when the pool's volume/TVL stays under the floor too long"
- rebalance: "re-centre only when out of range, past the edge, settled, and the fees would repay the cost"
- compound: "fold pending fees back in once they clear the minimum"
- golive: "the advisory gate: enough days, a regime change, and beating HODL"

**`/liquidity` result layout:** Start with the token mint and selected SOL
pool, then one short paragraph explaining why that pool won. Show the budget,
public market-data quality, and warnings before recommendations. List the
three strategies in rank order. Each entry includes its allocation,
plain-language rationale, and tradeoff. Show all limitations of the public
data before this exact statement:

> This is an analysis only. Nothing was deposited, signed, moved, withdrawn,
> or changed. Any future liquidity add will be a new, separate position and
> will not modify your original LP.

**Errors (§3 codes):** `HANDOFF_INVALID` → "That link didn't check out: ask
the Armara bot for a fresh one."; `HANDOFF_EXPIRED` → "That link expired -
they're one-time and short-lived. Ask the Armara bot for a fresh one.";
`NO_POOLS` → "No pools yet - add one with /add."; `POOL_AMBIGUOUS` → show the
matching labels and ask which; `DUPLICATE_POOL` → "Already shadowing that
pool."; `POOL_UNREACHABLE` → "That doesn't look like a reachable Meteora DLMM
pool - check the address."; others: show `ServiceError.message`.

**Additional-liquidity errors:** `TOKEN_NOT_FOUND` → "That doesn't look like
a token mint I can analyze - check the address."; `NO_SUPPORTED_POOL` → "I
couldn't find an active supported SOL liquidity pool for that token yet.";
`INSUFFICIENT_LIQUIDITY_DATA` → "I found a pool, but there isn't enough
reliable market data to recommend a liquidity model yet."

**Devnet Stage 0 errors:** `DEVNET_STAGE0_REVIEW_UNAVAILABLE` means there is
no fresh server-reviewed test waiting; `DEVNET_STAGE0_REVIEW_AMBIGUOUS` means
operator review is required; `DEVNET_STAGE0_REVIEW_STALE` means the displayed
review changed or expired; `DEVNET_STAGE0_APPROVAL_BLOCKED` means no one-time
approval was recorded; and `DEVNET_STAGE0_APPROVAL_RECONCILING` means a prior
confirmation is being reconciled. Each response must explicitly say that no
signature, broadcast, or movement occurred unless a future signer-specific
flow can prove otherwise.

## 6. Escaping rule

`StatusReport.html` is already HTML - send untouched. Everything else the bot
composes is plain text that must pass through an `escapeHtml` (escape `&`,
`<`, `>`) before being wrapped in the bot's own `<b>`/`<i>`/`<pre>` tags.
Reasons strings, labels, and `VerdictReport.lines` are plain text.

## 7. Out of scope - do not build

- `/wallet`, `/harvest`, `/rebalance`, `/close`, `/settings`: absent by
  design; their absence is the product guarantee (and sizing changes are
  `/remove` + `/add`, which keeps the evidence honest).
- `/liquidity` is analysis-only in this phase. It must not build, sign, send,
  deposit, withdraw, rebalance, or schedule an add-liquidity transaction. A
  future execution flow needs its own explicit confirmation and must create a
  new position rather than modify any initial or existing position.
- No webhooks, no HTTP server, no new dependencies, no signer, no custody
  adapter, no sender, no transaction queue, and no execution worker. The
  narrow Stage 0 reviewed-candidate/approval-ledger extension below is the
  only exception to the earlier bot-only/service-only scope; its migration is
  intentionally unapplied and it is not authorization to move funds.

### Initial-liquidity planning extension

`/launchplan` is the only launch-related command. It is read-only and cannot
confirm or execute a launch. For this extension, pure planning additions to the
service contract are in scope; signing, sending, webhooks, HTTP endpoints,
database migrations, and new dependencies remain out of scope. This extension
supersedes the older bot-only boundary above only for the pure planning method.

### Additional-liquidity analysis extension

`/liquidity` is the only additional-liquidity command in this phase. The pure,
read-only pool-resolution and strategy-analysis method in §3 is in scope for
the service contract; signing, sending, deposit creation, scheduling, and all
position changes remain out of scope. This extension supersedes the older
bot-only boundary above only for the pure analysis method.

### Devnet Stage 0 review extension

`/stage0review` may display and confirm only an already server-owned,
short-lived Stage 0 disposable-test-mint review. The bot validates a real
direct-private-chat update, resolves the active tenant, and obtains a
tenant-scoped local capability from the bot composition root. It never sends a
chat/user ID, wallet, run, plan, or chain fact through a generic service call;
the later capability calls carry only opaque candidate/digest values. The
capability is an in-process least-authority boundary, not cryptographic user
authentication: do not expose it to HTTP, IPC, plugins, or another process.
The durable candidate and approval-ledger code are local-only until their
migrations are deliberately deployed; no trusted fact collector, signer,
broadcaster, Devnet execution, or automatic follow-up action is in scope.

## 8. Acceptance

1. `pnpm typecheck`, `pnpm lint`, `pnpm test` all pass (bot handlers should
   be structured so command → service call → render is testable; a vitest
   file for the renderers with fixture data is expected - test that `/why`
   escapes `<` in reasons, `/replay` renders a 0-snapshot report, chunking
   splits >4096-char payloads, and `/liquidity` renders a selected pool plus
   all three strategy cards without exposing a pool-address input).
2. With `DATABASE_URL` + `TELEGRAM_BOT_TOKEN` set, `pnpm bot` starts, and the
   full flow works against a scratch DB: issue a token with
   `pnpm handoff:issue --user test-1 --label "Test"`, deep-link `/start`,
   `/add` a real DLMM pool address through the confirm flow, `/pools`,
   `/status`, `/why`, `/pause`, `/resume`, `/remove`; separately, run
   `/liquidity <token-mint>` through its budget prompt and verify it makes one
   read-only analysis call, never calls `addPool`, and leaves all existing
   pools unchanged.
3. `git grep -iE 'keypair|mnemonic|private.?key' src/bot/` returns nothing.
4. With faked services only, `/stage0review` works only for a direct private
   chat, shows a sanitized review card, rechecks the candidate before the
   second card, and records at most one approval. Verify that its service calls
   contain only a closure-bound bot capability plus opaque candidate/digest
   values; they never contain a plan, chain facts, chat/tenant ID, message
   bytes, signature, approval ID, or transaction. A stale/reconciling callback
   must not retry or sign.
