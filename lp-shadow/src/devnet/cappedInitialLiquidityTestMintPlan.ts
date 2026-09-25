/**
 * Offline-only plan for the disposable SPL legacy token used by the capped
 * Devnet initial-liquidity proxy.  This creates neither an account nor a
 * token: it only derives the addresses and exact amounts a separately
 * authorized runner would have to re-check immediately before use.
 *
 * Deliberately absent from this module: signer, wallet, RPC, transaction,
 * database, filesystem, KMS, send, and faucet dependencies.
 */

import { createHash } from 'node:crypto';
import {
  getAssociatedTokenAddressSync,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import Decimal from 'decimal.js';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH,
  CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
  CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS,
  type CappedInitialLiquidityProxyRunBlueprint,
} from './cappedInitialLiquidityProxyPlan.js';

/** SPL legacy is intentional: this disposable test mint is not Token-2022. */
export const CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID = TOKEN_PROGRAM_ID.toBase58();
export const CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS = 6 as const;
export const CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH = 32 as const;
export const CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_PREFIX = 'lpbot-dv1-' as const;

const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const REQUIRED_PROHIBITED_ACTIONS = Object.freeze([
  'COMPOUND',
  'REBALANCE',
  'FEE_SETTLEMENT',
  'REMOVE_LIQUIDITY',
  'EXIT',
  'WITHDRAW',
  'CLOSE_POSITION',
  'SWEEP',
] as const);

const ALLOWED_SETUP_ACTIONS = Object.freeze([
  'CREATE_MINT_ACCOUNT_WITH_SEED',
  'INITIALIZE_SPL_LEGACY_MINT',
  'CREATE_PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
  'MINT_EXACT_SUPPLY_TO_PROJECT_ATA',
] as const);

export type CappedInitialLiquidityTestMintSetupAction =
  (typeof ALLOWED_SETUP_ACTIONS)[number];

export type CappedInitialLiquidityTestMintPlanBlockerCode =
  | 'BLUEPRINT_SCHEMA_INVALID'
  | 'BLUEPRINT_NOT_UNSIGNED'
  | 'BLUEPRINT_EXECUTION_AUTHORIZATION_INVALID'
  | 'BLUEPRINT_CLUSTER_NOT_DEVNET'
  | 'BLUEPRINT_POOL_NOT_CUSTOMIZABLE_PROXY'
  | 'BLUEPRINT_STANDARD_CLAIM_FORBIDDEN'
  | 'PROJECT_WALLET_INVALID'
  | 'PROJECT_WALLET_NATIVE_MINT_FORBIDDEN'
  | 'RUN_ID_INVALID'
  | 'RUN_ID_CURRENT_FORBIDDEN'
  | 'INITIAL_ACTION_SEQUENCE_INVALID'
  | 'INITIAL_ACTION_IDEMPOTENCY_INVALID'
  | 'CLEANUP_GUARDS_INVALID'
  | 'CLEANUP_REQUEST_FORBIDDEN'
  | 'EXTERNAL_DESTINATION_FORBIDDEN'
  | 'WRAPPED_SOL_MINT_INVALID'
  | 'WRAPPED_SOL_LIQUIDITY_INVALID'
  | 'POSITION_SHAPE_INVALID'
  | 'TOKEN_DECIMALS_INVALID'
  | 'TOKEN_SUPPLY_INVALID'
  | 'TOKEN_SUPPLY_MISMATCH'
  | 'DISPOSABLE_MINT_INVALID'
  | 'DISPOSABLE_MINT_NATIVE_FORBIDDEN'
  | 'DISPOSABLE_MINT_DERIVATION_MISMATCH'
  | 'MINT_SEED_INVALID';

export type CappedInitialLiquidityTestMintPlanBlocker = {
  code: CappedInitialLiquidityTestMintPlanBlockerCode;
  message: string;
};

