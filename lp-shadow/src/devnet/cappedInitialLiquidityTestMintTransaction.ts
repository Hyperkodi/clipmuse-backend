/**
 * Stage 0, unsigned-only transaction construction for the disposable SPL
 * legacy test mint. This module deliberately has no signer, RPC, database,
 * filesystem, custody, or broadcast dependency. A later, separately reviewed
 * runner must re-check chain state and obtain a fresh authorization before it
 * can do anything with the returned transaction.
 */

import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMintInstruction,
  createMintToInstruction,
  decodeInitializeMintInstruction,
  decodeMintToInstruction,
  getAssociatedTokenAddressSync,
  MINT_SIZE,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import {
  PublicKey,
  SystemInstruction,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  Transaction,
  type TransactionInstruction,
} from '@solana/web3.js';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
} from './cappedInitialLiquidityProxyPlan.js';
import {
  CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS,
  CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH,
  deriveCappedInitialLiquidityTestMintAddress,
  deriveCappedInitialLiquidityTestMintSeed,
  type CappedInitialLiquidityTestMintSetupPlan,
} from './cappedInitialLiquidityTestMintPlan.js';

const STAGE_ZERO_ACTIONS = Object.freeze([
  'CREATE_MINT_ACCOUNT_WITH_SEED',
  'INITIALIZE_SPL_LEGACY_MINT',
  'CREATE_PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
  'MINT_EXACT_SUPPLY_TO_PROJECT_ATA',
] as const);

const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const MAX_SAFE_LAMPORTS = BigInt(Number.MAX_SAFE_INTEGER);

export type CappedInitialLiquidityTestMintTransactionAction =
  (typeof STAGE_ZERO_ACTIONS)[number];

export type CappedInitialLiquidityTestMintTransactionInput = {
  /** The previously prepared, still unsigned, fixed disposable-mint plan. */
  plan: CappedInitialLiquidityTestMintSetupPlan;
  /** The intended fee payer; it must be the plan's project wallet. */
  payerAddress: string;
  /** A caller-provided, syntactically valid recent Devnet blockhash. */
  recentBlockhash: string;
  /** Fresh rent-exemption value for an SPL legacy mint account, in lamports. */
  mintRentExemptLamports: bigint;
};

export type CappedInitialLiquidityTestMintTransactionBlockerCode =
  | 'INPUT_INVALID'
  | 'PLAN_SCHEMA_INVALID'
  | 'PLAN_NOT_UNSIGNED'
  | 'PLAN_EXECUTION_AUTHORIZATION_INVALID'
  | 'PLAN_CLUSTER_INVALID'
  | 'PLAN_RUN_ID_INVALID'
  | 'PLAN_PROJECT_WALLET_INVALID'
  | 'PAYER_INVALID'
  | 'PAYER_PROJECT_WALLET_MISMATCH'
  | 'PLAN_MINT_CONFIGURATION_INVALID'
  | 'PLAN_MINT_DERIVATION_INVALID'
  | 'PLAN_ATA_CONFIGURATION_INVALID'
  | 'PLAN_DESTINATION_INVALID'
  | 'PLAN_ACTION_SEQUENCE_INVALID'
  | 'PLAN_CLEANUP_CONFIGURATION_INVALID'
  | 'PLAN_MANIFEST_RECORD_INVALID'
  | 'UNSAFE_DIRECT_REQUEST_FORBIDDEN'
  | 'MINT_RENT_LAMPORTS_INVALID'
  | 'RECENT_BLOCKHASH_INVALID'
  | 'CONSTRUCTED_TRANSACTION_INVALID'
  | 'TRANSACTION_BUILD_FAILED';

export type CappedInitialLiquidityTestMintTransactionBlocker = {
  code: CappedInitialLiquidityTestMintTransactionBlockerCode;
  message: string;
};

export type CappedInitialLiquidityTestMintTransactionReport = {
  status: 'READY' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  transactionKind: 'LEGACY_UNSIGNED_STAGE_0_TEST_MINT';
  blockers: readonly CappedInitialLiquidityTestMintTransactionBlocker[];
  /** Null until every static plan and input gate has passed. */
  transaction: Transaction | null;
  actions: readonly CappedInitialLiquidityTestMintTransactionAction[];
  requiredSignerAddress: string | null;
};

