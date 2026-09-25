/**
 * Pure construction and validation of the narrowly scoped Devnet
 * customizable-pool proxy blueprint. This is intentionally not a runner:
 * it has no signer, RPC, database, filesystem, clock, transaction, or send
 * dependency. A future runner must separately re-check this blueprint against
 * durable state immediately before it constructs any transaction.
 */

import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import Decimal from 'decimal.js';
import { CLASSIC_POSITION_WIDTH, centeredFundedRange } from '../positionRange.js';
import {
  planInitialLiquidity,
  type InitialLiquidityLaunchPlan,
  type LaunchPlanInput,
} from '../strategy/launchPlanner.js';
import type { CappedDevnetInitialLiquiditySafetyReport } from './cappedInitialLiquidityPolicy.js';

/** The fixed native-SOL liquidity leg for the reviewed five-SOL Devnet proxy. */
export const CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS = 2_000_000_000n;
/**
 * The disposable-token leg that preserves the reviewed 0.0000132
 * SOL-per-token opening while the proxy uses exactly 2.0 SOL.
 *
 * Keep the decimal and atomic values together: later stages must never
 * derive a new token supply from a mutable in-memory launch plan.
 */
export const CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_AMOUNT = 151_515.151515;
export const CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT = 151_515_151_515n;
/** The all-in ceiling, including the separate rent-and-fee allowance. */
export const CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_SPEND_LAMPORTS = 2_400_000_000n;
/** The native-SOL amount that must remain in the project wallet. */
export const CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS = 2_500_000_000n;
export const CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH = CLASSIC_POSITION_WIDTH;
export const CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS = 69;
/**
 * Reviewed production-planning price. The Devnet proxy scales both legs but
 * must preserve this opening price rather than inventing a new token price.
 */
export const CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN = 0.0000132;
/** The exact active bin selected by the reviewed 50-bps opening plan. */
export const CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID = -868;
/** Allows only harmless decimal-token rounding around the reviewed price. */
export const CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_PRICE_DEVIATION_BPS = 0.001;
export const CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS = Object.freeze([
  'CREATE_POOL',
  'OPEN_POSITION',
] as const);

export type CappedInitialLiquidityProxyAction =
  (typeof CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS)[number];

export type CappedInitialLiquidityProxyLiquidityLeg = {
  /** The disposable token must be a fresh mint recorded for this run. */
  role: 'DISPOSABLE_TEST_TOKEN' | 'WRAPPED_SOL';
  mint: string;
  /** Atomic units: token base units for the test token, lamports for wrapped SOL. */
  amountAtomic: bigint;
};

export type CappedInitialLiquidityProxyConfiguration = {
  /** This value must resolve to exactly `devnet`; endpoint proof belongs to policy. */
  cluster: string;
  /** Must be CUSTOMIZABLE_PROXY. STANDARD is deliberately never a proxy target. */
  targetPoolType: string;
  /** A proxy cannot make or inherit a production Standard-pool claim. */
  claimsProductionStandard: boolean;
  /** Public wallet allowlisted by the vetted safety report. */
  projectWalletAddress: string;
  /** Must state that the test mint is created for this named run. */
  disposableTokenLifecycle: string;
  /** Exactly one disposable-token leg and one wrapped-SOL leg are required. */
  legs: readonly CappedInitialLiquidityProxyLiquidityLeg[];
};

export type CappedInitialLiquidityProxyReviewedOpening = {
  /** The caller must repeat the reviewed price rather than infer a new one. */
  intendedPriceSolPerToken: number;
  /** The caller must repeat the bin selected for that reviewed price. */
  expectedActiveBinId: number;
};

export type CappedInitialLiquidityProxyPlanInput = {
  /** An ALLOWED report from the separate fresh-wallet and cap safety gate. */
  safetyReport: CappedDevnetInitialLiquiditySafetyReport;
  /** The raw inputs used to recreate a deterministic, reviewed opening plan. */
  launch: LaunchPlanInput;
  /** Explicit binding to the reviewed price and active bin. */
  reviewedOpening: CappedInitialLiquidityProxyReviewedOpening;
  proxy: CappedInitialLiquidityProxyConfiguration;
  /** Must be exactly CREATE_POOL followed by OPEN_POSITION. */
  requestedActions: readonly string[];
  /** Always false: a later cleanup is a separately approved command. */
  cleanupRequested: boolean;
  /** Always false: no founder, wallet, or token sweep belongs in this run. */
  sweepRequested: boolean;
};

