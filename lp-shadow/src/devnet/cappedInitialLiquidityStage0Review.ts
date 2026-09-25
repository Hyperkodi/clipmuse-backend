/**
 * Pure review gate for Stage 0 of the capped Devnet proxy: creating the
 * disposable test mint and its project-owned ATA.  It deliberately prepares
 * no signer, instruction, transaction, or network request.  A later runner
 * must re-check these public facts immediately before it does anything.
 */

import { createHash } from 'node:crypto';
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
  CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_SPEND_LAMPORTS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS,
} from './cappedInitialLiquidityProxyPlan.js';
import {
  CAPPED_INITIAL_LIQUIDITY_DEVNET_GENESIS_HASH as CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
} from './cappedInitialLiquidityManifest.js';
import {
  CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS,
  CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH,
  deriveCappedInitialLiquidityTestMintAddress,
  deriveCappedInitialLiquidityTestMintSeed,
  type CappedInitialLiquidityTestMintSetupPlan,
} from './cappedInitialLiquidityTestMintPlan.js';

/** Re-export the manifest's canonical public Devnet genesis binding. */
export { CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH };

/** Stage 0 may consume only the reviewed 0.4-SOL setup/fee allowance. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_MAX_OVERHEAD_LAMPORTS = 400_000_000n;

const REQUIRED_SETUP_ACTIONS = Object.freeze([
  'CREATE_MINT_ACCOUNT_WITH_SEED',
  'INITIALIZE_SPL_LEGACY_MINT',
  'CREATE_PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
  'MINT_EXACT_SUPPLY_TO_PROJECT_ATA',
] as const);

const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;

export type CappedInitialLiquidityStage0ObservedFacts = {
  /** Must equal the public Devnet genesis hash pinned above. */
  genesisHash: string;
  /** Public address exposed by the selected future signer, never key material. */
  signerPublicAddress: string;
  run: {
    runId: string;
    isFresh: boolean;
    isClean: boolean;
  };
  mint: {
    address: string;
    isUnallocated: boolean;
  };
  projectTokenAta: {
    address: string;
    isUnallocated: boolean;
  };
  walletBalanceLamports: bigint;
  /** All three values are atomic lamports quoted for this exact blockhash. */
  quote: {
    mintAccountRentLamports: bigint;
    projectTokenAtaRentLamports: bigint;
    feeLamports: bigint;
    blockhash: string;
  };
  recentBlockhash: {
    value: string;
    /** The caller obtained it from a recent-blockhash endpoint immediately before review. */
    isRecent: boolean;
  };
};

export type CappedInitialLiquidityStage0ReviewInput = {
  plan: CappedInitialLiquidityTestMintSetupPlan;
  observed: CappedInitialLiquidityStage0ObservedFacts;
};

export type CappedInitialLiquidityStage0ReviewBlockerCode =
  | 'PLAN_REQUIRED'
  | 'PLAN_SCHEMA_INVALID'
  | 'PLAN_NOT_UNSIGNED'
  | 'PLAN_EXECUTION_AUTHORIZATION_INVALID'
  | 'PLAN_NOT_DEVNET'
  | 'PLAN_RUN_ID_INVALID'
  | 'PLAN_RUN_ID_CURRENT_FORBIDDEN'
  | 'PLAN_WALLET_INVALID'
  | 'PLAN_MINT_INVALID'
  | 'PLAN_MINT_DERIVATION_MISMATCH'
  | 'PLAN_MINT_CONFIGURATION_INVALID'
  | 'PLAN_ATA_CONFIGURATION_INVALID'
  | 'PLAN_DESTINATION_INVALID'
  | 'PLAN_SETUP_ACTIONS_INVALID'
  | 'PLAN_CLEANUP_INVALID'
  | 'PLAN_MANIFEST_RECORD_INVALID'
  | 'OBSERVED_FACTS_REQUIRED'
  | 'DEVNET_GENESIS_MISMATCH'
  | 'SIGNER_ADDRESS_INVALID'
  | 'SIGNER_WALLET_MISMATCH'
  | 'RUN_FACTS_MISMATCH'
  | 'RUN_NOT_FRESH'
  | 'RUN_NOT_CLEAN'
  | 'MINT_FACTS_MISMATCH'
  | 'MINT_ALREADY_ALLOCATED'
  | 'ATA_FACTS_MISMATCH'
  | 'ATA_ALREADY_ALLOCATED'
  | 'RECENT_BLOCKHASH_INVALID'
  | 'RECENT_BLOCKHASH_NOT_FRESH'
  | 'QUOTE_BLOCKHASH_MISMATCH'
  | 'LAMPORT_VALUE_NOT_BIGINT'
  | 'NEGATIVE_LAMPORT_VALUE'
  | 'QUOTE_VALUE_REQUIRED'
  | 'STAGE0_OVERHEAD_CAP_EXCEEDED'
  | 'OVERALL_SPEND_CAP_EXCEEDED'
  | 'OVERALL_MINIMUM_RESERVE_BREACHED';

