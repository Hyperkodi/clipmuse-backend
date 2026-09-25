/**
 * A grammY bot driven by synthetic updates, with the service faked and no
 * network anywhere.
 *
 * The handlers are where every confirmed front-end defect lived (stale
 * confirmation cards, pending state, error copy), so they need to be
 * exercised, not just their renderers. `botInfo` is supplied so construction
 * never calls getMe, and an API transformer captures outbound calls instead of
 * performing them.
 */
import type { Bot } from 'grammy';
import type {
  AdditionalLiquidityAnalysisReport,
  DevnetStage0ApprovalReceipt,
  DevnetStage0BotPort,
  DevnetStage0ReviewCandidate,
  LpShadowService,
  PoolPreview,
  PoolSummary,
  ReplayReport,
  StatusReport,
  StrategyInfo,
  TenantRef,
  VerdictReport,
  WhyReport,
  WithdrawalReceipt,
} from '../../src/service/index.js';
import { createLpBot } from '../../src/bot/bot.js';
import { recommendAddLiquidity } from '../../src/strategy/addLiquidityRecommendation.js';

export type ApiCall = { method: string; payload: Record<string, unknown> };

export const TEST_CHAT_ID = 4242;

export const FAKE_POOL: PoolSummary = {
  managedPoolId: 'pool-1',
  label: 'SOL-USDC',
  poolAddress: 'So11111111111111111111111111111111111111112',
  mode: 'SHADOW',
  role: 'PRIMARY',
  virtualNavUsd: 10_000,
  strategyVersion: 1,
  createdAt: '2026-08-01T00:00:00.000Z',
  daysOfData: 12.5,
};

export const FAKE_PREVIEW: PoolPreview = {
  poolAddress: FAKE_POOL.poolAddress,
  name: 'SOL-USDC',
  tvlUsd: 1_000_000,
  vol24hUsd: 250_000,
  fees24hUsd: 500,
  binStepBps: 10,
  currentPrice: 150,
};

export const FAKE_TENANT: TenantRef = {
  tenantId: 'tenant-1',
  externalUserId: 'user-1',
  telegramChatId: String(TEST_CHAT_ID),
  label: 'Test Project',
};

export const FAKE_ADDITIONAL_LIQUIDITY_ANALYSIS: AdditionalLiquidityAnalysisReport = {
  status: 'READ_ONLY',
  tokenMint: 'ExampleTokenMint1111111111111111111111111111111',
  budgetUsd: 1_000,
  pool: {
    poolAddress: 'ExamplePoolAddress1111111111111111111111111111',
    poolName: 'Example / SOL',
    projectTokenSide: 'X',
    candidateCount: 1,
    selectedBecause: 'Only one eligible active Meteora SOL DLMM pool was found for this token.',
    automaticallySelectedFromCloseCandidates: false,
    tvlUsd: 100_000,
    volume24hUsd: 80_000,
    fees24hUsd: 800,
    binStepBps: 25,
    baseFeeBps: 100,
    poolAgeHours: 480,
  },
  analysis: recommendAddLiquidity({
    pool: {
      tokenMint: 'ExampleTokenMint1111111111111111111111111111111',
      poolAddress: 'ExamplePoolAddress1111111111111111111111111111',
      poolLabel: 'Example / SOL',
      isSupported: true,
      currentPrice: 0.02,
      tvlUsd: 100_000,
      volume24hUsd: 80_000,
      fees24hUsd: 800,
      depth1PctUsd: null,
      binStepBps: 25,
      feeBps: 100,
      poolAgeHours: 480,
      priceChange1hPct: 1,
      priceChange24hPct: 4,
      realizedVolatility24hPct: 6,
      riskFlags: ['TOKEN_SAFETY_UNVERIFIED'],
    },
    budgetUsd: 1_000,
  }),
  tokenSafety: null,
  breakEven: null,
  limitations: [
    'One-percent executable depth is not available from the public pool feed, so depth is not estimated from TVL.',
    'This preview does not yet perform a full token-safety screen; review the token before any future deposit.',
  ],
};

/** A sanitized, server-owned candidate; it intentionally contains no raw plan or transaction data. */
export const FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE: DevnetStage0ReviewCandidate = {
  candidateId: 'stage0-candidate-test-1',
  state: 'PENDING_CONFIRMATION',
  expiresAt: '2026-08-15T12:05:00.000Z',
  runId: 'devnet-stage0-test-20260815-a',
  projectWalletAddress: 'Stage0ProjectWallet11111111111111111111111111',
  disposableMintAddress: 'Stage0DisposableMint111111111111111111111111',
  projectTokenAtaAddress: 'Stage0ProjectAta111111111111111111111111111',
  supplyAtomic: '151515151515',
  tokenDecimals: 6,
  stage0DebitLamports: '3500000',
  maximumStage0DebitLamports: '400000000',
  minimumReserveLamports: '2500000000',
  projectedRemainingLamports: '2996500000',
  reviewDigest: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  messageSha256: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  executionAuthorization: 'NOT_GRANTED',
};

