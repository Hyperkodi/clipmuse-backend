/**
 * Pure, fail-closed safety gate for a future capped Devnet initial-liquidity
 * proxy runner. It deliberately has no signer, RPC, filesystem, database, or
 * clock dependency. The runner must gather the state and pass it in here
 * before it is allowed to construct any transaction.
 */

import { PublicKey } from '@solana/web3.js';

export const CAPPED_DEVNET_INITIAL_LIQUIDITY_ALLOWED_ACTIONS = Object.freeze([
  'CREATE_POOL',
  'OPEN_POSITION',
] as const);

export type CappedDevnetInitialLiquidityAction =
  (typeof CAPPED_DEVNET_INITIAL_LIQUIDITY_ALLOWED_ACTIONS)[number];

export type CappedDevnetInitialLiquidityRunState = {
  /** The caller checked durable state and found no prior use of this run ID. */
  runIdIsFresh: boolean;
  /** Any of these artifacts makes a supposedly new run unsafe to start. */
  hasExistingPoolForRun: boolean;
  hasExistingPositionForRun: boolean;
  hasPendingIntentForRun: boolean;
  hasUnexpectedWalletAssets: boolean;
  /** Caller-supplied evidence that does not fit one of the fixed flags above. */
  additionalDirtyReasons?: readonly string[];
};

export type CappedDevnetInitialLiquidityBudget = {
  /** Observed wallet balance immediately before a run begins. */
  walletBalanceLamports: bigint;
  /** Hard cap for position liquidity plus every planned overhead amount. */
  maxSpendLamports: bigint;
  /** Native SOL that the open-position transaction is permitted to use. */
  liquidityLamports: bigint;
  /** Rent, setup, and fee buffer reserved for this test run. */
  overheadLamports: bigint;
  /** Amount that must remain in the project wallet after planned debit. */
  minimumReserveLamports: bigint;
};

export type CappedDevnetInitialLiquidityPolicyInput = {
  /** Public address configured for the dedicated Devnet project wallet. */
  expectedWalletAddress: string;
  /** Public address resolved by the caller from the selected project wallet. */
  actualWalletAddress: string;
  /** A caller-provided unique identifier; `current` is permanently forbidden. */
  runId: string;
  /** Must be established by the caller from its selected endpoint/configuration. */
  isDevnet: boolean;
  /** Strings are intentional: unknown actions must be rejected at runtime. */
  actions: readonly string[];
  /** Must be false even when a caller labels its action list harmlessly. */
  sweepRequested: boolean;
  state: CappedDevnetInitialLiquidityRunState;
  budget: CappedDevnetInitialLiquidityBudget;
};

export type CappedDevnetInitialLiquidityBlockerCode =
  | 'EXPECTED_WALLET_REQUIRED'
  | 'EXPECTED_WALLET_INVALID'
  | 'ACTUAL_WALLET_REQUIRED'
  | 'ACTUAL_WALLET_INVALID'
  | 'WALLET_BINDING_MISMATCH'
  | 'RUN_ID_INVALID'
  | 'RUN_ID_CURRENT_FORBIDDEN'
  | 'RUN_ID_NOT_FRESH'
  | 'NOT_DEVNET'
  | 'NO_ACTIONS'
  | 'INITIAL_ACTION_SET_REQUIRED'
  | 'DUPLICATE_ACTION'
  | 'ACTION_NOT_ALLOWED'
  | 'SWEEP_REQUESTED'
  | 'EXISTING_POOL_FOR_RUN'
  | 'EXISTING_POSITION_FOR_RUN'
  | 'PENDING_INTENT_FOR_RUN'
  | 'UNEXPECTED_WALLET_ASSETS'
  | 'ADDITIONAL_DIRTY_STATE'
  | 'LAMPORT_VALUE_NOT_BIGINT'
  | 'NEGATIVE_LAMPORT_VALUE'
  | 'MAX_SPEND_REQUIRED'
  | 'LIQUIDITY_REQUIRED'
  | 'OVERHEAD_REQUIRED'
  | 'MINIMUM_RESERVE_REQUIRED'
  | 'SPEND_CAP_EXCEEDED'
  | 'WALLET_BELOW_RESERVE'
  | 'RESERVE_WOULD_BE_BREACHED';