export type CappedInitialLiquidityTestMintManifestSetupRecord = {
  /** A standalone serializable record for a future immutable manifest. */
  schemaVersion: 1;
  kind: 'CAPPED_DEVNET_DISPOSABLE_TEST_MINT_SETUP';
  executionAuthorization: 'NOT_GRANTED';
  cluster: 'devnet';
  runId: string;
  projectWalletAddress: string;
  splTokenProgram: {
    family: 'SPL_LEGACY';
    programId: string;
  };
  mint: {
    address: string;
    derivation: 'CREATE_WITH_SEED';
    baseProjectWalletAddress: string;
    seed: string;
    seedMaxLength: 32;
    decimals: 6;
    /** Decimal string so JSON serialization cannot lose atomic precision. */
    supplyAtomic: string;
    runnerMustVerifyAddressIsUnallocated: true;
  };
  projectTokenAta: {
    address: string;
    owner: string;
    mint: string;
    tokenProgramId: string;
    derivation: 'ASSOCIATED_TOKEN_ACCOUNT';
  };
  initialMintDestination: {
    kind: 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT';
    address: string;
    owner: string;
    externalDestinationAllowed: false;
  };
  cleanup: {
    requested: false;
    executionAuthorization: 'NOT_GRANTED';
  };
};

export type CappedInitialLiquidityTestMintSetupPlan = {
  schemaVersion: 1;
  status: 'UNSIGNED_TEST_MINT_SETUP_PLAN';
  executionAuthorization: 'NOT_GRANTED';
  cluster: 'devnet';
  runId: string;
  projectWalletAddress: string;
  mint: {
    address: string;
    derivation: 'CREATE_WITH_SEED';
    baseProjectWalletAddress: string;
    seed: string;
    seedMaxLength: 32;
    tokenProgram: 'SPL_LEGACY';
    tokenProgramId: string;
    decimals: 6;
    supplyAtomic: bigint;
    mintAuthority: 'PROJECT_WALLET';
    freezeAuthority: null;
    runnerMustVerifyAddressIsUnallocated: true;
  };
  projectTokenAta: {
    address: string;
    owner: string;
    mint: string;
    tokenProgramId: string;
    derivation: 'ASSOCIATED_TOKEN_ACCOUNT';
  };
  initialMintDestination: {
    kind: 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT';
    address: string;
    owner: string;
    externalDestinationAllowed: false;
  };
  allowedSetupActions: readonly CappedInitialLiquidityTestMintSetupAction[];
  cleanup: {
    requested: false;
    executionAuthorization: 'NOT_GRANTED';
  };
  manifestSetupRecord: CappedInitialLiquidityTestMintManifestSetupRecord;
};

export type CappedInitialLiquidityTestMintPlanReport = {
  status: 'READY' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  blockers: readonly CappedInitialLiquidityTestMintPlanBlocker[];
  plan: CappedInitialLiquidityTestMintSetupPlan | null;
};

function isValidPublicKey(value: string): boolean {
  try {
    new PublicKey(value);
    return true;
  } catch {
    return false;
  }
}

function validatedDerivationInputs(
  projectWalletAddress: string,
  runId: string,
): { wallet: PublicKey; runId: string } {
  const wallet = new PublicKey(projectWalletAddress.trim());
  if (wallet.equals(NATIVE_MINT)) {
    throw new Error('The project wallet cannot be the wrapped-SOL mint.');
  }
  const normalizedRunId = runId.trim();
  if (!RUN_ID_PATTERN.test(normalizedRunId)) {
    throw new Error('Run ID must be 3-64 letters, digits, underscores, or hyphens.');
  }
  if (normalizedRunId.toLowerCase() === 'current') {
    throw new Error('Run ID "current" is forbidden for a disposable test mint.');
  }
  return { wallet, runId: normalizedRunId };
}

function isExactActionSequence(actions: readonly unknown[]): boolean {
  return actions.length === CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS.length &&
    actions.every((action, index) => action === CAPPED_INITIAL_LIQUIDITY_PROXY_ACTIONS[index]);
}