export const FAKE_DEVNET_STAGE0_APPROVAL_RECEIPT: DevnetStage0ApprovalReceipt = {
  status: 'APPROVAL_RECORDED',
  candidateId: FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE.candidateId,
  reviewDigest: FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE.reviewDigest,
  approvalState: 'PENDING',
  signingAuthorization: 'NOT_GRANTED',
  broadcastAuthorization: 'NOT_GRANTED',
};

export type FakeStage0BotPort = DevnetStage0BotPort & {
  calls: { method: string; args: unknown[] }[];
};

/** A separate bot-only Stage 0 capability fake; it is not part of the generic service. */
export function createFakeStage0BotPort(input: {
  getReviewCandidate?: () => Promise<DevnetStage0ReviewCandidate> | DevnetStage0ReviewCandidate;
  recordApproval?: (
    value: { candidateId: string; expectedReviewDigest: string },
  ) => Promise<DevnetStage0ApprovalReceipt> | DevnetStage0ApprovalReceipt;
} = {}): FakeStage0BotPort {
  const calls: { method: string; args: unknown[] }[] = [];
  return Object.freeze(Object.assign({
    forTrustedBotTenant(tenant: TenantRef) {
      calls.push({ method: 'forTrustedBotTenant', args: [tenant] });
      return Object.freeze({
        getReviewCandidate: async () => {
          calls.push({ method: 'getReviewCandidate', args: [] });
          return input.getReviewCandidate === undefined
            ? FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE
            : await input.getReviewCandidate();
        },
        recordApproval: async (value: { candidateId: string; expectedReviewDigest: string }) => {
          calls.push({ method: 'recordApproval', args: [value] });
          return input.recordApproval === undefined
            ? FAKE_DEVNET_STAGE0_APPROVAL_RECEIPT
            : await input.recordApproval(value);
        },
      });
    },
  }, { calls }));
}

/** Every service method, recording its calls; override any of them per test. */
export function createFakeService(
  overrides: Partial<LpShadowService> = {},
): LpShadowService & { calls: { method: string; args: unknown[] }[] } {
  const calls: { method: string; args: unknown[] }[] = [];
  const record =
    <T>(method: string, result: T) =>
    async (...args: unknown[]): Promise<T> => {
      calls.push({ method, args });
      return result;
    };

  const status: StatusReport = {
    pool: FAKE_POOL,
    html: '<b>lp-shadow - SOL-USDC</b>\nNAV strategy $10,180.22',
    verdictPass: false,
  };
  const why: WhyReport = {
    pool: FAKE_POOL,
    lastNonHold: {
      kind: 'REBALANCE',
      ts: '2026-08-12T09:00:00.000Z',
      reasons: ['b. oor dwell PASS: 47.0min out of range, needs 30.0min'],
      applied: true,
    },
    latest: {
      kind: 'HOLD',
      ts: '2026-08-13T06:00:00.000Z',
      reasons: ['a. in range'],
      applied: false,
    },
    decisions24h: { HOLD: 91, REBALANCE: 1 },
  };
  const strategy: StrategyInfo = {
    version: 1,
    note: 'seeded from config/default.toml',
    createdAt: '2026-08-01T00:00:00.000Z',
    params: {
      oorDwellMin: 30,
      edgeOvershootPct: 1,
      settleBandPct: 0.5,
      settleMin: 15,
      costCoverageMultiple: 3,
      inRangeShareEstimate: 0.7,
      minFeesUsd: 5,
      minFeesPctNav: 0.001,
      volTvlFloor: 0.2,
      volTvlDwellHours: 24,
      goLiveMinShadowDays: 28,
      goLiveRegimeChangeRatio: 2,
    },
  };
  const verdict: VerdictReport = {
    pool: FAKE_POOL,
    shadowDays: 12.5,
    hasRegimeChange: false,
    regimeRatio: 1.4,
    beatsHodl: true,
    pass: false,
    lines: ['❌ shadow window 12.5d / 28d', '❌ vol regime change', '✅ strategy beats HODL'],
  };
  const replay: ReplayReport = {
    pool: FAKE_POOL,
    fromTs: '2026-07-14T00:00:00.000Z',
    toTs: '2026-08-13T00:00:00.000Z',
    snapshots: 1440,
    results: [
      {
        variant: 'stamped v1',
        ticks: 1440,
        finalNavUsd: 10_180.22,
        hodlNavUsd: 10_148.12,
        netVsHodlUsd: 32.1,
        fullRangeUsd: 10_100,
        totalFeesUsd: 118.4,
        totalCostsUsd: 86.3,
        rebalances: 6,
        compounds: 3,
        timeInRange: 0.82,
        exited: false,
      },
    ],
  };
  const withdrawal: WithdrawalReceipt = {
    requestId: 'withdrawal-1',
    status: 'REQUESTED',
    withdrawalAddress: 'FounderWithdrawal1111111111111111111111111',
    requestedAt: '2026-08-13T00:00:00.000Z',
  };

  const base: LpShadowService = {
    redeemHandoff: record('redeemHandoff', FAKE_TENANT),
    getTenantByChatId: record('getTenantByChatId', FAKE_TENANT as TenantRef | null),
    previewPool: record('previewPool', FAKE_PREVIEW),
    addPool: record('addPool', FAKE_POOL),
    listPools: record('listPools', [FAKE_POOL]),
    getStatus: record('getStatus', status),
    getWhy: record('getWhy', why),
    getVerdict: record('getVerdict', verdict),
    runReplay: record('runReplay', replay),
    getStrategy: record('getStrategy', strategy),
    planInitialLiquidity: record('planInitialLiquidity', undefined as never),
    analyzeAdditionalLiquidity: record('analyzeAdditionalLiquidity', FAKE_ADDITIONAL_LIQUIDITY_ANALYSIS),
    pausePool: record('pausePool', { ...FAKE_POOL, mode: 'PAUSED' as const }),
    resumePool: record('resumePool', FAKE_POOL),
    removePool: record('removePool', { ...FAKE_POOL, mode: 'STOPPED' as const }),
    requestWithdrawal: record('requestWithdrawal', withdrawal),
    getBotToken: () => 'test-token',
    close: async () => undefined,
  };

  return Object.assign(base, overrides, { calls });
}

