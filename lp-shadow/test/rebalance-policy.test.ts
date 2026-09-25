import { describe, expect, it } from 'vitest';
import { BIN_ARRAY_RENT_LAMPORTS } from '../src/binArrayRent.js';
import {
  type RebalancePolicyInput,
  decideRebalance,
} from '../src/strategy/rebalancePolicy.js';

const LAMPORTS_PER_SOL = 1_000_000_000;

/**
 * Active bin sits far below the position, well past hysteresis, with the
 * whole range inside an already-initialised array so rent is free by default.
 * Individual tests override only the field under test.
 */
function input(overrides: Partial<RebalancePolicyInput> = {}): RebalancePolicyInput {
  return {
    nowUnixMs: 1_000_000_000,
    activeBinId: 100,
    position: { lowerBinId: 140, upperBinId: 209 },
    targetWidthBins: 70,
    maxDriftBins: 5,
    existingBinArrayIndices: [0, 1, 2, 3],
    entryValueQuoteLamports: 100 * LAMPORTS_PER_SOL,
    currentValueQuoteLamports: 100 * LAMPORTS_PER_SOL,
    projectedIncrementalFeeLamports: 10 * LAMPORTS_PER_SOL,
    executionCostLamports: 1 * LAMPORTS_PER_SOL,
    recentExitDirections: [],
    rentSpendHistory: [],
    policy: {
      hysteresisBins: 3,
      hurdleMultiple: 3,
      rentBudgetLamports: 5 * LAMPORTS_PER_SOL,
      rentBudgetWindowMs: 7 * 24 * 60 * 60 * 1000,
    },
    ...overrides,
  };
}