function isExactPositionShape(blueprint: CappedInitialLiquidityProxyRunBlueprint): boolean {
  const position = blueprint.position;
  const launchPlan = blueprint.launchPlan;
  return position.accountWidth === CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH &&
    position.fundedBinCount === CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS &&
    position.distributionShape === 'SPOT' &&
    position.upperBinId - position.lowerBinId + 1 === CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH &&
    position.fundedUpperBinId - position.fundedLowerBinId + 1 ===
      CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS &&
    position.fundedLowerBinId >= position.lowerBinId &&
    position.fundedUpperBinId <= position.upperBinId &&
    launchPlan.distributionShape === 'SPOT' &&
    launchPlan.positionAccount.width === CAPPED_INITIAL_LIQUIDITY_PROXY_ACCOUNT_WIDTH &&
    launchPlan.fundedRange.totalBins === CAPPED_INITIAL_LIQUIDITY_PROXY_FUNDED_BINS;
}

function atomicTokenAmountFromLaunch(blueprint: CappedInitialLiquidityProxyRunBlueprint): bigint | null {
  const amount = blueprint.launchPlan.deposit.tokenAmount;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  try {
    const atomic = new Decimal(amount.toString()).mul(
      new Decimal(10).pow(CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS),
    );
    if (!atomic.isInteger() || atomic.lte(0)) return null;
    return BigInt(atomic.toFixed(0));
  } catch {
    return null;
  }
}

function readUnsafeDirectRequests(
  blueprint: CappedInitialLiquidityProxyRunBlueprint,
): ReadonlySet<'CLEANUP_REQUEST_FORBIDDEN' | 'EXTERNAL_DESTINATION_FORBIDDEN'> {
  // Runtime callers can attach fields that the TypeScript blueprint type does
  // not expose. Reject them rather than silently ignoring a destination or
  // cleanup request. Only direct fields are considered; the reviewed
  // launch-plan policy intentionally contains historical policy labels.
  const raw = blueprint as unknown as Record<string, unknown>;
  const cleanupFields = [
    'cleanupRequested',
    'sweepRequested',
    'withdrawRequested',
    'rebalanceRequested',
    'exitRequested',
  ];
  const requests = new Set<'CLEANUP_REQUEST_FORBIDDEN' | 'EXTERNAL_DESTINATION_FORBIDDEN'>();
  if (cleanupFields.some((field) => raw[field] === true)) {
    requests.add('CLEANUP_REQUEST_FORBIDDEN');
  }
  const destinationFields = [
    'externalDestinationAddress',
    'destinationAddress',
    'recipientAddress',
    'beneficiaryAddress',
    'founderWithdrawalAddress',
  ];
  if (destinationFields.some((field) => raw[field] !== undefined && raw[field] !== null)) {
    requests.add('EXTERNAL_DESTINATION_FORBIDDEN');
  }
  return requests;
}

/**
 * Produces a stable ASCII seed of exactly 32 characters. The wallet and run
 * ID are domain-separated before hashing, so unrelated uses of create-with-
 * seed cannot accidentally share this namespace.
 */
export function deriveCappedInitialLiquidityTestMintSeed(
  projectWalletAddress: string,
  runId: string,
): string {
  const inputs = validatedDerivationInputs(projectWalletAddress, runId);
  const hashCharacters =
    CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH -
    CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_PREFIX.length;
  const digest = createHash('sha256')
    .update('lp-shadow:devnet-disposable-test-mint:v1\u0000')
    .update(inputs.wallet.toBase58())
    .update('\u0000')
    .update(inputs.runId)
    .digest('hex');
  const seed = `${CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_PREFIX}${digest.slice(0, hashCharacters)}`;
  if (seed.length !== CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH) {
    throw new Error('Capped Devnet test-mint seed did not have the required fixed length.');
  }
  return seed;
}

/** Pure cryptographic address derivation; it does not read or mutate a chain. */
export async function deriveCappedInitialLiquidityTestMintAddress(
  projectWalletAddress: string,
  runId: string,
): Promise<string> {
  const inputs = validatedDerivationInputs(projectWalletAddress, runId);
  const seed = deriveCappedInitialLiquidityTestMintSeed(inputs.wallet.toBase58(), inputs.runId);
  const mint = await PublicKey.createWithSeed(inputs.wallet, seed, TOKEN_PROGRAM_ID);
  return mint.toBase58();
}

