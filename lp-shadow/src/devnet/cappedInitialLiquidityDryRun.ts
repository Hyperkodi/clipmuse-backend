/**
 * Staged, no-send preparation for the capped Devnet customizable-pool proxy.
 *
 * This module intentionally has no custody, RPC, database, filesystem, or
 * transaction-execution dependency. Callers inject only construction,
 * inspection, and simulation callbacks. The second stage is deliberately
 * deferred because a fresh pool does not exist during a no-send preparation.
 */

import {
  CAPPED_INITIAL_LIQUIDITY_MANIFEST_ALLOWED_ACTIONS,
  validateCappedInitialLiquidityManifest,
  type CappedInitialLiquidityManifest,
} from './cappedInitialLiquidityManifest.js';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH,
  CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_SPEND_LAMPORTS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_PRICE_DEVIATION_BPS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS,
  type CappedInitialLiquidityProxyRunBlueprint,
} from './cappedInitialLiquidityProxyPlan.js';
import type { CappedDevnetInitialLiquiditySafetyReport } from './cappedInitialLiquidityPolicy.js';

type Awaitable<T> = T | Promise<T>;

/** The only construction request exposed to a dry-run adapter. */
export type CappedInitialLiquidityDryRunCreatePoolRequest = {
  mode: 'NO_SEND_DRY_RUN';
  action: 'CREATE_POOL';
  runId: string;
  idempotencyKey: string;
  projectWalletAddress: string;
  tokenXMint: string;
  tokenYMint: string;
  poolKind: 'DEVNET_CUSTOMIZABLE_PROXY';
  binStepBps: number;
  baseFeeBps: number;
  activeBinId: number;
};

/** A simulator succeeds only when err is exactly null. */
export type CappedInitialLiquidityDryRunSimulation = {
  err: unknown | null;
  logs?: readonly string[];
};

/**
 * Narrow callback surface by design: there is no key, signer, account setup,
 * transfer, airdrop, or network-broadcast capability in this contract.
 */
export type CappedInitialLiquidityDryRunDependencies<TBuilt> = {
  buildCreatePool(request: CappedInitialLiquidityDryRunCreatePoolRequest): Awaitable<TBuilt>;
  inspect(built: TBuilt): Awaitable<void>;
  simulate(built: TBuilt): Awaitable<CappedInitialLiquidityDryRunSimulation>;
  /** Optional in-memory recorder; invoked only after every static gate passes. */
  recordManifest?(manifest: Readonly<CappedInitialLiquidityManifest>): Awaitable<void>;
};

export type CappedInitialLiquidityDryRunInput = {
  safetyReport: CappedDevnetInitialLiquiditySafetyReport;
  blueprint: CappedInitialLiquidityProxyRunBlueprint;
  manifest: CappedInitialLiquidityManifest;
};

export type CappedInitialLiquidityDryRunBlockerCode =
  | 'SAFETY_REPORT_NOT_ALLOWED'
  | 'SAFETY_REPORT_ACTIONS_INVALID'
  | 'SAFETY_REPORT_STATE_INVALID'
  | 'SAFETY_REPORT_BUDGET_INVALID'
  | 'BLUEPRINT_INVALID'
  | 'BLUEPRINT_MANIFEST_MISMATCH'
  | 'MANIFEST_INVALID'
  | 'MANIFEST_NOT_PRE_TRANSACTION'
  | 'MANIFEST_RECORD_FAILED'
  | 'CREATE_POOL_BUILD_FAILED'
  | 'CREATE_POOL_INSPECTION_FAILED'
  | 'CREATE_POOL_SIMULATION_RESPONSE_INVALID'
  | 'CREATE_POOL_SIMULATION_FAILED';

export type CappedInitialLiquidityDryRunBlocker = {
  code: CappedInitialLiquidityDryRunBlockerCode;
  message: string;
};