export type Harness = {
  bot: Bot;
  calls: ApiCall[];
  /** Outbound sendMessage texts, in order. */
  texts(): string[];
  /** The most recent sendMessage payload. */
  lastMessage(): Record<string, unknown> | undefined;
  send(text: string): Promise<void>;
  tap(callbackData: string, messageId?: number): Promise<void>;
  reset(): void;
};

export function createHarness(
  service: LpShadowService,
  stage0: DevnetStage0BotPort = createFakeStage0BotPort(),
): Harness {
  const bot = createLpBot('12345:test-token-value', service, stage0);
  const calls: ApiCall[] = [];

  // Intercept every API call: nothing leaves the process, and each call is
  // recorded for assertions. A transformer receives (prev, method, payload,
  // signal) and returns the raw ApiResponse.
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload: payload as Record<string, unknown> });
    const result =
      method === 'sendMessage'
        ? {
            message_id: calls.length,
            date: 0,
            chat: { id: TEST_CHAT_ID, type: 'private' },
          }
        : true;
    return { ok: true, result } as never;
  });
  // Supplied so construction never calls getMe. Cast rather than enumerated:
  // grammY keeps adding capability flags to UserFromGetMe, none of which mean
  // anything to a test double, and chasing the list breaks on every bump.
  bot.botInfo = {
    id: 1,
    is_bot: true,
    first_name: 'LP Shadow',
    username: 'lp_shadow_test_bot',
    can_join_groups: false,
    can_read_all_group_messages: false,
    supports_inline_queries: false,
  } as typeof bot.botInfo;

  let updateId = 0;
  // In a one-to-one Telegram chat the chat ID is the user's ID. Keeping the
  // harness realistic lets security-sensitive private-chat handlers assert
  // that invariant without relaxing their production check.
  const from = { id: TEST_CHAT_ID, is_bot: false, first_name: 'Ryan' };
  const chat = { id: TEST_CHAT_ID, type: 'private' as const, first_name: 'Ryan' };

  return {
    bot,
    calls,
    texts: () =>
      calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.payload.text)),
    lastMessage: () => calls.filter((c) => c.method === 'sendMessage').at(-1)?.payload,
    async send(text: string): Promise<void> {
      updateId += 1;
      await bot.handleUpdate({
        update_id: updateId,
        message: {
          message_id: updateId,
          date: Math.floor(updateId),
          chat,
          from,
          text,
          entities: text.startsWith('/')
            ? [{ type: 'bot_command' as const, offset: 0, length: text.split(' ')[0]!.length }]
            : undefined,
        },
      });
    },
    async tap(callbackData: string, messageId = 1): Promise<void> {
      updateId += 1;
      await bot.handleUpdate({
        update_id: updateId,
        callback_query: {
          id: String(updateId),
          from,
          chat_instance: 'ci',
          data: callbackData,
          message: {
            message_id: messageId,
            date: Math.floor(updateId),
            chat,
            from: { id: 1, is_bot: true, first_name: 'LP Shadow' },
            text: 'card',
          },
        },
      });
    },
    reset(): void {
      calls.length = 0;
    },
  };
}

/** The callback data of the inline button whose label matches `pattern`. */
export function buttonData(
  payload: Record<string, unknown> | undefined,
  pattern: RegExp,
): string | undefined {
  const markup = payload?.reply_markup as
    | { inline_keyboard?: { text: string; callback_data?: string }[][] }
    | undefined;
  for (const row of markup?.inline_keyboard ?? []) {
    for (const button of row) {
      if (pattern.test(button.text)) return button.callback_data;
    }
  }
  return undefined;
}