/**
 * Validates an already-vetted unsigned proxy blueprint and returns the exact
 * disposable mint setup record. This remains preparation only: a future
 * runner needs separate authorization and fresh on-chain checks.
 */
export async function buildCappedInitialLiquidityTestMintSetupPlan(
  blueprint: CappedInitialLiquidityProxyRunBlueprint,
): Promise<CappedInitialLiquidityTestMintPlanReport> {
  const blockers: CappedInitialLiquidityTestMintPlanBlocker[] = [];
  const block = (code: CappedInitialLiquidityTestMintPlanBlockerCode, message: string) => {
    blockers.push({ code, message });
  };

  if (blueprint.schemaVersion !== 1) {
    block('BLUEPRINT_SCHEMA_INVALID', 'The proxy blueprint schema version must be exactly 1.');
  }
  if (blueprint.status !== 'UNSIGNED_PROXY_BLUEPRINT') {
    block('BLUEPRINT_NOT_UNSIGNED', 'Only an unsigned proxy blueprint can prepare a test-mint setup.');
  }
  if (blueprint.executionAuthorization !== 'NOT_GRANTED') {
    block(
      'BLUEPRINT_EXECUTION_AUTHORIZATION_INVALID',
      'A test-mint setup can only be derived from a blueprint with no execution authorization.',
    );
  }
  if (blueprint.cluster !== 'devnet') {
    block('BLUEPRINT_CLUSTER_NOT_DEVNET', 'The disposable test mint is limited to Devnet.');
  }
  if (
    blueprint.pool.type !== 'DEVNET_CUSTOMIZABLE_PROXY' ||
    blueprint.pool.targetPoolType !== 'CUSTOMIZABLE_PROXY'
  ) {
    block(
      'BLUEPRINT_POOL_NOT_CUSTOMIZABLE_PROXY',
      'The test-mint setup requires the reviewed Devnet customizable-pool proxy.',
    );
  }
  if (blueprint.pool.productionStandardClaim) {
    block(
      'BLUEPRINT_STANDARD_CLAIM_FORBIDDEN',
      'A Devnet customizable proxy must not claim to be a production Standard pool.',
    );
  }

  const projectWalletAddress = blueprint.allowlistedAddresses.projectWalletAddress.trim();
  if (!isValidPublicKey(projectWalletAddress)) {
    block('PROJECT_WALLET_INVALID', 'The proxy blueprint project wallet must be a valid Solana public key.');
  }
  if (projectWalletAddress === NATIVE_MINT.toBase58()) {
    block('PROJECT_WALLET_NATIVE_MINT_FORBIDDEN', 'The project wallet cannot be the wrapped-SOL mint.');
  }

  const runId = blueprint.runId.trim();
  if (!RUN_ID_PATTERN.test(runId)) {
    block('RUN_ID_INVALID', 'Run ID must be 3-64 letters, digits, underscores, or hyphens.');
  }
  if (runId.toLowerCase() === 'current') {
    block('RUN_ID_CURRENT_FORBIDDEN', 'Run ID "current" is forbidden for a disposable test mint.');
  }

  const actionSequence = blueprint.actionSequence;
  if (!isExactActionSequence(actionSequence.map((item) => item.action))) {
    block('INITIAL_ACTION_SEQUENCE_INVALID', 'Only CREATE_POOL followed by OPEN_POSITION is allowed.');
  }
  if (
    actionSequence[0].sequence !== 1 ||
    actionSequence[1].sequence !== 2 ||
    actionSequence[0].idempotencyKey !== `${runId}:create-pool` ||
    actionSequence[1].idempotencyKey !== `${runId}:open-position`
  ) {
    block('INITIAL_ACTION_IDEMPOTENCY_INVALID', 'The proxy action sequence must bind to this exact fresh run ID.');
  }
  const prohibitedActions = new Set(blueprint.prohibitedActions);
  if (!REQUIRED_PROHIBITED_ACTIONS.every((action) => prohibitedActions.has(action))) {
    block(
      'CLEANUP_GUARDS_INVALID',
      'The proxy blueprint must explicitly prohibit all cleanup, withdrawal, rebalance, and sweep actions.',
    );
  }
  const unsafeDirectRequests = readUnsafeDirectRequests(blueprint);
  if (unsafeDirectRequests.has('CLEANUP_REQUEST_FORBIDDEN')) {
    block('CLEANUP_REQUEST_FORBIDDEN', 'Cleanup, withdrawal, rebalance, exit, and sweep requests are forbidden.');
  }
  if (unsafeDirectRequests.has('EXTERNAL_DESTINATION_FORBIDDEN')) {
    block('EXTERNAL_DESTINATION_FORBIDDEN', 'The disposable mint may only mint to the project token ATA.');
  }

  if (blueprint.allowlistedAddresses.wrappedSolMint !== NATIVE_MINT.toBase58()) {
    block('WRAPPED_SOL_MINT_INVALID', 'The proxy SOL leg must use the canonical wrapped-SOL mint.');
  }
  if (
    blueprint.liquidity.wrappedSolLamports !== CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS ||
    blueprint.budget.liquidityLamports !== CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS ||
    blueprint.launchPlan.deposit.positionSolAmount !== 2
  ) {
    block('WRAPPED_SOL_LIQUIDITY_INVALID', 'The proxy must keep its exact 2.0-SOL liquidity leg.');
  }
  if (!isExactPositionShape(blueprint)) {
    block('POSITION_SHAPE_INVALID', 'The proxy must remain a 70-bin, 69-funded-bin Spot position.');
  }

  if (blueprint.launchPlan.pool.tokenDecimals !== CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS) {
    block('TOKEN_DECIMALS_INVALID', 'The disposable SPL legacy test mint must use exactly 6 decimals.');
  }
  const plannedSupplyAtomic = atomicTokenAmountFromLaunch(blueprint);
  if (
    typeof blueprint.liquidity.disposableTokenAtomicAmount !== 'bigint' ||
    blueprint.liquidity.disposableTokenAtomicAmount <= 0n ||
    plannedSupplyAtomic === null
  ) {
    block('TOKEN_SUPPLY_INVALID', 'The disposable token supply must be a positive exact atomic bigint.');
  } else if (
    plannedSupplyAtomic !== CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT ||
    blueprint.liquidity.disposableTokenAtomicAmount !==
      CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT
  ) {
    block(
      'TOKEN_SUPPLY_MISMATCH',
      'The disposable token supply must remain the fixed 151,515.151515-token amount that preserves the reviewed 2.0-SOL opening.',
    );
  } else if (blueprint.liquidity.disposableTokenAtomicAmount !== plannedSupplyAtomic) {
    block(
      'TOKEN_SUPPLY_MISMATCH',
      'The disposable token atomic liquidity amount must match the reviewed 6-decimal launch amount.',
    );
  }

  const suppliedMintAddress = blueprint.allowlistedAddresses.disposableTokenMint.trim();
  if (!isValidPublicKey(suppliedMintAddress)) {
    block('DISPOSABLE_MINT_INVALID', 'The disposable test-mint address must be a valid Solana public key.');
  }
  if (suppliedMintAddress === NATIVE_MINT.toBase58()) {
    block('DISPOSABLE_MINT_NATIVE_FORBIDDEN', 'Wrapped SOL can never be the disposable test-token mint.');
  }

  if (blockers.length > 0) {
    return {
      status: 'BLOCKED',
      executionAuthorization: 'NOT_GRANTED',
      blockers,
      plan: null,
    };
  }

  let seed: string;
  let derivedMintAddress: string;
  try {
    seed = deriveCappedInitialLiquidityTestMintSeed(projectWalletAddress, runId);
    derivedMintAddress = await deriveCappedInitialLiquidityTestMintAddress(projectWalletAddress, runId);
  } catch {
    return {
      status: 'BLOCKED',
      executionAuthorization: 'NOT_GRANTED',
      blockers: [
        ...blockers,
        {
          code: 'MINT_SEED_INVALID',
          message: 'The project wallet and run ID could not derive a safe fixed-length mint seed.',
        },
      ],
      plan: null,
    };
  }
  if (derivedMintAddress === NATIVE_MINT.toBase58()) {
    return {
      status: 'BLOCKED',
      executionAuthorization: 'NOT_GRANTED',
      blockers: [
        ...blockers,
        {
          code: 'DISPOSABLE_MINT_NATIVE_FORBIDDEN',
          message: 'The derived disposable test-mint address unexpectedly equals wrapped SOL.',
        },
      ],
      plan: null,
    };
  }
  if (suppliedMintAddress !== derivedMintAddress) {
    return {
      status: 'BLOCKED',
      executionAuthorization: 'NOT_GRANTED',
      blockers: [
        ...blockers,
        {
          code: 'DISPOSABLE_MINT_DERIVATION_MISMATCH',
          message: 'The blueprint disposable mint must exactly match this wallet-and-run seed derivation.',
        },
      ],
      plan: null,
    };
  }

  const projectWallet = new PublicKey(projectWalletAddress);
  const mint = new PublicKey(derivedMintAddress);
  const projectTokenAta = getAssociatedTokenAddressSync(
    mint,
    projectWallet,
    false,
    TOKEN_PROGRAM_ID,
  ).toBase58();
  const supplyAtomic = blueprint.liquidity.disposableTokenAtomicAmount;
  const manifestSetupRecord: CappedInitialLiquidityTestMintManifestSetupRecord = {
    schemaVersion: 1,
    kind: 'CAPPED_DEVNET_DISPOSABLE_TEST_MINT_SETUP',
    executionAuthorization: 'NOT_GRANTED',
    cluster: 'devnet',
    runId,
    projectWalletAddress,
    splTokenProgram: {
      family: 'SPL_LEGACY',
      programId: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID,
    },
    mint: {
      address: derivedMintAddress,
      derivation: 'CREATE_WITH_SEED',
      baseProjectWalletAddress: projectWalletAddress,
      seed,
      seedMaxLength: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH,
      decimals: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS,
      supplyAtomic: supplyAtomic.toString(),
      runnerMustVerifyAddressIsUnallocated: true,
    },
    projectTokenAta: {
      address: projectTokenAta,
      owner: projectWalletAddress,
      mint: derivedMintAddress,
      tokenProgramId: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID,
      derivation: 'ASSOCIATED_TOKEN_ACCOUNT',
    },
    initialMintDestination: {
      kind: 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
      address: projectTokenAta,
      owner: projectWalletAddress,
      externalDestinationAllowed: false,
    },
    cleanup: {
      requested: false,
      executionAuthorization: 'NOT_GRANTED',
    },
  };
  const plan: CappedInitialLiquidityTestMintSetupPlan = {
    schemaVersion: 1,
    status: 'UNSIGNED_TEST_MINT_SETUP_PLAN',
    executionAuthorization: 'NOT_GRANTED',
    cluster: 'devnet',
    runId,
    projectWalletAddress,
    mint: {
      address: derivedMintAddress,
      derivation: 'CREATE_WITH_SEED',
      baseProjectWalletAddress: projectWalletAddress,
      seed,
      seedMaxLength: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH,
      tokenProgram: 'SPL_LEGACY',
      tokenProgramId: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID,
      decimals: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS,
      supplyAtomic,
      mintAuthority: 'PROJECT_WALLET',
      freezeAuthority: null,
      runnerMustVerifyAddressIsUnallocated: true,
    },
    projectTokenAta: {
      address: projectTokenAta,
      owner: projectWalletAddress,
      mint: derivedMintAddress,
      tokenProgramId: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID,
      derivation: 'ASSOCIATED_TOKEN_ACCOUNT',
    },
    initialMintDestination: {
      kind: 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
      address: projectTokenAta,
      owner: projectWalletAddress,
      externalDestinationAllowed: false,
    },
    allowedSetupActions: ALLOWED_SETUP_ACTIONS,
    cleanup: {
      requested: false,
      executionAuthorization: 'NOT_GRANTED',
    },
    manifestSetupRecord,
  };
  return {
    status: 'READY',
    executionAuthorization: 'NOT_GRANTED',
    blockers,
    plan,
  };
}