export type CappedInitialLiquidityDryRunCreatePoolStageStatus =
  | 'BLOCKED_BY_GATE'
  | 'MANIFEST_RECORD_FAILED'
  | 'BUILD_FAILED'
  | 'INSPECTION_FAILED'
  | 'SIMULATION_RESPONSE_INVALID'
  | 'SIMULATION_FAILED'
  | 'SIMULATED_NO_SEND';

export type CappedInitialLiquidityDryRunReport = {
  mode: 'NO_SEND_DRY_RUN';
  executionAuthorization: 'NOT_GRANTED';
  status: 'COMPLETE' | 'BLOCKED';
  manifestRecorded: boolean;
  blockers: readonly CappedInitialLiquidityDryRunBlocker[];
  stages: readonly [
    {
      action: 'CREATE_POOL';
      idempotencyKey: string;
      status: CappedInitialLiquidityDryRunCreatePoolStageStatus;
    },
    {
      action: 'OPEN_POSITION';
      idempotencyKey: string;
      status: 'DEFERRED_POOL_NOT_ON_CHAIN';
      reason: 'A no-send dry run cannot load or fund a pool that has not been created on-chain.';
    },
  ];
  createPoolRequest: CappedInitialLiquidityDryRunCreatePoolRequest | null;
};

function hasExactActions(actions: readonly string[], expected: readonly string[]): boolean {
  return actions.length === expected.length && actions.every((action, index) => action === expected[index]);
}

function allBigints(values: readonly unknown[]): values is readonly bigint[] {
  return values.every((value) => typeof value === 'bigint');
}

function priceMatchesReviewedTarget(value: number): boolean {
  return Number.isFinite(value) && value > 0 &&
    Math.abs(value / CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN - 1) * 10_000 <=
      CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_PRICE_DEVIATION_BPS;
}

function buildCreatePoolRequest(
  blueprint: CappedInitialLiquidityProxyRunBlueprint,
): CappedInitialLiquidityDryRunCreatePoolRequest {
  return {
    mode: 'NO_SEND_DRY_RUN',
    action: 'CREATE_POOL',
    runId: blueprint.runId,
    idempotencyKey: blueprint.actionSequence[0].idempotencyKey,
    projectWalletAddress: blueprint.allowlistedAddresses.projectWalletAddress,
    tokenXMint: blueprint.allowlistedAddresses.disposableTokenMint,
    tokenYMint: blueprint.allowlistedAddresses.wrappedSolMint,
    poolKind: 'DEVNET_CUSTOMIZABLE_PROXY',
    binStepBps: blueprint.launchPlan.pool.binStepBps,
    baseFeeBps: blueprint.launchPlan.pool.baseFeeBps,
    activeBinId: blueprint.launchPlan.price.activeBinId,
  };
}

function stages(
  blueprint: CappedInitialLiquidityProxyRunBlueprint,
  status: CappedInitialLiquidityDryRunCreatePoolStageStatus,
): CappedInitialLiquidityDryRunReport['stages'] {
  return [
    {
      action: 'CREATE_POOL',
      idempotencyKey: blueprint.actionSequence[0].idempotencyKey,
      status,
    },
    {
      action: 'OPEN_POSITION',
      idempotencyKey: blueprint.actionSequence[1].idempotencyKey,
      status: 'DEFERRED_POOL_NOT_ON_CHAIN',
      reason: 'A no-send dry run cannot load or fund a pool that has not been created on-chain.',
    },
  ];
}