describe('rebalance policy', () => {
  it('holds while the active bin is inside the position', () => {
    const decision = decideRebalance(input({ activeBinId: 170 }));

    expect(decision.action).toBe('HOLD');
    expect(decision.reason).toBe('IN_RANGE');
    expect(decision.proposedRange).toBeNull();
  });

  it('holds at the boundary bins, which still earn fees', () => {
    expect(decideRebalance(input({ activeBinId: 140 })).reason).toBe('IN_RANGE');
    expect(decideRebalance(input({ activeBinId: 209 })).reason).toBe('IN_RANGE');
  });

  it('holds when price has only just left the range', () => {
    // Three bins below the lower bound, equal to the hysteresis buffer.
    const decision = decideRebalance(input({ activeBinId: 137 }));

    expect(decision.action).toBe('HOLD');
    expect(decision.reason).toBe('WITHIN_HYSTERESIS');
  });

  it('rebalances once price clears the hysteresis buffer', () => {
    const decision = decideRebalance(input({ activeBinId: 136 }));

    expect(decision.action).toBe('REBALANCE');
    expect(decision.reason).toBe('RANGE_EXITED');
    expect(decision.proposedRange).not.toBeNull();
  });

  it('centres the proposed range on the active bin', () => {
    const decision = decideRebalance(input({ activeBinId: 105, maxDriftBins: 0 }));

    // 105 - floor(70/2) = 70
    expect(decision.proposedRange?.lowerBinId).toBe(70);
    expect(decision.proposedRange?.upperBinId).toBe(139);
  });

  it('lets the rent-aware selector move the range within the drift budget', () => {
    // Ideal lower 69 straddles two arrays; only array 1 exists, so it shifts up.
    const decision = decideRebalance(input({
      activeBinId: 104,
      maxDriftBins: 5,
      existingBinArrayIndices: [1],
    }));

    expect(decision.proposedRange?.lowerBinId).toBe(70);
    expect(decision.proposedRange?.sunkRentLamports).toBe(0);
    expect(decision.proposedRange?.sunkRentSavedLamports).toBe(BIN_ARRAY_RENT_LAMPORTS);
  });

  it('holds when projected fees do not clear the hurdle', () => {
    const decision = decideRebalance(input({
      projectedIncrementalFeeLamports: 2 * LAMPORTS_PER_SOL,
      executionCostLamports: 1 * LAMPORTS_PER_SOL,
    }));

    expect(decision.action).toBe('HOLD');
    expect(decision.reason).toBe('BELOW_HURDLE');
    expect(decision.economics?.meetsHurdle).toBe(false);
  });

  it('counts unrecoverable rent as part of the cost the hurdle must clear', () => {
    // Fees are 3.0x the execution cost alone, but rent pushes the bar higher.
    const decision = decideRebalance(input({
      activeBinId: 104,
      existingBinArrayIndices: [],
      projectedIncrementalFeeLamports: 3 * LAMPORTS_PER_SOL,
      executionCostLamports: 1 * LAMPORTS_PER_SOL,
    }));

    expect(decision.economics?.totalCostLamports).toBeGreaterThan(1 * LAMPORTS_PER_SOL);
    expect(decision.action).toBe('HOLD');
    expect(decision.reason).toBe('BELOW_HURDLE');
  });

  it('holds when this rebalance would exceed the rent budget for the window', () => {
    const decision = decideRebalance(input({
      activeBinId: 104,
      existingBinArrayIndices: [],
      policy: {
        hysteresisBins: 3,
        hurdleMultiple: 3,
        rentBudgetLamports: BIN_ARRAY_RENT_LAMPORTS,
        rentBudgetWindowMs: 7 * 24 * 60 * 60 * 1000,
      },
      rentSpendHistory: [
        { atUnixMs: 1_000_000_000 - 1000, sunkRentLamports: BIN_ARRAY_RENT_LAMPORTS },
      ],
    }));

    expect(decision.action).toBe('HOLD');
    expect(decision.reason).toBe('RENT_BUDGET_EXHAUSTED');
    expect(decision.rentBudget.remainingLamports).toBe(0);
  });

  it('ignores rent spent before the budget window opened', () => {
    const windowMs = 7 * 24 * 60 * 60 * 1000;
    const decision = decideRebalance(input({
      activeBinId: 104,
      existingBinArrayIndices: [],
      policy: {
        hysteresisBins: 3,
        hurdleMultiple: 3,
        rentBudgetLamports: BIN_ARRAY_RENT_LAMPORTS,
        rentBudgetWindowMs: windowMs,
      },
      rentSpendHistory: [
        { atUnixMs: 1_000_000_000 - windowMs - 1, sunkRentLamports: BIN_ARRAY_RENT_LAMPORTS },
      ],
    }));

    expect(decision.rentBudget.spentInWindowLamports).toBe(0);
    expect(decision.action).toBe('REBALANCE');
  });

  it('never stops out when no stop loss is configured', () => {
    const decision = decideRebalance(input({
      currentValueQuoteLamports: 10 * LAMPORTS_PER_SOL,
      recentExitDirections: ['BELOW', 'BELOW', 'BELOW', 'BELOW'],
    }));

    expect(decision.action).toBe('REBALANCE');
  });

  it('suggests stopping out on drawdown, without executing it by default', () => {
    const decision = decideRebalance(input({
      currentValueQuoteLamports: 60 * LAMPORTS_PER_SOL,
      policy: {
        hysteresisBins: 3,
        hurdleMultiple: 3,
        rentBudgetLamports: 5 * LAMPORTS_PER_SOL,
        rentBudgetWindowMs: 7 * 24 * 60 * 60 * 1000,
        stopLoss: { maxDrawdownBps: 3000 },
      },
    }));

    expect(decision.action).toBe('STOP_OUT_SUGGESTED');
    expect(decision.reason).toBe('DRAWDOWN_LIMIT');
  });

  it('executes the stop only under an explicit standing mandate', () => {
    const decision = decideRebalance(input({
      currentValueQuoteLamports: 60 * LAMPORTS_PER_SOL,
      policy: {
        hysteresisBins: 3,
        hurdleMultiple: 3,
        rentBudgetLamports: 5 * LAMPORTS_PER_SOL,
        rentBudgetWindowMs: 7 * 24 * 60 * 60 * 1000,
        stopLoss: { maxDrawdownBps: 3000, autoExecute: true },
      },
    }));

    expect(decision.action).toBe('STOP_OUT');
  });

  it('stops on a run of adverse exits even when drawdown is inside the limit', () => {
    const decision = decideRebalance(input({
      recentExitDirections: ['ABOVE', 'BELOW', 'BELOW', 'BELOW'],
      policy: {
        hysteresisBins: 3,
        hurdleMultiple: 3,
        rentBudgetLamports: 5 * LAMPORTS_PER_SOL,
        rentBudgetWindowMs: 7 * 24 * 60 * 60 * 1000,
        stopLoss: { maxConsecutiveAdverseExits: 3 },
      },
    }));

    expect(decision.action).toBe('STOP_OUT_SUGGESTED');
    expect(decision.reason).toBe('CONSECUTIVE_ADVERSE_EXITS');
  });

  it('counts only the trailing run of adverse exits', () => {
    const decision = decideRebalance(input({
      recentExitDirections: ['BELOW', 'BELOW', 'BELOW', 'ABOVE'],
      policy: {
        hysteresisBins: 3,
        hurdleMultiple: 3,
        rentBudgetLamports: 5 * LAMPORTS_PER_SOL,
        rentBudgetWindowMs: 7 * 24 * 60 * 60 * 1000,
        stopLoss: { maxConsecutiveAdverseExits: 3 },
      },
    }));

    expect(decision.action).toBe('REBALANCE');
  });

  it('checks the stop before spending anything on a rebalance', () => {
    const decision = decideRebalance(input({
      activeBinId: 104,
      existingBinArrayIndices: [],
      currentValueQuoteLamports: 50 * LAMPORTS_PER_SOL,
      policy: {
        hysteresisBins: 3,
        hurdleMultiple: 3,
        rentBudgetLamports: 5 * LAMPORTS_PER_SOL,
        rentBudgetWindowMs: 7 * 24 * 60 * 60 * 1000,
        stopLoss: { maxDrawdownBps: 3000 },
      },
    }));

    expect(decision.action).toBe('STOP_OUT_SUGGESTED');
    expect(decision.proposedRange).toBeNull();
  });

  it('does not stop out while the position is still in range', () => {
    const decision = decideRebalance(input({
      activeBinId: 170,
      currentValueQuoteLamports: 10 * LAMPORTS_PER_SOL,
      policy: {
        hysteresisBins: 3,
        hurdleMultiple: 3,
        rentBudgetLamports: 5 * LAMPORTS_PER_SOL,
        rentBudgetWindowMs: 7 * 24 * 60 * 60 * 1000,
        stopLoss: { maxDrawdownBps: 3000 },
      },
    }));

    expect(decision.action).toBe('HOLD');
    expect(decision.reason).toBe('IN_RANGE');
  });

  it('rejects malformed input rather than guessing', () => {
    expect(() => decideRebalance(input({ targetWidthBins: 0 }))).toThrow();
    expect(() => decideRebalance(input({ activeBinId: 1.5 }))).toThrow();
    expect(() => decideRebalance(input({ entryValueQuoteLamports: 0 }))).toThrow();
    expect(() => decideRebalance(input({
      position: { lowerBinId: 200, upperBinId: 100 },
    }))).toThrow();
    expect(() => decideRebalance(input({
      policy: {
        hysteresisBins: -1,
        hurdleMultiple: 3,
        rentBudgetLamports: 0,
        rentBudgetWindowMs: 1000,
      },
    }))).toThrow();
  });
});
