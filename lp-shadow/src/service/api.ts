/**
 * The service factory: wires config + Prisma into the LpShadowService object
 * the bot layer consumes. This file is glue; the behavior lives in the sibling
 * modules and, beneath them, in the same registry/report/replay code the loop
 * and the CLIs use: the bot is just another caller.
 */
import 'dotenv/config';
import { loadEnv, loadRawConfig, toExecutionConfig, toParams } from '../config.js';
import { disconnectPrisma, getPrisma } from '../ledger/prisma.js';
import { publishStrategyVersion } from '../ledger/registry.js';
import { BINS_PER_CLASSIC_POSITION } from '../poller/sdkConstants.js';
import { createPrismaCappedInitialLiquidityStage0ReviewedCandidateConfirmationService } from '../devnet/cappedInitialLiquidityStage0ReviewedCandidateStore.js';
import { ServiceError } from './errors.js';
import { analyzeAdditionalLiquidity } from './addLiquidityAnalysis.js';
import { createRpcTokenPairScreen } from './tokenSafetyScreenSource.js';
import { getTenantByChatId, redeemHandoff } from './handoff.js';
import {
  addPool,
  listPoolRows,
  previewPool,
  resolvePoolRow,
  summarize,
  transitionMode,
} from './pools.js';
import { runReplayForPool } from './replay.js';
import { getStatus, getStrategy, getVerdict, getWhy, type GoLiveCache } from './reports.js';
import type {
  DevnetStage0BotPort,
  LpShadowBotRuntime,
  LpShadowService,
  PoolSummary,
} from './types.js';
import { requestFullWithdrawal } from './withdrawals.js';
import { planInitialLiquidityForLaunch } from './launchPlanning.js';
import { createDevnetStage0ApprovalFacade, createDevnetStage0BotPort } from './stage0Approval.js';

type ServiceRuntime = Readonly<{
  service: LpShadowService;
  stage0: DevnetStage0BotPort | null;
}>;

async function createRuntime(includeBotStage0: boolean): Promise<ServiceRuntime> {
  const env = loadEnv();
  const rawConfig = loadRawConfig();
  const configParams = toParams(rawConfig, BINS_PER_CLASSIC_POSITION);
  // Built once and reused. Its internal mint-facts cache is what keeps an
  // always-on screen from meaning two RPC reads on every single command.
  const tokenPairScreen = createRpcTokenPairScreen(env.RPC_URL);
  const executionConfig = toExecutionConfig(rawConfig);
  const prisma = getPrisma(env.DATABASE_URL);

  // Same seed the loop performs on boot; a no-op when the version exists. The
  // bot may be the first process ever pointed at a fresh database.
  await publishStrategyVersion(prisma, configParams, 'seeded from config/default.toml');

  const goLiveCache: GoLiveCache = new Map();
  // Stage 0 is intentionally absent from the ordinary service. Only the bot
  // composition root asks for this private object-capability port; it has no
  // signer, sender, RPC client, candidate creator, or execution worker.
  const stage0 = includeBotStage0
    ? createDevnetStage0BotPort(createDevnetStage0ApprovalFacade(
      createPrismaCappedInitialLiquidityStage0ReviewedCandidateConfirmationService(prisma),
    ))
    : null;

  const latestStrategy = async (): Promise<{ id: string }> => {
    const latest = await prisma.strategyVersion.findFirst({
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    // Seeded three lines up; absence means the DB vanished mid-flight.
    if (!latest) throw new ServiceError('INVALID_INPUT', 'No strategy is published yet.');
    return latest;
  };

  const service: LpShadowService = {
    redeemHandoff: (token, telegramChatId) => redeemHandoff(prisma, token, telegramChatId),
    getTenantByChatId: (telegramChatId) => getTenantByChatId(prisma, telegramChatId),

    previewPool: (poolAddress) => previewPool(poolAddress),
    addPool: async (tenantId, input) => addPool(prisma, await latestStrategy(), tenantId, input),
    listPools: async (tenantId): Promise<PoolSummary[]> => {
      const rows = await listPoolRows(prisma, tenantId);
      return Promise.all(rows.map((row) => summarize(prisma, row)));
    },

    getStatus: async (tenantId, poolRef) =>
      getStatus(prisma, configParams, await resolvePoolRow(prisma, tenantId, poolRef), goLiveCache),
    getWhy: async (tenantId, poolRef) =>
      getWhy(prisma, await resolvePoolRow(prisma, tenantId, poolRef)),
    getVerdict: async (tenantId, poolRef) =>
      getVerdict(prisma, configParams, await resolvePoolRow(prisma, tenantId, poolRef), goLiveCache),
    runReplay: async (tenantId, poolRef, opts) =>
      runReplayForPool(
        prisma,
        await resolvePoolRow(prisma, tenantId, poolRef),
        configParams,
        opts,
      ),
    getStrategy: () => getStrategy(prisma),
    planInitialLiquidity: async (input) =>
      planInitialLiquidityForLaunch(input, executionConfig.caps),
    // The screen runs on every analysis. Break-even and safety are the product
    // for someone deciding whether to provide liquidity at all, so a fast path
    // that skipped them would be the uninformative one.
    analyzeAdditionalLiquidity: (input) =>
      analyzeAdditionalLiquidity(input, { screenPool: tokenPairScreen }),
    pausePool: async (tenantId, poolRef) =>
      transitionMode(prisma, await resolvePoolRow(prisma, tenantId, poolRef), 'pause'),
    resumePool: async (tenantId, poolRef) =>
      transitionMode(prisma, await resolvePoolRow(prisma, tenantId, poolRef), 'resume'),
    removePool: async (tenantId, poolRef) =>
      transitionMode(prisma, await resolvePoolRow(prisma, tenantId, poolRef), 'remove'),
    requestWithdrawal: (tenantId) => requestFullWithdrawal(prisma, tenantId),

    getBotToken: () => env.TELEGRAM_BOT_TOKEN,
    close: () => disconnectPrisma(),
  };
  return Object.freeze({ service: Object.freeze(service), stage0 });
}

/**
 * Create the ordinary back-end service surface. Stage 0 is deliberately not
 * present here, so generic callers and any future HTTP service cannot invoke
 * review or approval by submitting a Telegram/user identifier.
 */
export async function createService(): Promise<LpShadowService> {
  return (await createRuntime(false)).service;
}

/**
 * Bot-process composition root. The Stage 0 port is an in-process capability
 * passed directly to `createLpBot`; it is not an authentication token and must
 * not be exposed over HTTP, IPC, plugins, or another process.
 */
export async function createBotRuntime(): Promise<LpShadowBotRuntime> {
  const runtime = await createRuntime(true);
  if (runtime.stage0 === null) {
    throw new Error('Stage 0 bot capability was not constructed.');
  }
  return Object.freeze({ service: runtime.service, stage0: runtime.stage0 });
}