export type CappedInitialLiquidityStage0ReviewBlocker = {
  code: CappedInitialLiquidityStage0ReviewBlockerCode;
  message: string;
};

export type CappedInitialLiquidityStage0ReviewReport = {
  status: 'READY_FOR_HUMAN_REVIEW' | 'BLOCKED';
  /** This gate never grants execution permission. */
  executionAuthorization: 'NOT_GRANTED';
  /** SHA-256 over the supplied plan, facts, and fixed Stage-0 policy values. */
  reviewDigest: string;
  budget: {
    stage0DebitLamports: bigint;
    futureLiquidityLamports: bigint;
    overallProjectedDebitLamports: bigint;
    walletBalanceLamports: bigint;
    projectedRemainingLamports: bigint;
  };
  blockers: readonly CappedInitialLiquidityStage0ReviewBlocker[];
};

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function stringField(record: UnknownRecord | null, field: string): string | null {
  const value = record?.[field];
  return typeof value === 'string' ? value : null;
}

function booleanField(record: UnknownRecord | null, field: string): boolean | null {
  const value = record?.[field];
  return typeof value === 'boolean' ? value : null;
}

function bigintField(record: UnknownRecord | null, field: string): bigint | null {
  const value = record?.[field];
  return typeof value === 'bigint' ? value : null;
}

function isCanonicalPublicKey(value: string): boolean {
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function isExactStringArray(value: unknown, expected: readonly string[]): boolean {
  return Array.isArray(value) && value.length === expected.length &&
    value.every((item, index) => item === expected[index]);
}

function canonicalJson(value: unknown, ancestors = new WeakSet<object>()): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return JSON.stringify(value);
    case 'bigint':
      return `{"$bigint":${JSON.stringify(value.toString())}}`;
    case 'number':
      return Number.isFinite(value)
        ? `{"$number":${JSON.stringify(value)}}`
        : `{"$number":${JSON.stringify(String(value))}}`;
    case 'undefined':
      return '{"$undefined":true}';
    case 'symbol':
    case 'function':
      return `{"$unsupported":${JSON.stringify(typeof value)}}`;
    case 'object': {
      if (ancestors.has(value)) return '{"$cycle":true}';
      ancestors.add(value);
      const serialized = Array.isArray(value)
        ? `[${value.map((item) => canonicalJson(item, ancestors)).join(',')}]`
        : `{${Object.keys(value).sort().map((key) =>
          `${JSON.stringify(key)}:${canonicalJson((value as UnknownRecord)[key], ancestors)}`,
        ).join(',')}}`;
      ancestors.delete(value);
      return serialized;
    }
    default:
      return '{"$unsupported":"unknown"}';
  }
}

/**
 * The digest is reproducible across processes and binds every supplied plan
 * and fact value plus the fixed policy values used by the gate.
 */
export function digestCappedInitialLiquidityStage0Review(
  plan: unknown,
  observed: unknown,
): string {
  const material = canonicalJson({
    schemaVersion: 1,
    kind: 'CAPPED_DEVNET_STAGE0_HUMAN_REVIEW',
    policy: {
      canonicalDevnetGenesisHash: CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
      maxStage0OverheadLamports: CAPPED_INITIAL_LIQUIDITY_STAGE0_MAX_OVERHEAD_LAMPORTS,
      maxOverallSpendLamports: CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_SPEND_LAMPORTS,
      minimumReserveLamports: CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS,
      futureLiquidityLamports: CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS,
    },
    plan,
    observed,
  });
  return `sha256:${createHash('sha256').update(material).digest('hex')}`;
}

/**
 * Reviews only public, caller-observed facts.  Even a clean result is merely
 * ready for a human to inspect; it is never an authorization to execute.
 */
