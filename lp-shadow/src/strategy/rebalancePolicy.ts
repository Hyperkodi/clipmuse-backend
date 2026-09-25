/**
 * Decide whether a managed DLMM position should be left alone, re-ranged, or
 * exited. Pure: every fact, cost estimate and timestamp is injected.
 *
 * The policy exists because the naive version of "price left the range, so
 * re-centre" loses money on purpose. When price falls out of the bottom, the
 * position has already converted entirely into the base token: it bought the
 * whole way down. Re-centring lower and redeploying does it again on the next
 * leg. Each cycle turns a paper loss into a realised one and burns bin-array
 * rent that never comes back. The behaviour is profitable when price chops and
 * corrosive when it trends, so every guard here exists to tell those apart.
 *
 * Four gates, in this order:
 *
 *   1. In range. Still earning, so never touch it.
 *   2. Hysteresis. A brief excursion is noise, not a signal.
 *   3. Stop loss. Checked before spending, so a position that should be
 *      exiting never pays rent to chase price first.
 *   4. Rent budget, then the fee hurdle. A re-range must pay for itself,
 *      including the unrecoverable rent.
 *
 * The hurdle alone is not enough, which is why the budget sits beside it. The
 * hurdle compares projected fees against cost, and projected fees are derived
 * from recent volume: so during a volatility spike it passes most easily
 * exactly when re-ranging is most expensive, most likely to be stale on
 * arrival, and most likely to be reacting to manipulated volume on a thin
 * pool. The budget caps the damage a wrong forecast can do, and is the only
 * guard here a user can verify without reproducing our fee model.
 *
 * Stopping out is suggested, never executed, unless the caller has set an
 * explicit standing mandate. An unrequested exit at a bad price is itself a
 * harm: the position is at its most converted precisely when the stop fires.
 */

import {
  type RentAwareRange,
  selectRentAwareRange,
} from '../binArrayRent.js';

export type RebalanceAction = 'HOLD' | 'REBALANCE' | 'STOP_OUT_SUGGESTED' | 'STOP_OUT';

export type RebalanceReason =
  | 'IN_RANGE'
  | 'WITHIN_HYSTERESIS'
  | 'BELOW_HURDLE'
  | 'RENT_BUDGET_EXHAUSTED'
  | 'RANGE_EXITED'
  | 'DRAWDOWN_LIMIT'
  | 'CONSECUTIVE_ADVERSE_EXITS';

/** Which side of the range price left through. BELOW is the adverse side. */
export type RangeExitDirection = 'ABOVE' | 'BELOW';

export type RentSpend = {
  atUnixMs: number;
  sunkRentLamports: number;
};

export type StopLossPolicy = {
  /** Drawdown from entry, in basis points, measured in the quote asset. */
  maxDrawdownBps?: number;
  /** Length of the trailing run of BELOW exits that ends re-entry. */
  maxConsecutiveAdverseExits?: number;
  /**
   * Defaults to false. When false the policy only ever suggests the exit, and
   * a human confirms. Selling a user's position unprompted needs a mandate.
   */
  autoExecute?: boolean;
};

export type RebalancePolicySettings = {
  /** Bins beyond the boundary before an excursion counts as a real exit. */
  hysteresisBins: number;
  /** Projected fees must exceed total cost by this multiple. */
  hurdleMultiple: number;
  /** Unrecoverable rent allowed inside one rolling window. */
  rentBudgetLamports: number;
  rentBudgetWindowMs: number;
  stopLoss?: StopLossPolicy;
};

export type RebalancePolicyInput = {
  nowUnixMs: number;
  activeBinId: number;
  position: { lowerBinId: number; upperBinId: number };
  targetWidthBins: number;
  maxDriftBins: number;
  existingBinArrayIndices: readonly number[];
  entryValueQuoteLamports: number;
  currentValueQuoteLamports: number;
  /** Caller's forecast of extra fees a re-ranged position earns. */
  projectedIncrementalFeeLamports: number;
  /** Transaction, priority and swap costs, excluding rent. */
  executionCostLamports: number;
  /** Most recent last. Only the trailing run is considered. */
  recentExitDirections: readonly RangeExitDirection[];
  rentSpendHistory: readonly RentSpend[];
  policy: RebalancePolicySettings;
};