type ValidatedInputs = {
  plan: CappedInitialLiquidityTestMintSetupPlan;
  payer: PublicKey;
  projectWallet: PublicKey;
  mint: PublicKey;
  projectTokenAta: PublicKey;
  recentBlockhash: string;
  mintRentExemptLamports: bigint;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCanonicalPublicKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() !== value || value.length === 0) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function hasExactActions(value: unknown): value is readonly CappedInitialLiquidityTestMintTransactionAction[] {
  return Array.isArray(value) &&
    value.length === STAGE_ZERO_ACTIONS.length &&
    value.every((action, index) => action === STAGE_ZERO_ACTIONS[index]);
}

function hasUnsafeDirectRequest(plan: Record<string, unknown>): boolean {
  const trueOnlyFields = [
    'cleanupRequested',
    'sweepRequested',
    'withdrawRequested',
    'rebalanceRequested',
    'exitRequested',
  ];
  const destinationFields = [
    'externalDestinationAddress',
    'destinationAddress',
    'recipientAddress',
    'beneficiaryAddress',
    'founderWithdrawalAddress',
  ];
  return trueOnlyFields.some((field) => plan[field] === true) ||
    destinationFields.some((field) => plan[field] !== undefined && plan[field] !== null);
}

function hasRequiredPlanObjectShape(plan: Record<string, unknown>): {
  mint: boolean;
  ata: boolean;
  destination: boolean;
  cleanup: boolean;
  manifest: boolean;
} {
  const manifest = isRecord(plan.manifestSetupRecord) ? plan.manifestSetupRecord : null;
  return {
    mint: isRecord(plan.mint),
    ata: isRecord(plan.projectTokenAta),
    destination: isRecord(plan.initialMintDestination),
    cleanup: isRecord(plan.cleanup),
    manifest: manifest !== null &&
      isRecord(manifest.splTokenProgram) &&
      isRecord(manifest.mint) &&
      isRecord(manifest.projectTokenAta) &&
      isRecord(manifest.initialMintDestination) &&
      isRecord(manifest.cleanup),
  };
}

function report(
  blockers: readonly CappedInitialLiquidityTestMintTransactionBlocker[],
  transaction: Transaction | null = null,
  requiredSignerAddress: string | null = null,
): CappedInitialLiquidityTestMintTransactionReport {
  return {
    status: blockers.length === 0 ? 'READY' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    transactionKind: 'LEGACY_UNSIGNED_STAGE_0_TEST_MINT',
    blockers,
    transaction,
    actions: STAGE_ZERO_ACTIONS,
    requiredSignerAddress,
  };
}

function block(
  blockers: CappedInitialLiquidityTestMintTransactionBlocker[],
  code: CappedInitialLiquidityTestMintTransactionBlockerCode,
  message: string,
): void {
  blockers.push({ code, message });
}

function validMintFields(
  plan: CappedInitialLiquidityTestMintSetupPlan,
  projectWalletAddress: string,
): boolean {
  return isCanonicalPublicKey(plan.mint.address) &&
    plan.mint.derivation === 'CREATE_WITH_SEED' &&
    plan.mint.baseProjectWalletAddress === projectWalletAddress &&
    typeof plan.mint.seed === 'string' &&
    plan.mint.seed.length === CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH &&
    plan.mint.seedMaxLength === CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH &&
    plan.mint.tokenProgram === 'SPL_LEGACY' &&
    plan.mint.tokenProgramId === CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID &&
    plan.mint.decimals === CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS &&
    typeof plan.mint.supplyAtomic === 'bigint' &&
    plan.mint.supplyAtomic === CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT &&
    plan.mint.mintAuthority === 'PROJECT_WALLET' &&
    plan.mint.freezeAuthority === null &&
    plan.mint.runnerMustVerifyAddressIsUnallocated === true;
}

function validAtaFields(
  plan: CappedInitialLiquidityTestMintSetupPlan,
  projectWalletAddress: string,
): boolean {
  return isCanonicalPublicKey(plan.projectTokenAta.address) &&
    plan.projectTokenAta.owner === projectWalletAddress &&
    plan.projectTokenAta.mint === plan.mint.address &&
    plan.projectTokenAta.tokenProgramId === CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID &&
    plan.projectTokenAta.derivation === 'ASSOCIATED_TOKEN_ACCOUNT';
}

function validDestinationFields(
  plan: CappedInitialLiquidityTestMintSetupPlan,
  projectWalletAddress: string,
): boolean {
  return plan.initialMintDestination.kind === 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT' &&
    plan.initialMintDestination.address === plan.projectTokenAta.address &&
    plan.initialMintDestination.owner === projectWalletAddress &&
    plan.initialMintDestination.externalDestinationAllowed === false;
}