export type CappedDevnetInitialLiquidityBlocker = {
  code: CappedDevnetInitialLiquidityBlockerCode;
  message: string;
};

export type CappedDevnetInitialLiquidityBudgetReport = {
  walletBalanceLamports: bigint;
  maxSpendLamports: bigint;
  liquidityLamports: bigint;
  overheadLamports: bigint;
  minimumReserveLamports: bigint;
  totalPlannedDebitLamports: bigint;
  availableAfterReserveLamports: bigint;
  projectedRemainingLamports: bigint;
  retainsMinimumReserve: boolean;
};

export type CappedDevnetInitialLiquiditySafetyReport = {
  status: 'ALLOWED' | 'BLOCKED';
  expectedWalletAddress: string;
  actualWalletAddress: string;
  walletBindingMatches: boolean;
  runId: string;
  isDevnet: boolean;
  actions: readonly string[];
  sweepRequested: boolean;
  allowedActions: readonly CappedDevnetInitialLiquidityAction[];
  state: {
    runIdIsFresh: boolean;
    isClean: boolean;
  };
  budget: CappedDevnetInitialLiquidityBudgetReport;
  blockers: readonly CappedDevnetInitialLiquidityBlocker[];
};

const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;

function isAllowedAction(action: string): action is CappedDevnetInitialLiquidityAction {
  return (CAPPED_DEVNET_INITIAL_LIQUIDITY_ALLOWED_ACTIONS as readonly string[]).includes(action);
}

function isValidPublicWalletAddress(address: string): boolean {
  try {
    new PublicKey(address);
    return true;
  } catch {
    return false;
  }
}

function nonNegativeLamports(
  budget: CappedDevnetInitialLiquidityBudget,
): Array<[string, bigint]> {
  const values: Array<[string, bigint]> = [
    ['walletBalanceLamports', budget.walletBalanceLamports],
    ['maxSpendLamports', budget.maxSpendLamports],
    ['liquidityLamports', budget.liquidityLamports],
    ['overheadLamports', budget.overheadLamports],
    ['minimumReserveLamports', budget.minimumReserveLamports],
  ];
  return values.filter(([, value]) => value < 0n);
}

function normalizeLamportBudget(budget: CappedDevnetInitialLiquidityBudget): {
  budget: CappedDevnetInitialLiquidityBudget;
  nonBigintFields: readonly string[];
} {
  // TypeScript annotations do not protect this boundary from a JavaScript or
  // deserialized caller. Replace invalid values with zero before any arithmetic
  // so the policy blocks rather than silently using floating-point amounts.
  const untrustedBudget = budget as unknown as Record<string, unknown>;
  const fields = [
    'walletBalanceLamports',
    'maxSpendLamports',
    'liquidityLamports',
    'overheadLamports',
    'minimumReserveLamports',
  ] as const;
  const nonBigintFields = fields.filter((field) => typeof untrustedBudget[field] !== 'bigint');
  const value = (field: (typeof fields)[number]): bigint => {
    const candidate = untrustedBudget[field];
    return typeof candidate === 'bigint' ? candidate : 0n;
  };
  return {
    budget: {
      walletBalanceLamports: value('walletBalanceLamports'),
      maxSpendLamports: value('maxSpendLamports'),
      liquidityLamports: value('liquidityLamports'),
      overheadLamports: value('overheadLamports'),
      minimumReserveLamports: value('minimumReserveLamports'),
    },
    nonBigintFields,
  };
}

/**
 * Evaluates whether a future Devnet proxy run is permitted to proceed.
 *
 * This policy intentionally authorizes only pool creation and opening the
 * initial position. It never grants a later withdrawal, rebalance, exit, or
 * wallet sweep merely because a capped test was approved.
 */