export type CappedInitialLiquidityProxyPlanBlockerCode =
  | 'SAFETY_POLICY_NOT_ALLOWED'
  | 'SAFETY_POLICY_BLOCKERS_PRESENT'
  | 'SAFETY_POLICY_NOT_DEVNET'
  | 'SAFETY_POLICY_WALLET_UNBOUND'
  | 'SAFETY_POLICY_NOT_FRESH_OR_CLEAN'
  | 'SAFETY_POLICY_ACTIONS_INVALID'
  | 'SAFETY_POLICY_SWEEP_REQUESTED'
  | 'SAFETY_POLICY_BUDGET_INVALID'
  | 'SAFETY_POLICY_LIQUIDITY_CAP_MISMATCH'
  | 'SAFETY_POLICY_MAX_SPEND_CAP_EXCEEDED'
  | 'SAFETY_POLICY_RESERVE_TOO_LOW'
  | 'REQUESTED_ACTIONS_INVALID'
  | 'CLEANUP_REQUESTED'
  | 'SWEEP_REQUESTED'
  | 'PROXY_CLUSTER_NOT_DEVNET'
  | 'TARGET_POOL_TYPE_NOT_CUSTOMIZABLE_PROXY'
  | 'TARGET_STANDARD_CLAIM_FORBIDDEN'
  | 'PROJECT_WALLET_INVALID'
  | 'PROJECT_WALLET_POLICY_MISMATCH'
  | 'DISPOSABLE_TOKEN_LIFECYCLE_INVALID'
  | 'LIQUIDITY_LEG_COUNT_INVALID'
  | 'LIQUIDITY_LEG_ROLE_INVALID'
  | 'DUPLICATE_LIQUIDITY_LEG_ROLE'
  | 'LIQUIDITY_LEG_MINT_INVALID'
  | 'DISPOSABLE_TOKEN_MINT_CANNOT_BE_WRAPPED_SOL'
  | 'WRAPPED_SOL_MINT_REQUIRED'
  | 'LIQUIDITY_LEG_AMOUNTS_MUST_BE_BIGINT'
  | 'LIQUIDITY_LEG_AMOUNT_NOT_POSITIVE'
  | 'SOL_LIQUIDITY_CAP_MISMATCH'
  | 'LAUNCH_SHAPE_MUST_BE_SPOT'
  | 'LAUNCH_FUNDED_BIN_COUNT_MUST_BE_69'
  | 'LAUNCH_SOL_LIQUIDITY_CAP_MISMATCH'
  | 'LAUNCH_TOKEN_AMOUNT_INVALID'
  | 'LAUNCH_TOKEN_AMOUNT_TARGET_MISMATCH'
  | 'TOKEN_LEG_AMOUNT_MISMATCH'
  | 'REVIEWED_OPENING_PRICE_INVALID'
  | 'REVIEWED_OPENING_PRICE_TARGET_MISMATCH'
  | 'REVIEWED_ACTIVE_BIN_INVALID'
  | 'REVIEWED_ACTIVE_BIN_TARGET_MISMATCH'
  | 'LAUNCH_REVIEWED_PRICE_MISMATCH'
  | 'LAUNCH_REVIEWED_ACTIVE_BIN_MISMATCH'
  | 'LAUNCH_PLAN_INVALID'
  | 'POSITION_ACCOUNT_WIDTH_MISMATCH'
  | 'FUNDED_RANGE_MISMATCH';

export type CappedInitialLiquidityProxyPlanBlocker = {
  code: CappedInitialLiquidityProxyPlanBlockerCode;
  message: string;
};