function validManifestRecord(
  plan: CappedInitialLiquidityTestMintSetupPlan,
  projectWalletAddress: string,
): boolean {
  const manifest = plan.manifestSetupRecord;
  return manifest.schemaVersion === 1 &&
    manifest.kind === 'CAPPED_DEVNET_DISPOSABLE_TEST_MINT_SETUP' &&
    manifest.executionAuthorization === 'NOT_GRANTED' &&
    manifest.cluster === 'devnet' &&
    manifest.runId === plan.runId &&
    manifest.projectWalletAddress === projectWalletAddress &&
    manifest.splTokenProgram.family === 'SPL_LEGACY' &&
    manifest.splTokenProgram.programId === CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID &&
    manifest.mint.address === plan.mint.address &&
    manifest.mint.derivation === 'CREATE_WITH_SEED' &&
    manifest.mint.baseProjectWalletAddress === projectWalletAddress &&
    manifest.mint.seed === plan.mint.seed &&
    manifest.mint.seedMaxLength === CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH &&
    manifest.mint.decimals === CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS &&
    manifest.mint.supplyAtomic === plan.mint.supplyAtomic.toString() &&
    manifest.mint.runnerMustVerifyAddressIsUnallocated === true &&
    manifest.projectTokenAta.address === plan.projectTokenAta.address &&
    manifest.projectTokenAta.owner === projectWalletAddress &&
    manifest.projectTokenAta.mint === plan.mint.address &&
    manifest.projectTokenAta.tokenProgramId === CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID &&
    manifest.projectTokenAta.derivation === 'ASSOCIATED_TOKEN_ACCOUNT' &&
    manifest.initialMintDestination.kind === 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT' &&
    manifest.initialMintDestination.address === plan.projectTokenAta.address &&
    manifest.initialMintDestination.owner === projectWalletAddress &&
    manifest.initialMintDestination.externalDestinationAllowed === false &&
    manifest.cleanup.requested === false &&
    manifest.cleanup.executionAuthorization === 'NOT_GRANTED';
}

function isExpectedMeta(
  instruction: TransactionInstruction,
  expected: readonly { address: PublicKey; isSigner: boolean; isWritable: boolean }[],
): boolean {
  return instruction.keys.length === expected.length && instruction.keys.every((key, index) => {
    const expectedKey = expected[index];
    return expectedKey !== undefined &&
      key.pubkey.equals(expectedKey.address) &&
      key.isSigner === expectedKey.isSigner &&
      key.isWritable === expectedKey.isWritable;
  });
}

