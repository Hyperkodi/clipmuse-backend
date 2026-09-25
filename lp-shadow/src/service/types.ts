/**
 * The service contract consumed by the Telegram bot layer.
 *
 * These shapes are the API between the back-end and `src/bot/`: the bot may
 * import nothing deeper (enforced in eslint.config.js). Keep this file in
 * lockstep with docs/FRONTEND_TELEGRAM_BOT.md §3; that document is the spec
 * the front-end was built against.
 *
 * Dates cross the boundary as ISO 8601 strings, money as plain numbers (USD),
 * so the payloads are JSON-safe if the bot ever moves out of process.
 */

import type { LaunchExecutionCapReadiness } from '../strategy/launchExecutionCaps.js';
import type {
  InitialLiquidityLaunchPlan,
  LaunchBinStepSensitivity,
} from '../strategy/launchPlanner.js';
import type {
  AddLiquidityObjective,
  AddLiquidityRecommendation,
} from '../strategy/addLiquidityRecommendation.js';
import type { LpBreakEvenResult } from '../strategy/lpBreakEven.js';
import type { TokenSafetyResult } from '../tokenSafety/index.js';

export type TenantRef = {
  tenantId: string;
  externalUserId: string;
  telegramChatId: string;
  label: string;
};

export type PoolSummary = {
  managedPoolId: string;
  label: string;
  poolAddress: string;
  mode: 'SHADOW' | 'PAUSED' | 'STOPPED';
  role: 'PRIMARY' | 'REFERENCE';
  virtualNavUsd: number;
  strategyVersion: number;
  createdAt: string;
  /** Days between the pool's first stored snapshot and now; 0 before data. */
  daysOfData: number;
};

export type PoolPreview = {
  poolAddress: string;
  name: string | null;
  tvlUsd: number | null;
  vol24hUsd: number | null;
  fees24hUsd: number | null;
  binStepBps: number | null;
  currentPrice: number | null;
};

export type StatusReport = {
  pool: PoolSummary;
  /**
   * Telegram-ready HTML built by the same code as the daily report. The bot
   * sends this as-is with parse_mode HTML and must not escape it again.
   */
  html: string;
  verdictPass: boolean;
};

export type DecisionDetail = {
  kind: string;
  ts: string;
  /** The full gate trail, in evaluation order. Plain text - escape before HTML. */
  reasons: string[];
  applied: boolean;
};

export type WhyReport = {
  pool: PoolSummary;
  /** Most recent COMPOUND/REBALANCE/EXIT, however old. */
  lastNonHold: DecisionDetail | null;
  /** Most recent decision of any kind - its trail shows how close each gate is. */
  latest: DecisionDetail | null;
  /** Decision counts over the last 24h, e.g. { HOLD: 91, COMPOUND: 1 }. */
  decisions24h: Record<string, number>;
};

export type StrategyInfo = {
  version: number;
  note: string;
  createdAt: string;
  params: Record<string, unknown>;
};

export type VerdictReport = {
  pool: PoolSummary;
  shadowDays: number;
  hasRegimeChange: boolean;
  regimeRatio: number;
  beatsHodl: boolean;
  pass: boolean;
  /** Three pre-rendered "✅/❌ ..." plain-text lines. Escape before HTML. */
  lines: string[];
};

export type ReplayVariantResult = {
  variant: string;
  ticks: number;
  finalNavUsd: number;
  hodlNavUsd: number;
  netVsHodlUsd: number;
  fullRangeUsd: number;
  totalFeesUsd: number;
  totalCostsUsd: number;
  rebalances: number;
  compounds: number;
  timeInRange: number;
  exited: boolean;
};

export type ReplayReport = {
  pool: PoolSummary;
  fromTs: string;
  toTs: string;
  /** Snapshot count in the window; 0 means there is nothing to replay yet. */
  snapshots: number;
  results: ReplayVariantResult[];
};

export type WithdrawalReceipt = {
  requestId: string;
  status: 'REQUESTED';
  withdrawalAddress: string;
  requestedAt: string;
};