export type CappedInitialLiquidityProxyRunBlueprint = {
  schemaVersion: 1;
  status: 'UNSIGNED_PROXY_BLUEPRINT';
  executionAuthorization: 'NOT_GRANTED';
  runId: string;
  cluster: 'devnet';
  pool: {
    type: 'DEVNET_CUSTOMIZABLE_PROXY';
    targetPoolType: 'CUSTOMIZABLE_PROXY';
    productionStandardClaim: false;
    orientation: {
      tokenX: 'DISPOSABLE_TEST_TOKEN';
      tokenY: 'WRAPPED_SOL';
      priceUnit: 'SOL_PER_DISPOSABLE_TEST_TOKEN';
    };
  };
  allowlistedAddresses: {
    projectWalletAddress: string;
    disposableTokenMint: string;
    wrappedSolMint: string;
  };
  budget: {
    liquidityLamports: bigint;
    maxSpendLamports: bigint;
    minimumReserveLamports: bigint;
    plannedDebitLamports: bigint;
    projectedRemainingLamports: bigint;
  };
  position: {
    accountWidth: 70;
    lowerBinId: number;
    upperBinId: number;
    fundedBinCount: 69;
    fundedLowerBinId: number;
    fundedUpperBinId: number;
    distributionShape: 'SPOT';
  };
  liquidity: {
    disposableTokenAtomicAmount: bigint;
    wrappedSolLamports: bigint;
  };
  reviewedOpening: {
    intendedPriceSolPerToken: number;
    expectedActiveBinId: number;
    plannedIntendedPriceSolPerToken: number;
    plannedRepresentedPriceSolPerToken: number;
    plannedActiveBinId: number;
    intendedPriceDeviationBps: number;
  };
  launchPlan: InitialLiquidityLaunchPlan;
  actionSequence: readonly [
    {
      sequence: 1;
      action: 'CREATE_POOL';
      idempotencyKey: string;
    },
    {
      sequence: 2;
      action: 'OPEN_POSITION';
      idempotencyKey: string;
    },
  ];
  prohibitedActions: readonly [
    'COMPOUND',
    'REBALANCE',
    'FEE_SETTLEMENT',
    'REMOVE_LIQUIDITY',
    'EXIT',
    'WITHDRAW',
    'CLOSE_POSITION',
    'SWEEP',
  ];
};

export type CappedInitialLiquidityProxyPlanReport = {
  status: 'READY' | 'BLOCKED';
  blockers: readonly CappedInitialLiquidityProxyPlanBlocker[];
  blueprint: CappedInitialLiquidityProxyRunBlueprint | null;
};

const prohibitedActions = Object.freeze([
  'COMPOUND',
  'REBALANCE',
  'FEE_SETTLEMENT',
  'REMOVE_LIQUIDITY',
  'EXIT',
  'WITHDRAW',
  'CLOSE_POSITION',
  'SWEEP',
] as const);

function hasExactActionSequence(actions: readonly string[]): boolean {
  return actions.length === CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS.length &&
    actions.every((action, index) => action === CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS[index]);
}

function isValidPublicKey(value: string): boolean {
  try {
    new PublicKey(value);
    return true;
  } catch {
    return false;
  }
}

function isPositiveBigint(value: unknown): value is bigint {
  return typeof value === 'bigint' && value > 0n;
}

function priceDeviationBps(expected: number, actual: number): number | null {
  if (
    !Number.isFinite(expected) ||
    !Number.isFinite(actual) ||
    expected <= 0 ||
    actual <= 0
  ) {
    return null;
  }
  return Math.abs(actual / expected - 1) * 10_000;
}

function atomicTokenAmountFromLaunch(launch: LaunchPlanInput): bigint | null {
  if (
    !Number.isInteger(launch.tokenDecimals) ||
    launch.tokenDecimals < 0 ||
    launch.tokenDecimals > 18 ||
    !Number.isFinite(launch.tokenAmount) ||
    launch.tokenAmount <= 0
  ) {
    return null;
  }
  try {
    const atomic = new Decimal(launch.tokenAmount.toString())
      .mul(new Decimal(10).pow(launch.tokenDecimals));
    if (!atomic.isInteger() || atomic.lte(0)) return null;
    return BigInt(atomic.toFixed(0));
  } catch {
    return null;
  }
}

/**
 * Converts a vetted safety report plus deterministic launch inputs into an
 * unsigned blueprint. The return value deliberately contains no transaction,
 * signer, external destination, or authorization to execute.
 */