function verifyConstructedTransaction(
  transaction: Transaction,
  inputs: ValidatedInputs,
): string | null {
  if (
    transaction.feePayer === undefined ||
    !transaction.feePayer.equals(inputs.payer) ||
    transaction.recentBlockhash !== inputs.recentBlockhash ||
    transaction.instructions.length !== STAGE_ZERO_ACTIONS.length ||
    transaction.signatures.length !== 0 ||
    transaction.signature !== null
  ) {
    return 'The transaction envelope was not an unsigned legacy transaction for the approved payer.';
  }

  const [createMint, initializeMint, createAta, mintExactSupply] = transaction.instructions;
  if (!createMint || !initializeMint || !createAta || !mintExactSupply) {
    return 'The Stage 0 transaction did not contain all four required instructions.';
  }
  if (!createMint.programId.equals(SystemProgram.programId)) {
    return 'The first Stage 0 instruction must be a System Program create-with-seed.';
  }
  try {
    const decoded = SystemInstruction.decodeCreateWithSeed(createMint);
    if (
      !decoded.fromPubkey.equals(inputs.payer) ||
      !decoded.newAccountPubkey.equals(inputs.mint) ||
      !decoded.basePubkey.equals(inputs.projectWallet) ||
      decoded.seed !== inputs.plan.mint.seed ||
      decoded.lamports !== Number(inputs.mintRentExemptLamports) ||
      decoded.space !== MINT_SIZE ||
      !decoded.programId.equals(TOKEN_PROGRAM_ID) ||
      !isExpectedMeta(createMint, [
        { address: inputs.payer, isSigner: true, isWritable: true },
        { address: inputs.mint, isSigner: false, isWritable: true },
      ])
    ) {
      return 'The create-with-seed instruction did not match the validated disposable mint plan.';
    }
  } catch {
    return 'The first instruction could not be decoded as create-account-with-seed.';
  }

  if (!initializeMint.programId.equals(TOKEN_PROGRAM_ID)) {
    return 'The second Stage 0 instruction must target the SPL legacy token program.';
  }
  try {
    const decoded = decodeInitializeMintInstruction(initializeMint, TOKEN_PROGRAM_ID);
    if (
      !decoded.keys.mint.pubkey.equals(inputs.mint) ||
      !decoded.keys.mint.isWritable ||
      !decoded.keys.rent.pubkey.equals(SYSVAR_RENT_PUBKEY) ||
      decoded.keys.rent.isSigner ||
      decoded.keys.rent.isWritable ||
      decoded.data.decimals !== CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS ||
      !decoded.data.mintAuthority.equals(inputs.projectWallet) ||
      decoded.data.freezeAuthority !== null ||
      !isExpectedMeta(initializeMint, [
        { address: inputs.mint, isSigner: false, isWritable: true },
        { address: SYSVAR_RENT_PUBKEY, isSigner: false, isWritable: false },
      ])
    ) {
      return 'The initialize-mint instruction did not match the validated SPL legacy mint configuration.';
    }
  } catch {
    return 'The second instruction could not be decoded as SPL legacy initialize-mint.';
  }

  if (
    !createAta.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID) ||
    createAta.data.length !== 1 ||
    createAta.data[0] !== 1 ||
    !isExpectedMeta(createAta, [
      { address: inputs.payer, isSigner: true, isWritable: true },
      { address: inputs.projectTokenAta, isSigner: false, isWritable: true },
      { address: inputs.projectWallet, isSigner: false, isWritable: false },
      { address: inputs.mint, isSigner: false, isWritable: false },
      { address: SystemProgram.programId, isSigner: false, isWritable: false },
      { address: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ])
  ) {
    return 'The third instruction must be the idempotent project associated-token-account creation.';
  }

  if (!mintExactSupply.programId.equals(TOKEN_PROGRAM_ID)) {
    return 'The fourth Stage 0 instruction must target the SPL legacy token program.';
  }
  try {
    const decoded = decodeMintToInstruction(mintExactSupply, TOKEN_PROGRAM_ID);
    if (
      !decoded.keys.mint.pubkey.equals(inputs.mint) ||
      !decoded.keys.mint.isWritable ||
      !decoded.keys.destination.pubkey.equals(inputs.projectTokenAta) ||
      !decoded.keys.destination.isWritable ||
      !decoded.keys.authority.pubkey.equals(inputs.projectWallet) ||
      !decoded.keys.authority.isSigner ||
      decoded.keys.authority.isWritable ||
      decoded.keys.multiSigners.length !== 0 ||
      decoded.data.amount !== CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT ||
      !isExpectedMeta(mintExactSupply, [
        { address: inputs.mint, isSigner: false, isWritable: true },
        { address: inputs.projectTokenAta, isSigner: false, isWritable: true },
        { address: inputs.projectWallet, isSigner: true, isWritable: false },
      ])
    ) {
      return 'The mint-to instruction did not mint the fixed exact supply to the project ATA.';
    }
  } catch {
    return 'The fourth instruction could not be decoded as SPL legacy mint-to.';
  }

  try {
    const message = transaction.compileMessage();
    if (message.header.numRequiredSignatures !== 1 || !message.accountKeys[0]?.equals(inputs.payer)) {
      return 'The unsigned legacy message must require only the project wallet signer.';
    }
  } catch {
    return 'The unsigned legacy transaction message could not be compiled.';
  }
  return null;
}

/**
 * Construct exactly four unsigned Stage 0 instructions. This cannot sign,
 * simulate, submit, confirm, or persist a transaction.
 */