function validateGate(input: CappedInitialLiquidityDryRunInput): CappedInitialLiquidityDryRunBlocker[] {
  const blockers: CappedInitialLiquidityDryRunBlocker[] = [];
  const block = (code: CappedInitialLiquidityDryRunBlockerCode, message: string) => {
    blockers.push({ code, message });
  };
  const { safetyReport: safety, blueprint, manifest } = input;

  if (safety.status !== 'ALLOWED' || safety.blockers.length > 0 || !safety.isDevnet || !safety.walletBindingMatches) {
    block('SAFETY_REPORT_NOT_ALLOWED', 'The supplied capped Devnet safety report does not permit this dry run.');
  }
  if (
    !safety.state.runIdIsFresh ||
    !safety.state.isClean ||
    safety.sweepRequested ||
    !hasExactActions(safety.actions, CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS) ||
    !hasExactActions(safety.allowedActions, CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS)
  ) {
    block(
      'SAFETY_REPORT_ACTIONS_INVALID',
      'The safety report must be fresh, clean, sweep-free, and limited to CREATE_POOL then OPEN_POSITION.',
    );
  }

  const safetyBudget = safety.budget;
  const budgetValues = [
    safetyBudget.walletBalanceLamports,
    safetyBudget.maxSpendLamports,
    safetyBudget.liquidityLamports,
    safetyBudget.overheadLamports,
    safetyBudget.minimumReserveLamports,
    safetyBudget.totalPlannedDebitLamports,
    safetyBudget.projectedRemainingLamports,
  ];
  if (!allBigints(budgetValues)) {
    block('SAFETY_REPORT_BUDGET_INVALID', 'Safety-report budget values must be bigint lamport amounts.');
  } else {
    const expectedDebit = safetyBudget.liquidityLamports + safetyBudget.overheadLamports;
    if (
      safetyBudget.walletBalanceLamports <= 0n ||
      safetyBudget.maxSpendLamports <= 0n ||
      safetyBudget.liquidityLamports !== CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS ||
      safetyBudget.overheadLamports <= 0n ||
      safetyBudget.maxSpendLamports > CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_SPEND_LAMPORTS ||
      safetyBudget.minimumReserveLamports < CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS ||
      safetyBudget.totalPlannedDebitLamports !== expectedDebit ||
      safetyBudget.totalPlannedDebitLamports > safetyBudget.maxSpendLamports ||
      safetyBudget.projectedRemainingLamports !== safetyBudget.walletBalanceLamports - expectedDebit ||
      !safetyBudget.retainsMinimumReserve
    ) {
      block('SAFETY_REPORT_BUDGET_INVALID', 'Safety-report budget does not satisfy the fixed proxy cap and reserve rules.');
    }
  }

  if (
    blueprint.schemaVersion !== 1 ||
    blueprint.status !== 'UNSIGNED_PROXY_BLUEPRINT' ||
    blueprint.executionAuthorization !== 'NOT_GRANTED' ||
    blueprint.cluster !== 'devnet' ||
    blueprint.pool.type !== 'DEVNET_CUSTOMIZABLE_PROXY' ||
    blueprint.pool.targetPoolType !== 'CUSTOMIZABLE_PROXY' ||
    blueprint.pool.productionStandardClaim ||
    blueprint.position.accountWidth !== CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH ||
    blueprint.position.fundedBinCount !== CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS ||
    blueprint.position.distributionShape !== 'SPOT' ||
    blueprint.liquidity.wrappedSolLamports !== CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS ||
    !priceMatchesReviewedTarget(blueprint.reviewedOpening.intendedPriceSolPerToken) ||
    blueprint.reviewedOpening.expectedActiveBinId !== CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID ||
    !priceMatchesReviewedTarget(blueprint.reviewedOpening.plannedIntendedPriceSolPerToken) ||
    blueprint.reviewedOpening.plannedActiveBinId !== CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID ||
    blueprint.launchPlan.pool.binStepBps !== 50 ||
    blueprint.launchPlan.pool.baseFeeBps !== 30 ||
    blueprint.launchPlan.price.activeBinId !== blueprint.reviewedOpening.plannedActiveBinId ||
    blueprint.launchPlan.price.intendedPriceSolPerToken !==
      blueprint.reviewedOpening.plannedIntendedPriceSolPerToken ||
    !hasExactActions(blueprint.actionSequence.map((item) => item.action), CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS) ||
    blueprint.actionSequence[0].sequence !== 1 ||
    blueprint.actionSequence[1].sequence !== 2 ||
    blueprint.actionSequence[0].idempotencyKey !== `${blueprint.runId}:create-pool` ||
    blueprint.actionSequence[1].idempotencyKey !== `${blueprint.runId}:open-position`
  ) {
    block('BLUEPRINT_INVALID', 'The supplied proxy blueprint is not the fixed unsigned customizable-pool plan.');
  }

  const manifestReport = validateCappedInitialLiquidityManifest(manifest, {
    requiredExpectedWalletAddress: blueprint.allowlistedAddresses.projectWalletAddress,
  });
  if (manifestReport.status !== 'VALID' || manifestReport.manifest === null || manifestReport.budget === null) {
    block('MANIFEST_INVALID', 'The supplied pre-transaction manifest did not pass its strict validation gate.');
    return blockers;
  }
  const checkedManifest = manifestReport.manifest;
  const manifestBudget = manifestReport.budget;
  if (
    checkedManifest.progress.stage !== 'PRE_TRANSACTION' ||
    checkedManifest.progress.completedActions.length !== 0 ||
    checkedManifest.transactionSignatures !== undefined
  ) {
    block('MANIFEST_NOT_PRE_TRANSACTION', 'The manifest must be an unsigned PRE_TRANSACTION record.');
  }
  if (
    !hasExactActions(checkedManifest.allowedActions, CAPPED_INITIAL_LIQUIDITY_MANIFEST_ALLOWED_ACTIONS) ||
    checkedManifest.runId !== safety.runId ||
    checkedManifest.runId !== blueprint.runId ||
    checkedManifest.expectedWalletAddress !== safety.expectedWalletAddress ||
    checkedManifest.expectedWalletAddress !== safety.actualWalletAddress ||
    checkedManifest.expectedAddresses.mintAddresses[0] !== blueprint.allowlistedAddresses.disposableTokenMint ||
    checkedManifest.expectedAddresses.mintAddresses[1] !== blueprint.allowlistedAddresses.wrappedSolMint ||
    checkedManifest.expectedAddresses.poolAddresses.length !== 0 ||
    checkedManifest.expectedAddresses.positionAddresses.length !== 0 ||
    checkedManifest.initialPositionPlan.strategy !== 'SPOT' ||
    checkedManifest.initialPositionPlan.totalBinCount !== CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH ||
    checkedManifest.initialPositionPlan.fundedBinCount !== CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS
  ) {
    block('BLUEPRINT_MANIFEST_MISMATCH', 'The manifest does not exactly bind the reviewed proxy blueprint.');
  }
  if (
    manifestBudget.walletBalanceLamports !== safetyBudget.walletBalanceLamports ||
    manifestBudget.maxSpendLamports !== safetyBudget.maxSpendLamports ||
    manifestBudget.liquidityLamports !== safetyBudget.liquidityLamports ||
    manifestBudget.overheadLamports !== safetyBudget.overheadLamports ||
    manifestBudget.minimumReserveLamports !== safetyBudget.minimumReserveLamports ||
    manifestBudget.totalPlannedDebitLamports !== safetyBudget.totalPlannedDebitLamports ||
    manifestBudget.projectedRemainingLamports !== safetyBudget.projectedRemainingLamports ||
    blueprint.budget.liquidityLamports !== manifestBudget.liquidityLamports ||
    blueprint.budget.maxSpendLamports !== manifestBudget.maxSpendLamports ||
    blueprint.budget.minimumReserveLamports !== manifestBudget.minimumReserveLamports ||
    blueprint.budget.plannedDebitLamports !== manifestBudget.totalPlannedDebitLamports ||
    blueprint.budget.projectedRemainingLamports !== manifestBudget.projectedRemainingLamports
  ) {
    block('BLUEPRINT_MANIFEST_MISMATCH', 'Safety, blueprint, and manifest budget values must match exactly.');
  }
  return blockers;
}