export function buildCappedInitialLiquidityProxyPlan(
  input: CappedInitialLiquidityProxyPlanInput,
): CappedInitialLiquidityProxyPlanReport {
  const blockers: CappedInitialLiquidityProxyPlanBlocker[] = [];
  const block = (code: CappedInitialLiquidityProxyPlanBlockerCode, message: string) => {
    blockers.push({ code, message });
  };
  const safety = input.safetyReport;

  if (safety.status !== 'ALLOWED') {
    block('SAFETY_POLICY_NOT_ALLOWED', 'The capped Devnet safety policy did not allow this run.');
  }
  if (safety.blockers.length > 0) {
    block('SAFETY_POLICY_BLOCKERS_PRESENT', 'The supplied safety policy report still has blockers.');
  }
  if (!safety.isDevnet) {
    block('SAFETY_POLICY_NOT_DEVNET', 'The supplied safety policy report is not verified for Devnet.');
  }
  if (!safety.walletBindingMatches) {
    block('SAFETY_POLICY_WALLET_UNBOUND', 'The supplied safety report does not bind one expected wallet.');
  }
  if (!safety.state.runIdIsFresh || !safety.state.isClean) {
    block('SAFETY_POLICY_NOT_FRESH_OR_CLEAN', 'The supplied safety report is not both fresh and clean.');
  }
  if (!hasExactActionSequence(safety.actions)) {
    block('SAFETY_POLICY_ACTIONS_INVALID', 'The safety report must permit only CREATE_POOL then OPEN_POSITION.');
  }
  if (safety.sweepRequested) {
    block('SAFETY_POLICY_SWEEP_REQUESTED', 'A safety report requesting a sweep can never become a proxy run.');
  }

  const policyBudget = safety.budget;
  const policyBudgetValues = [
    policyBudget.walletBalanceLamports,
    policyBudget.maxSpendLamports,
    policyBudget.liquidityLamports,
    policyBudget.overheadLamports,
    policyBudget.minimumReserveLamports,
    policyBudget.totalPlannedDebitLamports,
    policyBudget.availableAfterReserveLamports,
    policyBudget.projectedRemainingLamports,
  ];
  if (!policyBudgetValues.every((value) => typeof value === 'bigint' && value >= 0n)) {
    block('SAFETY_POLICY_BUDGET_INVALID', 'Safety-policy lamport values must be non-negative bigint values.');
  } else {
    const expectedDebit = policyBudget.liquidityLamports + policyBudget.overheadLamports;
    const expectedAvailableAfterReserve =
      policyBudget.walletBalanceLamports - policyBudget.minimumReserveLamports;
    const expectedProjectedRemaining =
      policyBudget.walletBalanceLamports - policyBudget.totalPlannedDebitLamports;
    const expectedRetainsMinimumReserve =
      policyBudget.walletBalanceLamports >= policyBudget.minimumReserveLamports &&
      policyBudget.totalPlannedDebitLamports <= expectedAvailableAfterReserve;
    if (
      policyBudget.walletBalanceLamports <= 0n ||
      policyBudget.maxSpendLamports <= 0n ||
      policyBudget.liquidityLamports <= 0n ||
      policyBudget.overheadLamports <= 0n ||
      policyBudget.minimumReserveLamports <= 0n ||
      policyBudget.totalPlannedDebitLamports !== expectedDebit ||
      policyBudget.totalPlannedDebitLamports > policyBudget.maxSpendLamports ||
      policyBudget.availableAfterReserveLamports !== expectedAvailableAfterReserve ||
      policyBudget.projectedRemainingLamports !== expectedProjectedRemaining ||
      policyBudget.retainsMinimumReserve !== expectedRetainsMinimumReserve ||
      !policyBudget.retainsMinimumReserve
    ) {
      block('SAFETY_POLICY_BUDGET_INVALID', 'Safety-policy budget arithmetic or reserve retention is invalid.');
    }
    if (policyBudget.liquidityLamports !== CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS) {
      block(
        'SAFETY_POLICY_LIQUIDITY_CAP_MISMATCH',
        'The Devnet proxy liquidity leg must be exactly 2.0 SOL in lamports.',
      );
    }
    if (policyBudget.maxSpendLamports > CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_SPEND_LAMPORTS) {
      block(
        'SAFETY_POLICY_MAX_SPEND_CAP_EXCEEDED',
        'The Devnet proxy max spend exceeds its reviewed 2.4 SOL all-in ceiling.',
      );
    }
    if (policyBudget.minimumReserveLamports < CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS) {
      block(
        'SAFETY_POLICY_RESERVE_TOO_LOW',
        'The Devnet proxy must preserve at least its reviewed 2.5 SOL native reserve.',
      );
    }
  }

  if (!hasExactActionSequence(input.requestedActions)) {
    block('REQUESTED_ACTIONS_INVALID', 'Requested actions must be exactly CREATE_POOL then OPEN_POSITION.');
  }
  if (input.cleanupRequested) {
    block('CLEANUP_REQUESTED', 'Cleanup is outside this proxy run and requires a separate approval.');
  }
  if (input.sweepRequested) {
    block('SWEEP_REQUESTED', 'Sweep requests are forbidden for this proxy run.');
  }

  const reviewedPriceDeviation = priceDeviationBps(
    CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
    input.reviewedOpening.intendedPriceSolPerToken,
  );
  if (reviewedPriceDeviation === null) {
    block('REVIEWED_OPENING_PRICE_INVALID', 'The reviewed opening price must be a finite positive SOL-per-token value.');
  } else if (reviewedPriceDeviation > CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_PRICE_DEVIATION_BPS) {
    block(
      'REVIEWED_OPENING_PRICE_TARGET_MISMATCH',
      'The requested reviewed price does not match the fixed reviewed proxy price.',
    );
  }
  if (!Number.isSafeInteger(input.reviewedOpening.expectedActiveBinId)) {
    block('REVIEWED_ACTIVE_BIN_INVALID', 'The reviewed active bin must be a safe integer.');
  } else if (input.reviewedOpening.expectedActiveBinId !== CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID) {
    block(
      'REVIEWED_ACTIVE_BIN_TARGET_MISMATCH',
      'The requested reviewed active bin does not match the fixed reviewed proxy bin.',
    );
  }

  const proxyWallet = input.proxy.projectWalletAddress.trim();
  if (!isValidPublicKey(proxyWallet)) {
    block('PROJECT_WALLET_INVALID', 'The proxy project wallet must be a valid Solana public address.');
  } else if (proxyWallet !== safety.actualWalletAddress || proxyWallet !== safety.expectedWalletAddress) {
    block('PROJECT_WALLET_POLICY_MISMATCH', 'The proxy project wallet must match both policy wallet addresses.');
  }
  if (input.proxy.cluster !== 'devnet') {
    block('PROXY_CLUSTER_NOT_DEVNET', 'This unsigned proxy blueprint is Devnet-only.');
  }
  if (input.proxy.targetPoolType !== 'CUSTOMIZABLE_PROXY') {
    block(
      'TARGET_POOL_TYPE_NOT_CUSTOMIZABLE_PROXY',
      'The proxy target must be CUSTOMIZABLE_PROXY, never a Standard pool.',
    );
  }
  if (input.proxy.claimsProductionStandard) {
    block(
      'TARGET_STANDARD_CLAIM_FORBIDDEN',
      'A Devnet customizable-pool proxy must not claim to be a production Standard pool.',
    );
  }
  if (input.proxy.disposableTokenLifecycle !== 'CREATE_FRESH_IN_RUN') {
    block(
      'DISPOSABLE_TOKEN_LIFECYCLE_INVALID',
      'The proxy requires a disposable test-token mint created fresh for this run.',
    );
  }

  const legs = input.proxy.legs;
  if (legs.length !== 2) {
    block('LIQUIDITY_LEG_COUNT_INVALID', 'The proxy must have exactly two liquidity legs.');
  }
  const legsByRole = new Map<string, CappedInitialLiquidityProxyLiquidityLeg>();
  for (const leg of legs) {
    if (leg.role !== 'DISPOSABLE_TEST_TOKEN' && leg.role !== 'WRAPPED_SOL') {
      block('LIQUIDITY_LEG_ROLE_INVALID', 'Each liquidity leg must be disposable token or wrapped SOL.');
      continue;
    }
    if (legsByRole.has(leg.role)) {
      block('DUPLICATE_LIQUIDITY_LEG_ROLE', `The ${leg.role} liquidity leg was declared more than once.`);
      continue;
    }
    legsByRole.set(leg.role, leg);
  }
  const tokenLeg = legsByRole.get('DISPOSABLE_TEST_TOKEN');
  const wrappedSolLeg = legsByRole.get('WRAPPED_SOL');
  if (!tokenLeg || !wrappedSolLeg) {
    block('LIQUIDITY_LEG_ROLE_INVALID', 'Both the disposable-token and wrapped-SOL legs are required.');
  }
  for (const leg of [tokenLeg, wrappedSolLeg]) {
    if (!leg) continue;
    if (!isValidPublicKey(leg.mint.trim())) {
      block('LIQUIDITY_LEG_MINT_INVALID', `The ${leg.role} mint must be a valid Solana public address.`);
    }
    if (typeof leg.amountAtomic !== 'bigint') {
      block('LIQUIDITY_LEG_AMOUNTS_MUST_BE_BIGINT', `${leg.role} amount must be an atomic bigint.`);
    } else if (!isPositiveBigint(leg.amountAtomic)) {
      block('LIQUIDITY_LEG_AMOUNT_NOT_POSITIVE', `${leg.role} amount must be greater than zero.`);
    }
  }
  if (tokenLeg?.mint.trim() === NATIVE_MINT.toBase58()) {
    block(
      'DISPOSABLE_TOKEN_MINT_CANNOT_BE_WRAPPED_SOL',
      'The disposable test token mint must be different from wrapped SOL.',
    );
  }
  if (wrappedSolLeg && wrappedSolLeg.mint.trim() !== NATIVE_MINT.toBase58()) {
    block('WRAPPED_SOL_MINT_REQUIRED', 'The SOL leg must use the canonical wrapped-SOL NATIVE_MINT.');
  }
  if (tokenLeg && wrappedSolLeg && tokenLeg.mint.trim() === wrappedSolLeg.mint.trim()) {
    block('DISPOSABLE_TOKEN_MINT_CANNOT_BE_WRAPPED_SOL', 'The two proxy liquidity legs must use different mints.');
  }
  if (
    wrappedSolLeg &&
    typeof wrappedSolLeg.amountAtomic === 'bigint' &&
    wrappedSolLeg.amountAtomic !== CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS
  ) {
    block('SOL_LIQUIDITY_CAP_MISMATCH', 'The wrapped-SOL proxy leg must be exactly 2.0 SOL in lamports.');
  }

  if (input.launch.distributionShape !== 'SPOT') {
    block('LAUNCH_SHAPE_MUST_BE_SPOT', 'The fixed proxy recipe must use the Spot distribution shape.');
  }
  if (input.launch.totalBins !== CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS) {
    block('LAUNCH_FUNDED_BIN_COUNT_MUST_BE_69', 'The fixed proxy recipe must fund exactly 69 bins.');
  }
  if (input.launch.solAmount !== Number(CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS) / 1_000_000_000) {
    block('LAUNCH_SOL_LIQUIDITY_CAP_MISMATCH', 'The reviewed launch input must use exactly 2.0 SOL.');
  }
  const expectedTokenAtomicAmount = atomicTokenAmountFromLaunch(input.launch);
  if (expectedTokenAtomicAmount === null) {
    block(
      'LAUNCH_TOKEN_AMOUNT_INVALID',
      'The launch token amount must be positive and exactly representable in its token decimals.',
    );
  } else {
    if (expectedTokenAtomicAmount !== CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT) {
      block(
        'LAUNCH_TOKEN_AMOUNT_TARGET_MISMATCH',
        'The proxy launch must use the fixed 151,515.151515-token leg that preserves the reviewed opening price.',
      );
    }
    if (tokenLeg && typeof tokenLeg.amountAtomic === 'bigint' && tokenLeg.amountAtomic !== expectedTokenAtomicAmount) {
      block('TOKEN_LEG_AMOUNT_MISMATCH', 'The disposable-token leg does not match the reviewed launch amount.');
    }
  }

  let launchPlan: InitialLiquidityLaunchPlan | null = null;
  try {
    launchPlan = planInitialLiquidity(input.launch);
  } catch {
    block('LAUNCH_PLAN_INVALID', 'The reviewed launch inputs could not create a deterministic launch plan.');
  }
  if (launchPlan) {
    const plannedPriceDeviation = priceDeviationBps(
      input.reviewedOpening.intendedPriceSolPerToken,
      launchPlan.price.intendedPriceSolPerToken,
    );
    if (
      plannedPriceDeviation === null ||
      plannedPriceDeviation > CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_PRICE_DEVIATION_BPS
    ) {
      block(
        'LAUNCH_REVIEWED_PRICE_MISMATCH',
        'The scaled launch legs do not preserve the reviewed opening price.',
      );
    }
    if (launchPlan.price.activeBinId !== input.reviewedOpening.expectedActiveBinId) {
      block(
        'LAUNCH_REVIEWED_ACTIVE_BIN_MISMATCH',
        'The scaled launch plan does not preserve the reviewed active bin.',
      );
    }
    const position = launchPlan.positionAccount;
    if (
      position.width !== CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH ||
      position.upperBinId - position.lowerBinId + 1 !== CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH
    ) {
      block('POSITION_ACCOUNT_WIDTH_MISMATCH', 'The proxy must use one exact 70-bin position account.');
    }
    const funded = launchPlan.fundedRange;
    let expectedFundedRange: ReturnType<typeof centeredFundedRange> | null = null;
    try {
      expectedFundedRange = centeredFundedRange(
        launchPlan.price.activeBinId,
        CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS,
      );
    } catch {
      block('FUNDED_RANGE_MISMATCH', 'The generated funded range is not a valid centered 69-bin range.');
    }
    if (
      launchPlan.distributionShape !== 'SPOT' ||
      funded.totalBins !== CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS ||
      funded.upperBinId - funded.lowerBinId + 1 !== CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS ||
      funded.lowerBinId < position.lowerBinId ||
      funded.upperBinId > position.upperBinId ||
      (expectedFundedRange !== null && (
        funded.lowerBinId !== expectedFundedRange.lowerBinId ||
        funded.upperBinId !== expectedFundedRange.upperBinId
      ))
    ) {
      block('FUNDED_RANGE_MISMATCH', 'The proxy must fund the centered 69-bin Spot range inside its 70-bin account.');
    }
    if (launchPlan.deposit.positionSolAmount !== 2) {
      block('LAUNCH_SOL_LIQUIDITY_CAP_MISMATCH', 'The generated launch plan does not retain the exact 2.0 SOL leg.');
    }
  }

  if (blockers.length > 0 || !launchPlan || !tokenLeg || !wrappedSolLeg) {
    return { status: 'BLOCKED', blockers, blueprint: null };
  }

  const budget = safety.budget;
  const blueprint: CappedInitialLiquidityProxyRunBlueprint = {
    schemaVersion: 1,
    status: 'UNSIGNED_PROXY_BLUEPRINT',
    executionAuthorization: 'NOT_GRANTED',
    runId: safety.runId,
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
      projectWalletAddress: proxyWallet,
      disposableTokenMint: tokenLeg.mint.trim(),
      wrappedSolMint: wrappedSolLeg.mint.trim(),
    },
    budget: {
      liquidityLamports: CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS,
      maxSpendLamports: budget.maxSpendLamports,
      minimumReserveLamports: budget.minimumReserveLamports,
      plannedDebitLamports: budget.totalPlannedDebitLamports,
      projectedRemainingLamports: budget.projectedRemainingLamports,
    },
    position: {
      accountWidth: CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH,
      lowerBinId: launchPlan.positionAccount.lowerBinId,
      upperBinId: launchPlan.positionAccount.upperBinId,
      fundedBinCount: CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS,
      fundedLowerBinId: launchPlan.fundedRange.lowerBinId,
      fundedUpperBinId: launchPlan.fundedRange.upperBinId,
      distributionShape: 'SPOT',
    },
    liquidity: {
      disposableTokenAtomicAmount: tokenLeg.amountAtomic,
      wrappedSolLamports: wrappedSolLeg.amountAtomic,
    },
    reviewedOpening: {
      intendedPriceSolPerToken: input.reviewedOpening.intendedPriceSolPerToken,
      expectedActiveBinId: input.reviewedOpening.expectedActiveBinId,
      plannedIntendedPriceSolPerToken: launchPlan.price.intendedPriceSolPerToken,
      plannedRepresentedPriceSolPerToken: launchPlan.price.representedPriceSolPerToken,
      plannedActiveBinId: launchPlan.price.activeBinId,
      intendedPriceDeviationBps: priceDeviationBps(
        input.reviewedOpening.intendedPriceSolPerToken,
        launchPlan.price.intendedPriceSolPerToken,
      ) ?? Number.NaN,
    },
    launchPlan,
    actionSequence: [
      {
        sequence: 1,
        action: 'CREATE_POOL',
        idempotencyKey: `${safety.runId}:create-pool`,
      },
      {
        sequence: 2,
        action: 'OPEN_POSITION',
        idempotencyKey: `${safety.runId}:open-position`,
      },
    ],
    prohibitedActions,
  };
  return { status: 'READY', blockers, blueprint };
}
