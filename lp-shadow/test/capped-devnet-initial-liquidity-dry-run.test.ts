import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_DEVNET_GENESIS_HASH,
  CAPPED_INITIAL_LIQUIDITY_PROXY_POOL_KIND,
  type CappedInitialLiquidityManifest,
} from '../src/devnet/cappedInitialLiquidityManifest.js';
import {
  runCappedInitialLiquidityDryRun,
  type CappedInitialLiquidityDryRunCreatePoolRequest,
  type CappedInitialLiquidityDryRunInput,
} from '../src/devnet/cappedInitialLiquidityDryRun.js';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
} from '../src/devnet/cappedInitialLiquidityProxyPlan.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../src/devnet/cappedInitialLiquidityPolicy.js';

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

const projectWallet = address(1);
const disposableTokenMint = address(2);

function safetyInput(
  overrides: Partial<CappedDevnetInitialLiquidityPolicyInput> = {},
): CappedDevnetInitialLiquidityPolicyInput {
  return {
    expectedWalletAddress: projectWallet,
    actualWalletAddress: projectWallet,
    runId: 'devnet-proxy-dry-run-20260814-a',
    isDevnet: true,
    actions: ['CREATE_POOL', 'OPEN_POSITION'],
    sweepRequested: false,
    state: {
      runIdIsFresh: true,
      hasExistingPoolForRun: false,
      hasExistingPositionForRun: false,
      hasPendingIntentForRun: false,
      hasUnexpectedWalletAssets: false,
    },
    budget: {
      walletBalanceLamports: 5_000_000_000n,
      maxSpendLamports: 2_400_000_000n,
      liquidityLamports: 2_000_000_000n,
      overheadLamports: 400_000_000n,
      minimumReserveLamports: 2_500_000_000n,
    },
    ...overrides,
  };
}

function dryRunInput(): CappedInitialLiquidityDryRunInput {
  const safetyReport = assessCappedDevnetInitialLiquiditySafety(safetyInput());
  const plan = buildCappedInitialLiquidityProxyPlan({
    safetyReport,
    launch: {
      tokenAmount: 151_515.151515,
      solAmount: 2,
      tokenSupply: 1_000_000_000,
      tokenDecimals: 6,
      solPriceUsd: null,
      binStepBps: 50,
      baseFeeBps: 30,
      distributionShape: 'SPOT',
      totalBins: 69,
      buyerOrderSol: 0.1,
      maxBuyerImpactBps: 100,
      gasReserveSol: 0.05,
    },
    reviewedOpening: {
      intendedPriceSolPerToken: CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
      expectedActiveBinId: CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
    },
    proxy: {
      cluster: 'devnet',
      targetPoolType: 'CUSTOMIZABLE_PROXY',
      claimsProductionStandard: false,
      projectWalletAddress: projectWallet,
      disposableTokenLifecycle: 'CREATE_FRESH_IN_RUN',
      legs: [
        {
          role: 'DISPOSABLE_TEST_TOKEN',
          mint: disposableTokenMint,
          amountAtomic: 151_515_151_515n,
        },
        {
          role: 'WRAPPED_SOL',
          mint: NATIVE_MINT.toBase58(),
          amountAtomic: 2_000_000_000n,
        },
      ],
    },
    requestedActions: ['CREATE_POOL', 'OPEN_POSITION'],
    cleanupRequested: false,
    sweepRequested: false,
  });
  if (plan.status !== 'READY' || plan.blueprint === null) {
    throw new Error(`test blueprint unexpectedly blocked: ${JSON.stringify(plan.blockers)}`);
  }
  const manifest: CappedInitialLiquidityManifest = {
    version: 1,
    runId: safetyReport.runId,
    expectedWalletAddress: projectWallet,
    devnetGenesisHash: CAPPED_INITIAL_LIQUIDITY_DEVNET_GENESIS_HASH,
    poolKind: CAPPED_INITIAL_LIQUIDITY_PROXY_POOL_KIND,
    budget: {
      walletBalanceLamports: 5_000_000_000n,
      maxSpendLamports: 2_400_000_000n,
      liquidityLamports: 2_000_000_000n,
      overheadLamports: 400_000_000n,
      minimumReserveLamports: 2_500_000_000n,
    },
    initialPositionPlan: {
      strategy: 'SPOT',
      totalBinCount: 70,
      fundedBinCount: 69,
    },
    allowedActions: ['CREATE_POOL', 'OPEN_POSITION'],
    expectedAddresses: {
      mintAddresses: [disposableTokenMint, NATIVE_MINT.toBase58()],
      poolAddresses: [],
      positionAddresses: [],
    },
    progress: {
      stage: 'PRE_TRANSACTION',
      completedActions: [],
    },
  };
  return { safetyReport, blueprint: plan.blueprint, manifest };
}