export function assessCappedDevnetInitialLiquiditySafety(
  input: CappedDevnetInitialLiquidityPolicyInput,
): CappedDevnetInitialLiquiditySafetyReport {
  const blockers: CappedDevnetInitialLiquidityBlocker[] = [];
  const block = (code: CappedDevnetInitialLiquidityBlockerCode, message: string) => {
    blockers.push({ code, message });
  };

  const expectedWalletAddress = input.expectedWalletAddress.trim();
  const actualWalletAddress = input.actualWalletAddress.trim();
  const expectedWalletIsValid = expectedWalletAddress.length > 0 &&
    isValidPublicWalletAddress(expectedWalletAddress);
  const actualWalletIsValid = actualWalletAddress.length > 0 &&
    isValidPublicWalletAddress(actualWalletAddress);
  const walletBindingMatches =
    expectedWalletIsValid && actualWalletIsValid &&
    expectedWalletAddress === actualWalletAddress;
  if (!expectedWalletAddress) {
    block('EXPECTED_WALLET_REQUIRED', 'An expected Devnet project-wallet address is required.');
  } else if (!expectedWalletIsValid) {
    block('EXPECTED_WALLET_INVALID', 'The expected wallet must be a valid Solana public address.');
  }
  if (!actualWalletAddress) {
    block('ACTUAL_WALLET_REQUIRED', 'The selected project wallet did not resolve to a public address.');
  } else if (!actualWalletIsValid) {
    block('ACTUAL_WALLET_INVALID', 'The selected wallet did not resolve to a valid Solana public address.');
  }
  if (expectedWalletIsValid && actualWalletIsValid && !walletBindingMatches) {
    block('WALLET_BINDING_MISMATCH', 'The selected wallet does not match the explicitly expected wallet.');
  }

  const runId = input.runId.trim();
  if (!RUN_ID_PATTERN.test(runId)) {
    block('RUN_ID_INVALID', 'Run ID must be 3-64 letters, digits, underscores, or hyphens.');
  }
  if (runId.toLowerCase() === 'current') {
    block('RUN_ID_CURRENT_FORBIDDEN', 'Run ID "current" is forbidden; use a fresh, named test run.');
  }
  if (!input.state.runIdIsFresh) {
    block(
      'RUN_ID_NOT_FRESH',
      'Run ID is not verified fresh; a capped proxy run requires a durable-state check before use.',
    );
  }

  if (!input.isDevnet) {
    block('NOT_DEVNET', 'Capped proxy testing is Devnet-only.');
  }

  if (input.actions.length === 0) {
    block('NO_ACTIONS', 'A capped proxy run must declare its proposed actions.');
  }
  const seenActions = new Set<string>();
  for (const action of input.actions) {
    if (seenActions.has(action)) {
      block('DUPLICATE_ACTION', `Action ${action} was requested more than once.`);
      continue;
    }
    seenActions.add(action);
    if (!isAllowedAction(action)) {
      block(
        'ACTION_NOT_ALLOWED',
        `Action ${action} is not allowed; this policy permits only CREATE_POOL and OPEN_POSITION.`,
      );
    }
  }
  const hasExactInitialActionSet =
    input.actions.length === CAPPED_DEVNET_INITIAL_LIQUIDITY_ALLOWED_ACTIONS.length &&
    CAPPED_DEVNET_INITIAL_LIQUIDITY_ALLOWED_ACTIONS.every((action) => seenActions.has(action));
  if (!hasExactInitialActionSet) {
    block(
      'INITIAL_ACTION_SET_REQUIRED',
      'An initial-liquidity proxy run must request exactly CREATE_POOL and OPEN_POSITION.',
    );
  }
  if (input.sweepRequested) {
    block(
      'SWEEP_REQUESTED',
      'A wallet or founder sweep is never allowed in a capped initial-liquidity proxy run.',
    );
  }

  const additionalDirtyReasons = (input.state.additionalDirtyReasons ?? [])
    .map((reason) => reason.trim())
    .filter((reason) => reason.length > 0);
  const isClean =
    !input.state.hasExistingPoolForRun &&
    !input.state.hasExistingPositionForRun &&
    !input.state.hasPendingIntentForRun &&
    !input.state.hasUnexpectedWalletAssets &&
    additionalDirtyReasons.length === 0;
  if (input.state.hasExistingPoolForRun) {
    block('EXISTING_POOL_FOR_RUN', 'A pool already exists for this run ID; the run is not fresh.');
  }
  if (input.state.hasExistingPositionForRun) {
    block('EXISTING_POSITION_FOR_RUN', 'A position already exists for this run ID; the run is not fresh.');
  }
  if (input.state.hasPendingIntentForRun) {
    block('PENDING_INTENT_FOR_RUN', 'A pending execution intent exists for this run ID.');
  }
  if (input.state.hasUnexpectedWalletAssets) {
    block('UNEXPECTED_WALLET_ASSETS', 'The wallet has unexpected test assets and is not clean for this run.');
  }
  for (const reason of additionalDirtyReasons) {
    block('ADDITIONAL_DIRTY_STATE', `Wallet or run state is dirty: ${reason}`);
  }

  const normalizedBudget = normalizeLamportBudget(input.budget);
  const budget = normalizedBudget.budget;
  for (const name of normalizedBudget.nonBigintFields) {
    block('LAMPORT_VALUE_NOT_BIGINT', `${name} must be an integer bigint lamport value.`);
  }
  const negativeValues = nonNegativeLamports(budget);
  for (const [name] of negativeValues) {
    block('NEGATIVE_LAMPORT_VALUE', `${name} must be a non-negative bigint lamport value.`);
  }
  if (budget.maxSpendLamports <= 0n) {
    block('MAX_SPEND_REQUIRED', 'maxSpendLamports must be greater than zero.');
  }
  if (budget.liquidityLamports <= 0n) {
    block('LIQUIDITY_REQUIRED', 'liquidityLamports must be greater than zero.');
  }
  if (budget.overheadLamports <= 0n) {
    block('OVERHEAD_REQUIRED', 'overheadLamports must be greater than zero to reserve rent and fees.');
  }
  if (budget.minimumReserveLamports <= 0n) {
    block('MINIMUM_RESERVE_REQUIRED', 'minimumReserveLamports must be greater than zero.');
  }

  const totalPlannedDebitLamports =
    budget.liquidityLamports + budget.overheadLamports;
  const availableAfterReserveLamports =
    budget.walletBalanceLamports - budget.minimumReserveLamports;
  const projectedRemainingLamports =
    budget.walletBalanceLamports - totalPlannedDebitLamports;
  const retainsMinimumReserve =
    budget.walletBalanceLamports >= budget.minimumReserveLamports &&
    totalPlannedDebitLamports <= availableAfterReserveLamports;

  if (totalPlannedDebitLamports > budget.maxSpendLamports) {
    block(
      'SPEND_CAP_EXCEEDED',
      'Planned liquidity plus overhead exceeds the hard capped-test spending budget.',
    );
  }
  if (budget.walletBalanceLamports < budget.minimumReserveLamports) {
    block('WALLET_BELOW_RESERVE', 'Wallet balance is already below the required retained reserve.');
  }
  if (!retainsMinimumReserve) {
    block(
      'RESERVE_WOULD_BE_BREACHED',
      'Planned liquidity plus overhead would reduce the wallet below its required reserve.',
    );
  }

  return {
    status: blockers.length === 0 ? 'ALLOWED' : 'BLOCKED',
    expectedWalletAddress,
    actualWalletAddress,
    walletBindingMatches,
    runId,
    isDevnet: input.isDevnet,
    actions: [...input.actions],
    sweepRequested: input.sweepRequested,
    allowedActions: CAPPED_DEVNET_INITIAL_LIQUIDITY_ALLOWED_ACTIONS,
    state: {
      runIdIsFresh: input.state.runIdIsFresh,
      isClean,
    },
    budget: {
      ...budget,
      totalPlannedDebitLamports,
      availableAfterReserveLamports,
      projectedRemainingLamports,
      retainsMinimumReserve,
    },
    blockers,
  };
}