export type RebalanceEconomics = {
  projectedIncrementalFeeLamports: number;
  sunkRentLamports: number;
  executionCostLamports: number;
  totalCostLamports: number;
  requiredFeeLamports: number;
  meetsHurdle: boolean;
};

export type RebalanceBudgetState = {
  spentInWindowLamports: number;
  remainingLamports: number;
  wouldSpendLamports: number;
};

export type RebalanceDecision = {
  action: RebalanceAction;
  reason: RebalanceReason;
  proposedRange: RentAwareRange | null;
  economics: RebalanceEconomics | null;
  rentBudget: RebalanceBudgetState;
  drawdownBps: number;
  consecutiveAdverseExits: number;
};

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} must be a safe integer`);
}

function assertPositive(value: number, label: string): void {
  assertSafeInteger(value, label);
  if (value <= 0) throw new Error(`${label} must be positive`);
}

function assertNonNegative(value: number, label: string): void {
  assertSafeInteger(value, label);
  if (value < 0) throw new Error(`${label} must not be negative`);
}

function validate(input: RebalancePolicyInput): void {
  assertSafeInteger(input.nowUnixMs, 'now');
  assertSafeInteger(input.activeBinId, 'active bin id');
  assertSafeInteger(input.position.lowerBinId, 'position lower bin id');
  assertSafeInteger(input.position.upperBinId, 'position upper bin id');
  if (input.position.upperBinId < input.position.lowerBinId) {
    throw new Error('position upper bin id must not be below its lower bin id');
  }
  assertPositive(input.targetWidthBins, 'target width in bins');
  assertNonNegative(input.maxDriftBins, 'max drift in bins');
  assertPositive(input.entryValueQuoteLamports, 'entry value');
  assertNonNegative(input.currentValueQuoteLamports, 'current value');
  assertNonNegative(input.projectedIncrementalFeeLamports, 'projected incremental fees');
  assertNonNegative(input.executionCostLamports, 'execution cost');
  assertNonNegative(input.policy.hysteresisBins, 'hysteresis bins');
  assertNonNegative(input.policy.rentBudgetLamports, 'rent budget');
  assertPositive(input.policy.rentBudgetWindowMs, 'rent budget window');
  if (!Number.isFinite(input.policy.hurdleMultiple) || input.policy.hurdleMultiple < 0) {
    throw new Error('hurdle multiple must be a non-negative finite number');
  }
  const stop = input.policy.stopLoss;
  if (stop?.maxDrawdownBps !== undefined) {
    assertNonNegative(stop.maxDrawdownBps, 'max drawdown bps');
  }
  if (stop?.maxConsecutiveAdverseExits !== undefined) {
    assertPositive(stop.maxConsecutiveAdverseExits, 'max consecutive adverse exits');
  }
}

function drawdownBps(entryLamports: number, currentLamports: number): number {
  if (currentLamports >= entryLamports) return 0;
  return Math.floor(((entryLamports - currentLamports) * 10_000) / entryLamports);
}

function trailingAdverseExits(directions: readonly RangeExitDirection[]): number {
  let count = 0;
  for (let index = directions.length - 1; index >= 0; index -= 1) {
    if (directions[index] !== 'BELOW') break;
    count += 1;
  }
  return count;
}

function rentSpentInWindow(
  history: readonly RentSpend[],
  nowUnixMs: number,
  windowMs: number,
): number {
  const opensAt = nowUnixMs - windowMs;
  return history.reduce((total, spend) => {
    assertSafeInteger(spend.atUnixMs, 'rent spend timestamp');
    assertNonNegative(spend.sunkRentLamports, 'historical sunk rent');
    return spend.atUnixMs >= opensAt ? total + spend.sunkRentLamports : total;
  }, 0);
}

function decision(
  action: RebalanceAction,
  reason: RebalanceReason,
  parts: {
    proposedRange?: RentAwareRange | null;
    economics?: RebalanceEconomics | null;
    rentBudget: RebalanceBudgetState;
    drawdownBps: number;
    consecutiveAdverseExits: number;
  },
): RebalanceDecision {
  return {
    action,
    reason,
    proposedRange: parts.proposedRange ?? null,
    economics: parts.economics ?? null,
    rentBudget: parts.rentBudget,
    drawdownBps: parts.drawdownBps,
    consecutiveAdverseExits: parts.consecutiveAdverseExits,
  };
}

export function decideRebalance(input: RebalancePolicyInput): RebalanceDecision {
  validate(input);

  const { activeBinId, position, policy } = input;
  const currentDrawdownBps = drawdownBps(
    input.entryValueQuoteLamports,
    input.currentValueQuoteLamports,
  );
  const adverseExits = trailingAdverseExits(input.recentExitDirections);
  const spentInWindowLamports = rentSpentInWindow(
    input.rentSpendHistory,
    input.nowUnixMs,
    policy.rentBudgetWindowMs,
  );
  const remainingLamports = Math.max(0, policy.rentBudgetLamports - spentInWindowLamports);
  const idleBudget: RebalanceBudgetState = {
    spentInWindowLamports,
    remainingLamports,
    wouldSpendLamports: 0,
  };
  const context = {
    rentBudget: idleBudget,
    drawdownBps: currentDrawdownBps,
    consecutiveAdverseExits: adverseExits,
  };

  // 1. In range, including the boundary bins, which still earn.
  if (activeBinId >= position.lowerBinId && activeBinId <= position.upperBinId) {
    return decision('HOLD', 'IN_RANGE', context);
  }

  // 2. A shallow excursion is noise. Measure how far past the boundary we are.
  const excursionBins = activeBinId < position.lowerBinId
    ? position.lowerBinId - activeBinId
    : activeBinId - position.upperBinId;
  if (excursionBins <= policy.hysteresisBins) {
    return decision('HOLD', 'WITHIN_HYSTERESIS', context);
  }

  // 3. Stop loss, before any spend. A position that should be exiting must not
  //    pay rent to chase price first.
  const stop = policy.stopLoss;
  if (stop !== undefined) {
    const stopAction: RebalanceAction = stop.autoExecute === true
      ? 'STOP_OUT'
      : 'STOP_OUT_SUGGESTED';
    if (stop.maxDrawdownBps !== undefined && currentDrawdownBps >= stop.maxDrawdownBps) {
      return decision(stopAction, 'DRAWDOWN_LIMIT', context);
    }
    if (
      stop.maxConsecutiveAdverseExits !== undefined &&
      adverseExits >= stop.maxConsecutiveAdverseExits
    ) {
      return decision(stopAction, 'CONSECUTIVE_ADVERSE_EXITS', context);
    }
  }

  // 4. Price the re-range, then test it against the budget and the hurdle.
  const proposedRange = selectRentAwareRange({
    idealLowerBinId: activeBinId - Math.floor(input.targetWidthBins / 2),
    widthBins: input.targetWidthBins,
    existingBinArrayIndices: input.existingBinArrayIndices,
    maxDriftBins: input.maxDriftBins,
  });
  const rentBudget: RebalanceBudgetState = {
    spentInWindowLamports,
    remainingLamports,
    wouldSpendLamports: proposedRange.sunkRentLamports,
  };
  const budgetContext = { ...context, rentBudget };

  if (proposedRange.sunkRentLamports > remainingLamports) {
    return decision('HOLD', 'RENT_BUDGET_EXHAUSTED', budgetContext);
  }

  const totalCostLamports = proposedRange.sunkRentLamports + input.executionCostLamports;
  const requiredFeeLamports = totalCostLamports * policy.hurdleMultiple;
  const economics: RebalanceEconomics = {
    projectedIncrementalFeeLamports: input.projectedIncrementalFeeLamports,
    sunkRentLamports: proposedRange.sunkRentLamports,
    executionCostLamports: input.executionCostLamports,
    totalCostLamports,
    requiredFeeLamports,
    meetsHurdle: input.projectedIncrementalFeeLamports >= requiredFeeLamports,
  };

  if (!economics.meetsHurdle) {
    return decision('HOLD', 'BELOW_HURDLE', { ...budgetContext, economics });
  }

  return decision('REBALANCE', 'RANGE_EXITED', {
    ...budgetContext,
    proposedRange,
    economics,
  });
}