export type InitialLiquidityPlanRequest = {
  tokenAmount: number;
  solAmount: number;
  tokenSupply: number;
  tokenDecimals: number;
  solPriceUsd: number;
};

export type InitialLiquidityPlanningReport = {
  status: 'READ_ONLY';
  defaults: {
    poolType: 'DLMM_STANDARD_DUAL_SIDED';
    binStepBps: 50;
    baseFeeBps: 30;
    distributionShape: 'SPOT';
    fundedBins: 69;
    averageImpactBps: 100;
    gasReserveSol: 0.05;
  };
  plan: InitialLiquidityLaunchPlan;
  comparisons: InitialLiquidityLaunchPlan[];
  binStepSensitivity: LaunchBinStepSensitivity[];
  executionCapReadiness: LaunchExecutionCapReadiness;
  strategyDecision: {
    selected: 'SPOT_69';
    rationale: string[];
    wideComparison: Array<{
      distributionShape: 'SPOT' | 'CURVE' | 'BID_ASK';
      openingCapacityAtOnePctSol: number;
      minimumSampledInRangeCapacityAtOnePctSol: number;
      downsideCoveragePct: number;
      upsideCoveragePct: number;
    }>;
    evidenceLimit: string;
  };
  blockers: string[];
};

/**
 * Read-only analysis request for a token's primary Meteora SOL DLMM pool.
 * The token mint is the only on-chain identifier the chat user supplies.
 */
export type AdditionalLiquidityAnalysisRequest = {
  tokenMint: string;
  /** Total market value (token + SOL) to model for newly created positions. */
  budgetUsd: number;
  objective?: AddLiquidityObjective;
};

/** The pool automatically selected from the supported SOL-paired candidates. */
export type AdditionalLiquidityPoolSelection = {
  poolAddress: string;
  poolName: string | null;
  projectTokenSide: 'X' | 'Y';
  candidateCount: number;
  selectedBecause: string;
  /** True when close candidates existed but the highest-ranked pool was chosen automatically. */
  automaticallySelectedFromCloseCandidates: boolean;
  tvlUsd: number;
  volume24hUsd: number;
  fees24hUsd: number | null;
  binStepBps: number;
  baseFeeBps: number | null;
  poolAgeHours: number | null;
};

/**
 * A deterministic strategy preview only. It cannot build, sign, submit, or
 * alter a position; any eventual add must be a separate explicit workflow.
 */
/** Carried through so the UI reaches the refusal categories, not just a boolean. */
export type AdditionalLiquidityTokenSafety = {
  observedAtSlot: number | null;
  projectToken: TokenSafetyResult;
  quoteToken: TokenSafetyResult;
};

export type AdditionalLiquidityAnalysisReport = {
  status: 'READ_ONLY';
  tokenMint: string;
  budgetUsd: number;
  pool: AdditionalLiquidityPoolSelection;
  analysis: AddLiquidityRecommendation;
  /**
   * Full screen results for both legs, so the five refusal categories and the
   * overridable codes stay reachable instead of collapsing into one boolean.
   * null when no screen is configured for this deployment.
   */
  tokenSafety: AdditionalLiquidityTokenSafety | null;
  /** Whether fee income plausibly covers divergence loss. Never a forecast. */
  breakEven: LpBreakEvenResult | null;
  /** Known limits of the public-data preview, written for the person in chat. */
  limitations: string[];
};

/**
 * A server-owned, read-only review card for the narrowly scoped Devnet Stage 0
 * disposable-test-mint setup. This is deliberately a presentation DTO: it
 * contains no plan/facts payload, transaction/message bytes, signature,
 * private material, or execution authority.
 */
export type DevnetStage0ReviewCandidate = {
  candidateId: string;
  state: 'PENDING_CONFIRMATION';
  expiresAt: string;
  runId: string;
  projectWalletAddress: string;
  disposableMintAddress: string;
  projectTokenAtaAddress: string;
  supplyAtomic: string;
  tokenDecimals: 6;
  /** Exact rent-and-fee debit bound into this one reviewed Stage 0 message. */
  stage0DebitLamports: string;
  /** Fixed conservative ceiling for Stage 0 rent and fees: 0.4 SOL. */
  maximumStage0DebitLamports: string;
  /** Fixed native-SOL reserve that this review must preserve: 2.5 SOL. */
  minimumReserveLamports: string;
  projectedRemainingLamports: string;
  reviewDigest: string;
  messageSha256: string;
  executionAuthorization: 'NOT_GRANTED';
};