export async function buildCappedInitialLiquidityTestMintTransaction(
  input: CappedInitialLiquidityTestMintTransactionInput,
): Promise<CappedInitialLiquidityTestMintTransactionReport> {
  const blockers: CappedInitialLiquidityTestMintTransactionBlocker[] = [];
  const rawInput = input as unknown;
  if (!isRecord(rawInput)) {
    block(blockers, 'INPUT_INVALID', 'Stage 0 transaction input must be an object.');
    return report(blockers);
  }
  const rawPlan = rawInput.plan;
  if (!isRecord(rawPlan)) {
    block(blockers, 'INPUT_INVALID', 'Stage 0 requires a disposable test-mint setup plan object.');
    return report(blockers);
  }
  if (hasUnsafeDirectRequest(rawPlan)) {
    block(
      blockers,
      'UNSAFE_DIRECT_REQUEST_FORBIDDEN',
      'Cleanup, withdrawal, rebalance, sweep, or external destination requests are forbidden in Stage 0.',
    );
  }
  const shape = hasRequiredPlanObjectShape(rawPlan);
  if (!shape.mint) {
    block(blockers, 'PLAN_MINT_CONFIGURATION_INVALID', 'The plan mint configuration must be an object.');
  }
  if (!shape.ata) {
    block(blockers, 'PLAN_ATA_CONFIGURATION_INVALID', 'The plan project token ATA configuration must be an object.');
  }
  if (!shape.destination) {
    block(blockers, 'PLAN_DESTINATION_INVALID', 'The plan initial mint destination configuration must be an object.');
  }
  if (!shape.cleanup) {
    block(blockers, 'PLAN_CLEANUP_CONFIGURATION_INVALID', 'The plan cleanup configuration must be an object.');
  }
  if (!shape.manifest) {
    block(blockers, 'PLAN_MANIFEST_RECORD_INVALID', 'The plan standalone manifest record must contain all required objects.');
  }
  if (blockers.length > 0) return report(blockers);

  const plan = rawPlan as unknown as CappedInitialLiquidityTestMintSetupPlan;
  if (plan.schemaVersion !== 1) {
    block(blockers, 'PLAN_SCHEMA_INVALID', 'The disposable test-mint setup plan schema must be exactly version 1.');
  }
  if (plan.status !== 'UNSIGNED_TEST_MINT_SETUP_PLAN') {
    block(blockers, 'PLAN_NOT_UNSIGNED', 'Stage 0 only accepts an unsigned disposable test-mint setup plan.');
  }
  if (plan.executionAuthorization !== 'NOT_GRANTED') {
    block(
      blockers,
      'PLAN_EXECUTION_AUTHORIZATION_INVALID',
      'The Stage 0 constructor accepts only a plan with no execution authorization.',
    );
  }
  if (plan.cluster !== 'devnet') {
    block(blockers, 'PLAN_CLUSTER_INVALID', 'The disposable test mint is restricted to Devnet.');
  }
  if (
    typeof plan.runId !== 'string' ||
    plan.runId.trim() !== plan.runId ||
    !RUN_ID_PATTERN.test(plan.runId) ||
    plan.runId.toLowerCase() === 'current'
  ) {
    block(blockers, 'PLAN_RUN_ID_INVALID', 'Stage 0 requires a fresh, canonical, non-current run ID.');
  }
  if (!isCanonicalPublicKey(plan.projectWalletAddress) || plan.projectWalletAddress === NATIVE_MINT.toBase58()) {
    block(blockers, 'PLAN_PROJECT_WALLET_INVALID', 'The plan project wallet must be a canonical non-native Solana address.');
  }
  if (!isCanonicalPublicKey(rawInput.payerAddress)) {
    block(blockers, 'PAYER_INVALID', 'The explicit Stage 0 payer must be a canonical Solana public key.');
  } else if (rawInput.payerAddress !== plan.projectWalletAddress) {
    block(
      blockers,
      'PAYER_PROJECT_WALLET_MISMATCH',
      'The Stage 0 payer must exactly equal the disposable-mint plan project wallet.',
    );
  }
  if (!validMintFields(plan, plan.projectWalletAddress)) {
    block(
      blockers,
      'PLAN_MINT_CONFIGURATION_INVALID',
      'The plan must use the fixed six-decimal SPL legacy test mint, fixed supply, project authority, and no freeze authority.',
    );
  }
  if (!validAtaFields(plan, plan.projectWalletAddress)) {
    block(
      blockers,
      'PLAN_ATA_CONFIGURATION_INVALID',
      'The plan project ATA must be a canonical SPL legacy associated token account for this project and mint.',
    );
  }
  if (!validDestinationFields(plan, plan.projectWalletAddress)) {
    block(
      blockers,
      'PLAN_DESTINATION_INVALID',
      'The only permitted Stage 0 mint destination is the project associated token account.',
    );
  }
  if (!hasExactActions(plan.allowedSetupActions)) {
    block(
      blockers,
      'PLAN_ACTION_SEQUENCE_INVALID',
      'Stage 0 must contain exactly the fixed mint creation, initialization, project ATA, and exact-mint actions.',
    );
  }
  if (plan.cleanup.requested !== false || plan.cleanup.executionAuthorization !== 'NOT_GRANTED') {
    block(
      blockers,
      'PLAN_CLEANUP_CONFIGURATION_INVALID',
      'Cleanup is not part of Stage 0 and must remain explicitly unauthorized.',
    );
  }
  if (!validManifestRecord(plan, plan.projectWalletAddress)) {
    block(
      blockers,
      'PLAN_MANIFEST_RECORD_INVALID',
      'The standalone test-mint manifest record must exactly mirror the unsigned plan.',
    );
  }
  if (
    typeof rawInput.mintRentExemptLamports !== 'bigint' ||
    rawInput.mintRentExemptLamports <= 0n ||
    rawInput.mintRentExemptLamports > MAX_SAFE_LAMPORTS
  ) {
    block(
      blockers,
      'MINT_RENT_LAMPORTS_INVALID',
      'Mint rent exemption must be a positive bigint that can be represented safely by the legacy System Program instruction.',
    );
  }
  if (!isCanonicalPublicKey(rawInput.recentBlockhash)) {
    block(
      blockers,
      'RECENT_BLOCKHASH_INVALID',
      'Recent blockhash must be a canonical base58-encoded 32-byte Solana value.',
    );
  }
  if (blockers.length > 0) return report(blockers);

  const projectWallet = new PublicKey(plan.projectWalletAddress);
  const payer = new PublicKey(rawInput.payerAddress as string);
  const mint = new PublicKey(plan.mint.address);
  const projectTokenAta = new PublicKey(plan.projectTokenAta.address);
  const mintRentExemptLamports = rawInput.mintRentExemptLamports as bigint;
  const recentBlockhash = rawInput.recentBlockhash as string;

  try {
    const expectedSeed = deriveCappedInitialLiquidityTestMintSeed(plan.projectWalletAddress, plan.runId);
    const expectedMintAddress = await deriveCappedInitialLiquidityTestMintAddress(
      plan.projectWalletAddress,
      plan.runId,
    );
    const expectedAta = getAssociatedTokenAddressSync(
      mint,
      projectWallet,
      false,
      TOKEN_PROGRAM_ID,
    );
    if (
      plan.mint.seed !== expectedSeed ||
      plan.mint.address !== expectedMintAddress ||
      !mint.equals(new PublicKey(expectedMintAddress)) ||
      !projectTokenAta.equals(expectedAta)
    ) {
      block(
        blockers,
        'PLAN_MINT_DERIVATION_INVALID',
        'The plan mint seed, mint address, and project ATA must exactly match the deterministic project-wallet/run derivation.',
      );
      return report(blockers);
    }
  } catch {
    block(
      blockers,
      'PLAN_MINT_DERIVATION_INVALID',
      'The plan project wallet and run ID could not reproduce the required disposable mint derivation.',
    );
    return report(blockers);
  }

  const validated: ValidatedInputs = {
    plan,
    payer,
    projectWallet,
    mint,
    projectTokenAta,
    recentBlockhash,
    mintRentExemptLamports,
  };
  try {
    const transaction = new Transaction({
      feePayer: payer,
      recentBlockhash,
    }).add(
      SystemProgram.createAccountWithSeed({
        fromPubkey: payer,
        newAccountPubkey: mint,
        basePubkey: projectWallet,
        seed: plan.mint.seed,
        lamports: Number(mintRentExemptLamports),
        space: MINT_SIZE,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMintInstruction(
        mint,
        CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS,
        projectWallet,
        null,
        TOKEN_PROGRAM_ID,
      ),
      createAssociatedTokenAccountIdempotentInstruction(
        payer,
        projectTokenAta,
        projectWallet,
        mint,
        TOKEN_PROGRAM_ID,
        ASSOCIATED_TOKEN_PROGRAM_ID,
      ),
      createMintToInstruction(
        mint,
        projectTokenAta,
        projectWallet,
        CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
        [],
        TOKEN_PROGRAM_ID,
      ),
    );
    const constructionIssue = verifyConstructedTransaction(transaction, validated);
    if (constructionIssue !== null) {
      block(blockers, 'CONSTRUCTED_TRANSACTION_INVALID', constructionIssue);
      return report(blockers);
    }
    return report(blockers, transaction, projectWallet.toBase58());
  } catch (error) {
    block(
      blockers,
      'TRANSACTION_BUILD_FAILED',
      `The unsigned Stage 0 transaction could not be constructed: ${String(error)}`,
    );
    return report(blockers);
  }
}