export async function reviewCappedInitialLiquidityStage0(
  input: CappedInitialLiquidityStage0ReviewInput | unknown,
): Promise<CappedInitialLiquidityStage0ReviewReport> {
  const rawInput = asRecord(input);
  const rawPlan = rawInput?.plan;
  const rawObserved = rawInput?.observed;
  const reviewDigest = digestCappedInitialLiquidityStage0Review(rawPlan, rawObserved);
  const blockers: CappedInitialLiquidityStage0ReviewBlocker[] = [];
  const block = (code: CappedInitialLiquidityStage0ReviewBlockerCode, message: string) => {
    blockers.push({ code, message });
  };

  const plan = asRecord(rawPlan);
  const observed = asRecord(rawObserved);
  if (!plan) block('PLAN_REQUIRED', 'A disposable test-mint setup plan is required.');
  if (!observed) block('OBSERVED_FACTS_REQUIRED', 'Fresh observed public facts are required.');

  if (plan?.schemaVersion !== 1) {
    block('PLAN_SCHEMA_INVALID', 'Stage 0 accepts only schema-version 1 setup plans.');
  }
  if (plan?.status !== 'UNSIGNED_TEST_MINT_SETUP_PLAN') {
    block('PLAN_NOT_UNSIGNED', 'Stage 0 accepts only an unsigned test-mint setup plan.');
  }
  if (plan?.executionAuthorization !== 'NOT_GRANTED') {
    block('PLAN_EXECUTION_AUTHORIZATION_INVALID', 'The submitted setup plan must have no execution authorization.');
  }
  if (plan?.cluster !== 'devnet') {
    block('PLAN_NOT_DEVNET', 'Stage 0 is restricted to Devnet.');
  }

  const runId = stringField(plan, 'runId');
  if (runId === null || !RUN_ID_PATTERN.test(runId)) {
    block('PLAN_RUN_ID_INVALID', 'The setup plan must carry a valid named run ID.');
  } else if (runId.toLowerCase() === 'current') {
    block('PLAN_RUN_ID_CURRENT_FORBIDDEN', 'Run ID "current" is permanently forbidden.');
  }

  const projectWalletAddress = stringField(plan, 'projectWalletAddress');
  if (projectWalletAddress === null || !isCanonicalPublicKey(projectWalletAddress)) {
    block('PLAN_WALLET_INVALID', 'The setup plan project wallet must be a canonical Solana address.');
  }

  const mint = asRecord(plan?.mint);
  const ata = asRecord(plan?.projectTokenAta);
  const destination = asRecord(plan?.initialMintDestination);
  const manifest = asRecord(plan?.manifestSetupRecord);
  const mintAddress = stringField(mint, 'address');
  let expectedMintAddress: string | null = null;
  let expectedMintSeed: string | null = null;
  let expectedAtaAddress: string | null = null;
  if (projectWalletAddress !== null && runId !== null &&
    isCanonicalPublicKey(projectWalletAddress) && RUN_ID_PATTERN.test(runId) &&
    runId.toLowerCase() !== 'current') {
    try {
      expectedMintSeed = deriveCappedInitialLiquidityTestMintSeed(projectWalletAddress, runId);
      expectedMintAddress = await deriveCappedInitialLiquidityTestMintAddress(projectWalletAddress, runId);
      expectedAtaAddress = getAssociatedTokenAddressSync(
        new PublicKey(expectedMintAddress),
        new PublicKey(projectWalletAddress),
        false,
        TOKEN_PROGRAM_ID,
      ).toBase58();
    } catch {
      block('PLAN_MINT_DERIVATION_MISMATCH', 'The setup plan mint could not be re-derived from its wallet and run ID.');
    }
  }
  if (mintAddress === null || !isCanonicalPublicKey(mintAddress)) {
    block('PLAN_MINT_INVALID', 'The setup plan mint must be a canonical Solana address.');
  }
  if (
    expectedMintAddress !== null && (
      mintAddress !== expectedMintAddress ||
      stringField(mint, 'baseProjectWalletAddress') !== projectWalletAddress ||
      stringField(mint, 'seed') !== expectedMintSeed ||
      mint?.derivation !== 'CREATE_WITH_SEED'
    )
  ) {
    block('PLAN_MINT_DERIVATION_MISMATCH', 'The plan mint must exactly match its deterministic wallet-and-run derivation.');
  }
  if (
    mint?.tokenProgram !== 'SPL_LEGACY' ||
    stringField(mint, 'tokenProgramId') !== CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID ||
    mint?.decimals !== CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS ||
    bigintField(mint, 'supplyAtomic') !== CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT ||
    mint?.mintAuthority !== 'PROJECT_WALLET' ||
    mint?.freezeAuthority !== null ||
    mint?.runnerMustVerifyAddressIsUnallocated !== true ||
    mint?.seedMaxLength !== CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH
  ) {
    block('PLAN_MINT_CONFIGURATION_INVALID', 'The plan mint must remain the fixed six-decimal, project-owned disposable mint.');
  }
  if (
    expectedAtaAddress === null ||
    stringField(ata, 'address') !== expectedAtaAddress ||
    stringField(ata, 'owner') !== projectWalletAddress ||
    stringField(ata, 'mint') !== expectedMintAddress ||
    stringField(ata, 'tokenProgramId') !== CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID ||
    ata?.derivation !== 'ASSOCIATED_TOKEN_ACCOUNT'
  ) {
    block('PLAN_ATA_CONFIGURATION_INVALID', 'The plan ATA must be the derived project-owned SPL legacy ATA.');
  }
  if (
    destination?.kind !== 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT' ||
    stringField(destination, 'address') !== expectedAtaAddress ||
    stringField(destination, 'owner') !== projectWalletAddress ||
    destination?.externalDestinationAllowed !== false
  ) {
    block('PLAN_DESTINATION_INVALID', 'The disposable supply may mint only to the project ATA.');
  }
  if (!isExactStringArray(plan?.allowedSetupActions, REQUIRED_SETUP_ACTIONS)) {
    block('PLAN_SETUP_ACTIONS_INVALID', 'Stage 0 allows only the four reviewed test-mint setup actions.');
  }
  const cleanup = asRecord(plan?.cleanup);
  if (cleanup?.requested !== false || cleanup?.executionAuthorization !== 'NOT_GRANTED') {
    block('PLAN_CLEANUP_INVALID', 'Stage 0 cannot request cleanup or any extra execution authorization.');
  }
  const manifestMint = asRecord(manifest?.mint);
  const manifestAta = asRecord(manifest?.projectTokenAta);
  const manifestDestination = asRecord(manifest?.initialMintDestination);
  const manifestCleanup = asRecord(manifest?.cleanup);
  if (
    manifest?.schemaVersion !== 1 ||
    manifest?.kind !== 'CAPPED_DEVNET_DISPOSABLE_TEST_MINT_SETUP' ||
    manifest?.executionAuthorization !== 'NOT_GRANTED' ||
    manifest?.cluster !== 'devnet' ||
    stringField(manifest, 'runId') !== runId ||
    stringField(manifest, 'projectWalletAddress') !== projectWalletAddress ||
    stringField(asRecord(manifest?.splTokenProgram), 'programId') !== CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID ||
    manifestMint?.address !== mintAddress ||
    manifestMint?.supplyAtomic !== String(CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT) ||
    manifestAta?.address !== expectedAtaAddress ||
    manifestDestination?.address !== expectedAtaAddress ||
    manifestDestination?.externalDestinationAllowed !== false ||
    manifestCleanup?.requested !== false ||
    manifestCleanup?.executionAuthorization !== 'NOT_GRANTED'
  ) {
    block('PLAN_MANIFEST_RECORD_INVALID', 'The serializable manifest setup record must exactly mirror the safe setup plan.');
  }

  const signerPublicAddress = stringField(observed, 'signerPublicAddress');
  if (signerPublicAddress === null || !isCanonicalPublicKey(signerPublicAddress)) {
    block('SIGNER_ADDRESS_INVALID', 'The observed future signer must expose a canonical public address.');
  } else if (signerPublicAddress !== projectWalletAddress) {
    block('SIGNER_WALLET_MISMATCH', 'The selected signer public address does not match the project wallet in the plan.');
  }
  if (stringField(observed, 'genesisHash') !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH) {
    block('DEVNET_GENESIS_MISMATCH', 'The observed genesis hash is not the canonical public Devnet genesis hash.');
  }

  const observedRun = asRecord(observed?.run);
  if (stringField(observedRun, 'runId') !== runId) {
    block('RUN_FACTS_MISMATCH', 'Observed run facts must bind to the exact plan run ID.');
  }
  if (booleanField(observedRun, 'isFresh') !== true) {
    block('RUN_NOT_FRESH', 'The run must be freshly observed before Stage 0 can be reviewed.');
  }
  if (booleanField(observedRun, 'isClean') !== true) {
    block('RUN_NOT_CLEAN', 'The wallet and run must be clean before Stage 0 can be reviewed.');
  }

  const observedMint = asRecord(observed?.mint);
  if (stringField(observedMint, 'address') !== expectedMintAddress) {
    block('MINT_FACTS_MISMATCH', 'Observed mint facts must refer to the exact derived test mint.');
  }
  if (booleanField(observedMint, 'isUnallocated') !== true) {
    block('MINT_ALREADY_ALLOCATED', 'The deterministic test-mint address is already allocated or was not verified unallocated.');
  }
  const observedAta = asRecord(observed?.projectTokenAta);
  if (stringField(observedAta, 'address') !== expectedAtaAddress) {
    block('ATA_FACTS_MISMATCH', 'Observed ATA facts must refer to the exact project ATA.');
  }
  if (booleanField(observedAta, 'isUnallocated') !== true) {
    block('ATA_ALREADY_ALLOCATED', 'The project ATA is already allocated or was not verified unallocated.');
  }

  const recentBlockhash = asRecord(observed?.recentBlockhash);
  const recentBlockhashValue = stringField(recentBlockhash, 'value');
  if (
    recentBlockhashValue === null ||
    !isCanonicalPublicKey(recentBlockhashValue) ||
    recentBlockhashValue === '11111111111111111111111111111111'
  ) {
    block('RECENT_BLOCKHASH_INVALID', 'A canonical non-default recent blockhash is required.');
  }
  if (booleanField(recentBlockhash, 'isRecent') !== true) {
    block('RECENT_BLOCKHASH_NOT_FRESH', 'The supplied blockhash was not observed as recent.');
  }

  const quote = asRecord(observed?.quote);
  if (stringField(quote, 'blockhash') !== recentBlockhashValue) {
    block('QUOTE_BLOCKHASH_MISMATCH', 'The rent-and-fee quote must bind to the reviewed recent blockhash.');
  }
  const quoteFields = [
    'mintAccountRentLamports',
    'projectTokenAtaRentLamports',
    'feeLamports',
  ] as const;
  const quoteValues = quoteFields.map((field) => bigintField(quote, field));
  for (let index = 0; index < quoteFields.length; index += 1) {
    const field = quoteFields[index]!;
    const value = quoteValues[index];
    if (value === null || value === undefined) {
      block('LAMPORT_VALUE_NOT_BIGINT', `${field} must be supplied as an atomic bigint.`);
    } else if (value < 0n) {
      block('NEGATIVE_LAMPORT_VALUE', `${field} must not be negative.`);
    } else if (value === 0n) {
      block('QUOTE_VALUE_REQUIRED', `${field} must be a positive quoted amount.`);
    }
  }
  const walletBalanceCandidate = bigintField(observed, 'walletBalanceLamports');
  if (walletBalanceCandidate === null) {
    block('LAMPORT_VALUE_NOT_BIGINT', 'walletBalanceLamports must be supplied as an atomic bigint.');
  } else if (walletBalanceCandidate < 0n) {
    block('NEGATIVE_LAMPORT_VALUE', 'walletBalanceLamports must not be negative.');
  }

  const stage0DebitLamports = quoteValues.reduce<bigint>((total, value) => total + (value ?? 0n), 0n);
  const walletBalanceLamports = walletBalanceCandidate ?? 0n;
  const futureLiquidityLamports = CAPPED_INITIAL_LIQUIDITY_PROXY_SOL_LAMPORTS;
  const overallProjectedDebitLamports = stage0DebitLamports + futureLiquidityLamports;
  const projectedRemainingLamports = walletBalanceLamports - overallProjectedDebitLamports;
  if (stage0DebitLamports > CAPPED_INITIAL_LIQUIDITY_STAGE0_MAX_OVERHEAD_LAMPORTS) {
    block('STAGE0_OVERHEAD_CAP_EXCEEDED', 'Stage 0 rent plus fee exceeds its fixed 0.4-SOL overhead allowance.');
  }
  if (overallProjectedDebitLamports > CAPPED_INITIAL_LIQUIDITY_PROXY_MAX_SPEND_LAMPORTS) {
    block('OVERALL_SPEND_CAP_EXCEEDED', 'Stage 0 plus the fixed 2.0-SOL liquidity leg exceeds the 2.4-SOL all-in cap.');
  }
  if (projectedRemainingLamports < CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS) {
    block('OVERALL_MINIMUM_RESERVE_BREACHED', 'Stage 0 plus the future liquidity leg would breach the 2.5-SOL reserve.');
  }

  return {
    status: blockers.length === 0 ? 'READY_FOR_HUMAN_REVIEW' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    reviewDigest,
    budget: {
      stage0DebitLamports,
      futureLiquidityLamports,
      overallProjectedDebitLamports,
      walletBalanceLamports,
      projectedRemainingLamports,
    },
    blockers,
  };
}
