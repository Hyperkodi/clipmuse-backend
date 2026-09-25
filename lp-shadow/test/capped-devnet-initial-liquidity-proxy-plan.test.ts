import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS,
  buildCappedInitialLiquidityProxyPlan,
  type CappedInitialLiquidityProxyPlanInput,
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
    runId: 'devnet-proxy-run-20260814-a',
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

function input(
  overrides: Partial<CappedInitialLiquidityProxyPlanInput> = {},
): CappedInitialLiquidityProxyPlanInput {
  return {
    safetyReport: assessCappedDevnetInitialLiquiditySafety(safetyInput()),
    launch: {
      // 132 SOL / 10,000,000 tokens reviewed price, scaled down to 2 SOL.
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
    ...overrides,
  };
}

function blockerCodes(report: ReturnType<typeof buildCappedInitialLiquidityProxyPlan>) {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet initial-liquidity customizable-proxy blueprint', () => {
  it('builds a deterministic unsigned 70-account / 69-funded Spot proxy blueprint', () => {
    const first = buildCappedInitialLiquidityProxyPlan(input());
    const second = buildCappedInitialLiquidityProxyPlan(input());

    expect(first).toEqual(second);
    expect(first.status).toBe('READY');
    expect(first.blockers).toEqual([]);
    expect(first.blueprint).toMatchObject({
      schemaVersion: 1,
      status: 'UNSIGNED_PROXY_BLUEPRINT',
      executionAuthorization: 'NOT_GRANTED',
      runId: 'devnet-proxy-run-20260814-a',
      cluster: 'devnet',
      pool: {
        type: 'DEVNET_CUSTOMIZABLE_PROXY',
        targetPoolType: 'CUSTOMIZABLE_PROXY',
        productionStandardClaim: false,
        orientation: {
          tokenX: 'DISPOSABLE_TEST_TOKEN',
          tokenY: 'WRAPPED_SOL',
          priceUnit: 'SOL_PER_DISPOSABLE_TEST_TOKEN',
        },
      },
      allowlistedAddresses: {
        projectWalletAddress: projectWallet,
        disposableTokenMint,
        wrappedSolMint: NATIVE_MINT.toBase58(),
      },
      budget: {
        liquidityLamports: CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS,
        maxSpendLamports: 2_400_000_000n,
        minimumReserveLamports: 2_500_000_000n,
        plannedDebitLamports: 2_400_000_000n,
        projectedRemainingLamports: 2_600_000_000n,
      },
      position: {
        accountWidth: 70,
        fundedBinCount: 69,
        distributionShape: 'SPOT',
      },
      liquidity: {
        disposableTokenAtomicAmount: 151_515_151_515n,
        wrappedSolLamports: 2_000_000_000n,
      },
      reviewedOpening: {
        intendedPriceSolPerToken: 0.0000132,
        expectedActiveBinId: -868,
        plannedActiveBinId: -868,
      },
    });
    const blueprint = first.blueprint;
    if (!blueprint) throw new Error('expected a proxy blueprint');
    expect(blueprint.position.upperBinId - blueprint.position.lowerBinId + 1).toBe(70);
    expect(blueprint.position.fundedUpperBinId - blueprint.position.fundedLowerBinId + 1).toBe(69);
    expect(blueprint.reviewedOpening.intendedPriceDeviationBps).toBeLessThan(0.001);
    expect(blueprint.actionSequence).toEqual([
      {
        sequence: 1,
        action: 'CREATE_POOL',
        idempotencyKey: 'devnet-proxy-run-20260814-a:create-pool',
      },
      {
        sequence: 2,
        action: 'OPEN_POSITION',
        idempotencyKey: 'devnet-proxy-run-20260814-a:open-position',
      },
    ]);
    expect(blueprint.prohibitedActions).toEqual(expect.arrayContaining([
      'REBALANCE',
      'WITHDRAW',
      'SWEEP',
    ]));
  });

  it('rejects a non-allowed or forged safety report before a blueprint can exist', () => {
    const blockedSafety = assessCappedDevnetInitialLiquiditySafety(safetyInput({
      actions: ['CREATE_POOL', 'OPEN_POSITION', 'REBALANCE'],
    }));

    const report = buildCappedInitialLiquidityProxyPlan(input({ safetyReport: blockedSafety }));

    expect(report.status).toBe('BLOCKED');
    expect(report.blueprint).toBeNull();
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'SAFETY_POLICY_NOT_ALLOWED',
      'SAFETY_POLICY_BLOCKERS_PRESENT',
      'SAFETY_POLICY_ACTIONS_INVALID',
    ]));
  });

  it('rejects Standard claims, cleanup, sweeps, and any action set outside pool-create then open', () => {
    const report = buildCappedInitialLiquidityProxyPlan(input({
      proxy: {
        ...input().proxy,
        targetPoolType: 'STANDARD',
        claimsProductionStandard: true,
      },
      requestedActions: ['CREATE_POOL', 'OPEN_POSITION', 'WITHDRAW'],
      cleanupRequested: true,
      sweepRequested: true,
    }));

    expect(report.status).toBe('BLOCKED');
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'TARGET_POOL_TYPE_NOT_CUSTOMIZABLE_PROXY',
      'TARGET_STANDARD_CLAIM_FORBIDDEN',
      'REQUESTED_ACTIONS_INVALID',
      'CLEANUP_REQUESTED',
      'SWEEP_REQUESTED',
    ]));
  });

  it('requires exactly two valid legs and pins wrapped SOL to the fixed 2.0-SOL cap', () => {
    const report = buildCappedInitialLiquidityProxyPlan(input({
      proxy: {
        ...input().proxy,
        legs: [
          {
            role: 'DISPOSABLE_TEST_TOKEN',
            mint: disposableTokenMint,
            amountAtomic: 151_515_151_515n,
          },
          {
            role: 'WRAPPED_SOL',
            mint: address(9),
            amountAtomic: 1_999_999_999n,
          },
          {
            role: 'WRAPPED_SOL',
            mint: NATIVE_MINT.toBase58(),
            amountAtomic: 2_000_000_000n,
          },
        ],
      },
    }));

    expect(report.status).toBe('BLOCKED');
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'LIQUIDITY_LEG_COUNT_INVALID',
      'DUPLICATE_LIQUIDITY_LEG_ROLE',
      'WRAPPED_SOL_MINT_REQUIRED',
      'SOL_LIQUIDITY_CAP_MISMATCH',
    ]));
  });

  it('rejects any non-Spot or non-69-bin launch shape before constructing the plan', () => {
    const report = buildCappedInitialLiquidityProxyPlan(input({
      launch: {
        ...input().launch,
        distributionShape: 'CURVE',
        totalBins: 68,
      },
    }));

    expect(report.status).toBe('BLOCKED');
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'LAUNCH_SHAPE_MUST_BE_SPOT',
      'LAUNCH_FUNDED_BIN_COUNT_MUST_BE_69',
      'FUNDED_RANGE_MISMATCH',
    ]));
  });

  it('rejects the old 10,000,000-token / 2-SOL ratio because it changes reviewed price and active bin', () => {
    const report = buildCappedInitialLiquidityProxyPlan(input({
      launch: {
        ...input().launch,
        tokenAmount: 10_000_000,
      },
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.blueprint).toBeNull();
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'LAUNCH_TOKEN_AMOUNT_TARGET_MISMATCH',
      'LAUNCH_REVIEWED_PRICE_MISMATCH',
      'LAUNCH_REVIEWED_ACTIVE_BIN_MISMATCH',
    ]));
  });

  it('rejects a paired token-leg and launch tamper instead of trusting self-consistent mutable inputs', () => {
    const source = input();
    const report = buildCappedInitialLiquidityProxyPlan({
      ...source,
      launch: {
        ...source.launch,
        tokenAmount: 10_000_000,
      },
      proxy: {
        ...source.proxy,
        legs: [
          {
            role: 'DISPOSABLE_TEST_TOKEN',
            mint: disposableTokenMint,
            amountAtomic: 10_000_000_000_000n,
          },
          {
            role: 'WRAPPED_SOL',
            mint: NATIVE_MINT.toBase58(),
            amountAtomic: 2_000_000_000n,
          },
        ],
      },
    });

    expect(report.status).toBe('BLOCKED');
    expect(blockerCodes(report)).toContain('LAUNCH_TOKEN_AMOUNT_TARGET_MISMATCH');
  });

  it('rejects a policy whose liquidity leg, total ceiling, or reserve changes from the reviewed cap', () => {
    const changedSafety = assessCappedDevnetInitialLiquiditySafety(safetyInput({
      budget: {
        walletBalanceLamports: 5_000_000_000n,
        maxSpendLamports: 2_500_000_000n,
        liquidityLamports: 1_999_999_999n,
        overheadLamports: 400_000_000n,
        minimumReserveLamports: 2_400_000_000n,
      },
    }));
    const report = buildCappedInitialLiquidityProxyPlan(input({ safetyReport: changedSafety }));

    expect(report.status).toBe('BLOCKED');
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'SAFETY_POLICY_LIQUIDITY_CAP_MISMATCH',
      'SAFETY_POLICY_MAX_SPEND_CAP_EXCEEDED',
      'SAFETY_POLICY_RESERVE_TOO_LOW',
    ]));
  });

  it('fails closed if an untyped caller forges an allowed report with zero or negative budget values', () => {
    const allowedSafety = assessCappedDevnetInitialLiquiditySafety(safetyInput());
    const malformedSafety = {
      ...allowedSafety,
      status: 'ALLOWED' as const,
      blockers: [],
      budget: {
        ...allowedSafety.budget,
        maxSpendLamports: 0n,
        overheadLamports: -1n,
      },
    };

    const report = buildCappedInitialLiquidityProxyPlan(input({ safetyReport: malformedSafety }));

    expect(report.status).toBe('BLOCKED');
    expect(report.blueprint).toBeNull();
    expect(blockerCodes(report)).toContain('SAFETY_POLICY_BUDGET_INVALID');
  });

  it('keeps the precise create-pool/open-position action contract visible to callers', () => {
    expect(CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS).toEqual(['CREATE_POOL', 'OPEN_POSITION']);
  });
});