function report(
  input: CappedInitialLiquidityDryRunInput,
  blockers: readonly CappedInitialLiquidityDryRunBlocker[],
  createPoolStatus: CappedInitialLiquidityDryRunCreatePoolStageStatus,
  manifestRecorded: boolean,
  createPoolRequest: CappedInitialLiquidityDryRunCreatePoolRequest | null,
): CappedInitialLiquidityDryRunReport {
  return {
    mode: 'NO_SEND_DRY_RUN',
    executionAuthorization: 'NOT_GRANTED',
    status: blockers.length === 0 && createPoolStatus === 'SIMULATED_NO_SEND' ? 'COMPLETE' : 'BLOCKED',
    manifestRecorded,
    blockers,
    stages: stages(input.blueprint, createPoolStatus),
    createPoolRequest,
  };
}

/**
 * Run the bounded preparation stage. A successful report proves only that the
 * constructed pool-creation payload passed the injected inspection and
 * simulation callbacks. It cannot authorize a future on-chain action.
 */
export async function runCappedInitialLiquidityDryRun<TBuilt>(
  input: CappedInitialLiquidityDryRunInput,
  dependencies: CappedInitialLiquidityDryRunDependencies<TBuilt>,
): Promise<CappedInitialLiquidityDryRunReport> {
  const gateBlockers = validateGate(input);
  if (gateBlockers.length > 0) {
    return report(input, gateBlockers, 'BLOCKED_BY_GATE', false, null);
  }

  const createPoolRequest = buildCreatePoolRequest(input.blueprint);
  if (dependencies.recordManifest) {
    try {
      await dependencies.recordManifest(input.manifest);
    } catch (error) {
      return report(input, [{
        code: 'MANIFEST_RECORD_FAILED',
        message: `The manifest recorder failed before construction: ${String(error)}`,
      }], 'MANIFEST_RECORD_FAILED', false, createPoolRequest);
    }
  }

  let built: TBuilt;
  try {
    built = await dependencies.buildCreatePool(createPoolRequest);
  } catch (error) {
    return report(input, [{
      code: 'CREATE_POOL_BUILD_FAILED',
      message: `Pool-creation construction failed: ${String(error)}`,
    }], 'BUILD_FAILED', Boolean(dependencies.recordManifest), createPoolRequest);
  }
  try {
    await dependencies.inspect(built);
  } catch (error) {
    return report(input, [{
      code: 'CREATE_POOL_INSPECTION_FAILED',
      message: `Pool-creation inspection failed: ${String(error)}`,
    }], 'INSPECTION_FAILED', Boolean(dependencies.recordManifest), createPoolRequest);
  }
  let simulation: CappedInitialLiquidityDryRunSimulation;
  try {
    simulation = await dependencies.simulate(built);
  } catch (error) {
    return report(input, [{
      code: 'CREATE_POOL_SIMULATION_FAILED',
      message: `Pool-creation simulation failed: ${String(error)}`,
    }], 'SIMULATION_FAILED', Boolean(dependencies.recordManifest), createPoolRequest);
  }
  if (!simulation || typeof simulation !== 'object' || !('err' in simulation)) {
    return report(input, [{
      code: 'CREATE_POOL_SIMULATION_RESPONSE_INVALID',
      message: 'Pool-creation simulation did not return an err field.',
    }], 'SIMULATION_RESPONSE_INVALID', Boolean(dependencies.recordManifest), createPoolRequest);
  }
  if (simulation.err !== null) {
    return report(input, [{
      code: 'CREATE_POOL_SIMULATION_FAILED',
      message: `Pool-creation simulation reported an error: ${String(simulation.err)}`,
    }], 'SIMULATION_FAILED', Boolean(dependencies.recordManifest), createPoolRequest);
  }
  return report(input, [], 'SIMULATED_NO_SEND', Boolean(dependencies.recordManifest), createPoolRequest);
}