describe('capped Devnet initial-liquidity no-send dry run', () => {
  it('records, builds, inspects, and simulates only CREATE_POOL then defers OPEN_POSITION', async () => {
    const input = dryRunInput();
    const events: string[] = [];
    const createRequests: CappedInitialLiquidityDryRunCreatePoolRequest[] = [];
    let unexpectedOpenBuilds = 0;
    const dependencies = {
      async recordManifest(manifest: Readonly<CappedInitialLiquidityManifest>) {
        events.push(`manifest:${manifest.progress.stage}`);
      },
      async buildCreatePool(request: CappedInitialLiquidityDryRunCreatePoolRequest) {
        events.push(`build:${request.action}`);
        createRequests.push(request);
        return { request };
      },
      async inspect() {
        events.push('inspect');
      },
      async simulate() {
        events.push('simulate');
        return { err: null };
      },
      async buildOpenPosition() {
        unexpectedOpenBuilds += 1;
        throw new Error('OPEN_POSITION must never be built during a no-send dry run');
      },
    };

    const report = await runCappedInitialLiquidityDryRun(input, dependencies);

    expect(report).toMatchObject({
      mode: 'NO_SEND_DRY_RUN',
      executionAuthorization: 'NOT_GRANTED',
      status: 'COMPLETE',
      manifestRecorded: true,
      blockers: [],
      stages: [
        { action: 'CREATE_POOL', status: 'SIMULATED_NO_SEND' },
        { action: 'OPEN_POSITION', status: 'DEFERRED_POOL_NOT_ON_CHAIN' },
      ],
    });
    expect(events).toEqual(['manifest:PRE_TRANSACTION', 'build:CREATE_POOL', 'inspect', 'simulate']);
    expect(unexpectedOpenBuilds).toBe(0);
    expect(createRequests).toEqual([expect.objectContaining({
      mode: 'NO_SEND_DRY_RUN',
      action: 'CREATE_POOL',
      idempotencyKey: 'devnet-proxy-dry-run-20260814-a:create-pool',
      projectWalletAddress: projectWallet,
      tokenXMint: disposableTokenMint,
      tokenYMint: NATIVE_MINT.toBase58(),
      poolKind: 'DEVNET_CUSTOMIZABLE_PROXY',
      binStepBps: 50,
      baseFeeBps: 30,
    })]);
    expect(report.createPoolRequest?.activeBinId).toBe(input.blueprint.launchPlan.price.activeBinId);
  });

  it('fails every callback closed when a required action is missing from the safety gate', async () => {
    const input = dryRunInput();
    const blockedInput: CappedInitialLiquidityDryRunInput = {
      ...input,
      safetyReport: {
        ...input.safetyReport,
        actions: ['CREATE_POOL'],
      },
    };
    const events: string[] = [];

    const report = await runCappedInitialLiquidityDryRun(blockedInput, {
      async recordManifest() {
        events.push('manifest');
      },
      async buildCreatePool() {
        events.push('build');
        return {};
      },
      async inspect() {
        events.push('inspect');
      },
      async simulate() {
        events.push('simulate');
        return { err: null };
      },
    });

    expect(report.status).toBe('BLOCKED');
    expect(report.createPoolRequest).toBeNull();
    expect(report.manifestRecorded).toBe(false);
    expect(report.stages[0].status).toBe('BLOCKED_BY_GATE');
    expect(report.stages[1].status).toBe('DEFERRED_POOL_NOT_ON_CHAIN');
    expect(report.blockers.map((blocker) => blocker.code)).toContain('SAFETY_REPORT_ACTIONS_INVALID');
    expect(events).toEqual([]);
  });

  it('fails every callback closed when the manifest is not a pre-transaction exact-action record', async () => {
    const input = dryRunInput();
    const blockedInput: CappedInitialLiquidityDryRunInput = {
      ...input,
      manifest: {
        ...input.manifest,
        allowedActions: ['CREATE_POOL'] as never,
      },
    };
    const events: string[] = [];

    const report = await runCappedInitialLiquidityDryRun(blockedInput, {
      async recordManifest() {
        events.push('manifest');
      },
      async buildCreatePool() {
        events.push('build');
        return {};
      },
      async inspect() {
        events.push('inspect');
      },
      async simulate() {
        events.push('simulate');
        return { err: null };
      },
    });

    expect(report.status).toBe('BLOCKED');
    expect(report.stages[0].status).toBe('BLOCKED_BY_GATE');
    expect(report.blockers.map((blocker) => blocker.code)).toContain('MANIFEST_INVALID');
    expect(events).toEqual([]);
  });

  it('stops after a failed manifest record before any construction callback', async () => {
    const input = dryRunInput();
    const events: string[] = [];

    const report = await runCappedInitialLiquidityDryRun(input, {
      async recordManifest() {
        events.push('manifest');
        throw new Error('recording unavailable');
      },
      async buildCreatePool() {
        events.push('build');
        return {};
      },
      async inspect() {
        events.push('inspect');
      },
      async simulate() {
        events.push('simulate');
        return { err: null };
      },
    });

    expect(report.status).toBe('BLOCKED');
    expect(report.manifestRecorded).toBe(false);
    expect(report.stages[0].status).toBe('MANIFEST_RECORD_FAILED');
    expect(report.stages[1].status).toBe('DEFERRED_POOL_NOT_ON_CHAIN');
    expect(report.blockers.map((blocker) => blocker.code)).toContain('MANIFEST_RECORD_FAILED');
    expect(events).toEqual(['manifest']);
  });

  it('never advances to the position stage when the pool-creation simulation reports an error', async () => {
    const input = dryRunInput();
    const events: string[] = [];

    const report = await runCappedInitialLiquidityDryRun(input, {
      async buildCreatePool() {
        events.push('build');
        return {};
      },
      async inspect() {
        events.push('inspect');
      },
      async simulate() {
        events.push('simulate');
        return { err: 'simulated program failure' };
      },
    });

    expect(report.status).toBe('BLOCKED');
    expect(report.stages[0].status).toBe('SIMULATION_FAILED');
    expect(report.stages[1]).toMatchObject({
      action: 'OPEN_POSITION',
      status: 'DEFERRED_POOL_NOT_ON_CHAIN',
    });
    expect(report.blockers.map((blocker) => blocker.code)).toContain('CREATE_POOL_SIMULATION_FAILED');
    expect(events).toEqual(['build', 'inspect', 'simulate']);
  });
});