/** Input from the bot contains only opaque server identifiers, never review facts or wallet data. */
export type DevnetStage0ApprovalRequest = {
  candidateId: string;
  expectedReviewDigest: string;
};

/**
 * A durable one-use approval was recorded. This is not a signature, a queued
 * job, a broadcast request, or confirmation that anything happened on-chain.
 */
export type DevnetStage0ApprovalReceipt = {
  status: 'APPROVAL_RECORDED';
  candidateId: string;
  reviewDigest: string;
  approvalState: 'PENDING';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
};

/**
 * A tenant-scoped object capability handed only to the Telegram bot after it
 * has validated a real direct-private-chat update and resolved that chat's
 * active tenant. It carries the tenant ID in a server-side closure, so later
 * review/approval calls accept no chat ID or tenant ID from a callback.
 *
 * This is deliberately not an authentication token and must never cross a
 * process or HTTP boundary. Code that receives this capability is trusted
 * in-process code; a production multi-process boundary needs independently
 * verifiable ingress/session authentication.
 */
export type DevnetStage0BotTenantCapability = Readonly<{
  getReviewCandidate(): Promise<DevnetStage0ReviewCandidate>;
  recordApproval(input: DevnetStage0ApprovalRequest): Promise<DevnetStage0ApprovalReceipt>;
}>;

/**
 * Composition-root-only Stage 0 port. It is not part of `LpShadowService`.
 * `forTrustedBotTenant` must receive the `TenantRef` just resolved by the bot
 * from a validated GrammY update; it validates shape, not provenance.
 */
export type DevnetStage0BotPort = Readonly<{
  forTrustedBotTenant(tenant: TenantRef): DevnetStage0BotTenantCapability;
}>;

export type LpShadowService = {
  redeemHandoff(token: string, telegramChatId: string): Promise<TenantRef>;
  getTenantByChatId(telegramChatId: string): Promise<TenantRef | null>;

  previewPool(poolAddress: string): Promise<PoolPreview>;
  addPool(
    tenantId: string,
    input: { poolAddress: string; label: string; virtualNavUsd: number },
  ): Promise<PoolSummary>;
  listPools(tenantId: string): Promise<PoolSummary[]>;

  getStatus(tenantId: string, poolRef?: string): Promise<StatusReport>;
  getWhy(tenantId: string, poolRef?: string): Promise<WhyReport>;
  getVerdict(tenantId: string, poolRef?: string): Promise<VerdictReport>;
  runReplay(
    tenantId: string,
    poolRef?: string,
    opts?: { fromDays?: number },
  ): Promise<ReplayReport>;
  getStrategy(): Promise<StrategyInfo>;
  planInitialLiquidity(input: InitialLiquidityPlanRequest): Promise<InitialLiquidityPlanningReport>;
  analyzeAdditionalLiquidity(
    input: AdditionalLiquidityAnalysisRequest,
  ): Promise<AdditionalLiquidityAnalysisReport>;
  pausePool(tenantId: string, poolRef?: string): Promise<PoolSummary>;
  resumePool(tenantId: string, poolRef?: string): Promise<PoolSummary>;
  removePool(tenantId: string, poolRef?: string): Promise<PoolSummary>;
  requestWithdrawal(tenantId: string): Promise<WithdrawalReceipt>;

  getBotToken(): string;
  close(): Promise<void>;
};

/**
 * Bot-only bootstrap result. The regular service surface intentionally omits
 * Stage 0; only the bot composition root receives the separate narrow port.
 */
export type LpShadowBotRuntime = Readonly<{
  service: LpShadowService;
  stage0: DevnetStage0BotPort;
}>;
