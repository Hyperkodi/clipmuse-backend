import { describe, expect, it } from 'vitest';
import {
  CAPPED_DEVNET_INITIAL_LIQUIDITY_ALLOWED_ACTIONS,
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../src/devnet/cappedInitialLiquidityPolicy.js';

const wallet = 'DqjRQTAqUWzAYNFvcRJUGH9A3tzRhzcNEwjCA13g4jXV';

function input(
  overrides: Partial<CappedDevnetInitialLiquidityPolicyInput> = {},
): CappedDevnetInitialLiquidityPolicyInput {
  return {
    expectedWalletAddress: wallet,
    actualWalletAddress: wallet,
    runId: 'devnet-proxy-20260814-a',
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
      overheadLamports: 261_542_240n,
      minimumReserveLamports: 2_500_000_000n,
    },
    ...overrides,
  };
}

function blockerCodes(report: ReturnType<typeof assessCappedDevnetInitialLiquiditySafety>) {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet initial-liquidity safety policy', () => {
  it('allows a clean, fresh Devnet pool-create/open-only test while retaining reserve', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input());

    expect(report.status).toBe('ALLOWED');
    expect(report.walletBindingMatches).toBe(true);
    expect(report.state).toEqual({ runIdIsFresh: true, isClean: true });
    expect(report.allowedActions).toEqual(CAPPED_DEVNET_INITIAL_LIQUIDITY_ALLOWED_ACTIONS);
    expect(report.budget).toMatchObject({
      totalPlannedDebitLamports: 2_261_542_240n,
      availableAfterReserveLamports: 2_500_000_000n,
      projectedRemainingLamports: 2_738_457_760n,
      retainsMinimumReserve: true,
    });
    expect(report.blockers).toEqual([]);
  });

  it('fails closed if the selected wallet is not the expected project wallet', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input({
      actualWalletAddress: '11111111111111111111111111111111',
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.walletBindingMatches).toBe(false);
    expect(blockerCodes(report)).toContain('WALLET_BINDING_MISMATCH');
  });

  it('rejects invalid wallet strings even if both values happen to match', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input({
      expectedWalletAddress: 'not-a-public-key',
      actualWalletAddress: 'not-a-public-key',
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.walletBindingMatches).toBe(false);
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'EXPECTED_WALLET_INVALID',
      'ACTUAL_WALLET_INVALID',
    ]));
  });

  it('requires a fresh non-current run ID and an explicit Devnet identity', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input({
      runId: 'current',
      isDevnet: false,
      state: {
        runIdIsFresh: false,
        hasExistingPoolForRun: false,
        hasExistingPositionForRun: false,
        hasPendingIntentForRun: false,
        hasUnexpectedWalletAssets: false,
      },
    }));

    expect(report.status).toBe('BLOCKED');
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'RUN_ID_CURRENT_FORBIDDEN',
      'RUN_ID_NOT_FRESH',
      'NOT_DEVNET',
    ]));
  });

  it('rejects dirty state before any action can be allowed', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input({
      state: {
        runIdIsFresh: true,
        hasExistingPoolForRun: true,
        hasExistingPositionForRun: true,
        hasPendingIntentForRun: true,
        hasUnexpectedWalletAssets: true,
        additionalDirtyReasons: ['a prior test token account remains'],
      },
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.state.isClean).toBe(false);
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'EXISTING_POOL_FOR_RUN',
      'EXISTING_POSITION_FOR_RUN',
      'PENDING_INTENT_FOR_RUN',
      'UNEXPECTED_WALLET_ASSETS',
      'ADDITIONAL_DIRTY_STATE',
    ]));
  });

  it('permits only pool creation and initial opening, never principal-moving cleanup actions', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input({
      actions: ['CREATE_POOL', 'OPEN_POSITION', 'WITHDRAW', 'REBALANCE', 'EXIT', 'SWEEP'],
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.blockers.filter((blocker) => blocker.code === 'ACTION_NOT_ALLOWED')).toHaveLength(4);
    expect(report.blockers.map((blocker) => blocker.message)).toEqual(expect.arrayContaining([
      expect.stringContaining('WITHDRAW'),
      expect.stringContaining('REBALANCE'),
      expect.stringContaining('EXIT'),
      expect.stringContaining('SWEEP'),
    ]));
  });

  it('requires the exact initial pool-create/open action set', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input({
      actions: ['CREATE_POOL'],
    }));

    expect(report.status).toBe('BLOCKED');
    expect(blockerCodes(report)).toContain('INITIAL_ACTION_SET_REQUIRED');
  });

  it('blocks a requested sweep even when the action labels are otherwise approved', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input({
      sweepRequested: true,
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.sweepRequested).toBe(true);
    expect(blockerCodes(report)).toContain('SWEEP_REQUESTED');
  });

  it('uses bigint arithmetic to reject a one-lamport reserve breach and a spending-cap breach', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input({
      budget: {
        walletBalanceLamports: 5_000_000_000n,
        maxSpendLamports: 2_500_000_000n,
        liquidityLamports: 2_200_000_000n,
        overheadLamports: 300_000_001n,
        minimumReserveLamports: 2_500_000_000n,
      },
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.budget.totalPlannedDebitLamports).toBe(2_500_000_001n);
    expect(report.budget.projectedRemainingLamports).toBe(2_499_999_999n);
    expect(report.budget.retainsMinimumReserve).toBe(false);
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'SPEND_CAP_EXCEEDED',
      'RESERVE_WOULD_BE_BREACHED',
    ]));
  });

  it('requires a positive rent-and-fee overhead allowance', () => {
    const report = assessCappedDevnetInitialLiquiditySafety(input({
      budget: {
        walletBalanceLamports: 5_000_000_000n,
        maxSpendLamports: 2_000_000_000n,
        liquidityLamports: 2_000_000_000n,
        overheadLamports: 0n,
        minimumReserveLamports: 2_500_000_000n,
      },
    }));

    expect(report.status).toBe('BLOCKED');
    expect(blockerCodes(report)).toContain('OVERHEAD_REQUIRED');
  });

  it('fails closed if an untyped caller supplies a JavaScript number instead of bigint lamports', () => {
    const malformedInput = {
      ...input(),
      budget: {
        ...input().budget,
        walletBalanceLamports: 5_000_000_000,
      },
    } as unknown as CappedDevnetInitialLiquidityPolicyInput;

    const report = assessCappedDevnetInitialLiquiditySafety(malformedInput);

    expect(report.status).toBe('BLOCKED');
    expect(report.budget.walletBalanceLamports).toBe(0n);
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'LAMPORT_VALUE_NOT_BIGINT',
      'WALLET_BELOW_RESERVE',
    ]));
  });
});
