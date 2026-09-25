/**
 * Read-only fact collection boundary for the capped Devnet Stage 0 review.
 *
 * This module deliberately owns neither a Solana Connection nor any custody,
 * signer, transaction-submission, database, or filesystem capability.  A
 * production adapter may implement the narrow interface below with public
 * RPC reads, but it must not be given a broader client.  This collector only
 * turns those injected reads into the exact public facts consumed by the
 * existing pure review gate; it never grants execution authorization.
 *
 * Exact future RPC mapping (all reads):
 * - getGenesisHash                -> Connection.getGenesisHash()
 * - getBalanceLamports            -> Connection.getBalance(publicKey)
 * - getAccountAllocation          -> Connection.getAccountInfo(publicKey)
 * - getLatestBlockhash            -> Connection.getLatestBlockhash()
 * - getRentExemptLamports         -> Connection.getMinimumBalanceForRentExemption()
 *                                    with MINT_SIZE or ACCOUNT_SIZE
 * - getFeeLamportsForMessage      -> Connection.getFeeForMessage()
 *
 * Run freshness/cleanliness remains a separate durable-state question, and
 * the future signer's public address remains a separate custody-identity
 * question.  Neither can be proved by public RPC reads.
 */

import {
  reviewCappedInitialLiquidityStage0,
  type CappedInitialLiquidityStage0ObservedFacts,
  type CappedInitialLiquidityStage0ReviewReport,
} from './cappedInitialLiquidityStage0Review.js';
import { buildCappedInitialLiquidityTestMintTransaction } from './cappedInitialLiquidityTestMintTransaction.js';
import type { CappedInitialLiquidityTestMintSetupPlan } from './cappedInitialLiquidityTestMintPlan.js';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_RPC_CALLS = Object.freeze([
  'getGenesisHash',
  'getBalanceLamports',
  'getAccountAllocation',
  'getLatestBlockhash',
  'getRentExemptLamports',
  'getFeeLamportsForMessage',
] as const);

/** The only two account-state answers Stage 0 needs from a public RPC reader. */
export type CappedInitialLiquidityStage0AccountAllocation = 'UNALLOCATED' | 'ALLOCATED';

/** The concrete RPC adapter maps these to SPL legacy MINT_SIZE and ACCOUNT_SIZE. */
export type CappedInitialLiquidityStage0RentAccount =
  | 'SPL_LEGACY_MINT'
  | 'SPL_LEGACY_TOKEN_ACCOUNT';

/**
 * The adapter must obtain this from a latest-blockhash read immediately before
 * it returns.  The boolean is deliberately not inferred from a caller-supplied
 * string; an adapter that cannot make that assertion must fail its read.
 */
export type CappedInitialLiquidityStage0RecentBlockhash = Readonly<{
  value: string;
  isRecent: true;
}>;

/**
 * Deliberately narrow public-read capability.  There are no methods for
 * signing, simulating, submitting, confirming, airdropping, or changing a
 * chain account.  The fee method receives only a freshly built unsigned
 * message and returns a quote; it cannot alter that message or authorize it.
 */
export type CappedInitialLiquidityStage0ReadOnlyFactsRpc = Readonly<{
  getGenesisHash(): Promise<string>;
  getBalanceLamports(publicAddress: string): Promise<bigint>;
  getAccountAllocation(
    publicAddress: string,
  ): Promise<CappedInitialLiquidityStage0AccountAllocation>;
  getLatestBlockhash(): Promise<CappedInitialLiquidityStage0RecentBlockhash>;
  getRentExemptLamports(kind: CappedInitialLiquidityStage0RentAccount): Promise<bigint>;
  /** null means the node could not quote the exact message. */
  getFeeLamportsForMessage(message: Uint8Array): Promise<bigint | null>;
}>;

/**
 * Values supplied by trusted durable-state and custody-identity boundaries.
 * They are intentionally not accepted from a Telegram callback or public RPC.
 */
export type CappedInitialLiquidityStage0ReadOnlyFactsRequest = Readonly<{
  plan: CappedInitialLiquidityTestMintSetupPlan;
  signerPublicAddress: string;
  run: Readonly<{
    runId: string;
    isFresh: boolean;
    isClean: boolean;
  }>;
}>;

export type CappedInitialLiquidityStage0ReadOnlyFactsBlockerCode =
  | 'INPUT_INVALID'
  | 'RPC_ADAPTER_INVALID'
  | 'RUN_ID_MISMATCH'
  | 'RUN_NOT_FRESH'
  | 'RUN_NOT_CLEAN'
  | 'GENESIS_HASH_UNAVAILABLE'
  | 'WALLET_BALANCE_UNAVAILABLE'
  | 'MINT_ALLOCATION_UNAVAILABLE'
  | 'PROJECT_ATA_ALLOCATION_UNAVAILABLE'
  | 'RECENT_BLOCKHASH_UNAVAILABLE'
  | 'MINT_RENT_UNAVAILABLE'
  | 'PROJECT_ATA_RENT_UNAVAILABLE'
  | 'UNSIGNED_FEE_MESSAGE_BLOCKED'
  | 'UNSIGNED_FEE_MESSAGE_INVALID'
  | 'FEE_QUOTE_UNAVAILABLE'
  | 'REVIEW_BLOCKED';

export type CappedInitialLiquidityStage0ReadOnlyFactsBlocker = Readonly<{
  code: CappedInitialLiquidityStage0ReadOnlyFactsBlockerCode;
  message: string;
}>;

/**
 * READY means only that fresh public facts passed the pure Stage 0 review.
 * It remains strictly NOT_GRANTED and is suitable solely as input to a later,
 * separately authenticated approval workflow.
 */
export type CappedInitialLiquidityStage0ReadOnlyFactsReport = Readonly<{
  status: 'READY' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  observed: CappedInitialLiquidityStage0ObservedFacts | null;
  review: CappedInitialLiquidityStage0ReviewReport | null;
  blockers: readonly CappedInitialLiquidityStage0ReadOnlyFactsBlocker[];
}>;

type UnknownRecord = Record<string, unknown>;

type ParsedRequest = Readonly<{
  plan: CappedInitialLiquidityTestMintSetupPlan;
  signerPublicAddress: string;
  run: Readonly<{ runId: string; isFresh: boolean; isClean: boolean }>;
  projectWalletAddress: string;
  mintAddress: string;
  projectTokenAtaAddress: string;
}>;

type ReadResult<T> =
  | Readonly<{ ok: true; value: T }>
  | Readonly<{ ok: false }>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function validNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function validNonNegativeBigint(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n;
}

function validPositiveBigint(value: unknown): value is bigint {
  return typeof value === 'bigint' && value > 0n;
}

function allocation(value: unknown): CappedInitialLiquidityStage0AccountAllocation | null {
  return value === 'UNALLOCATED' || value === 'ALLOCATED' ? value : null;
}

function recentBlockhash(value: unknown): CappedInitialLiquidityStage0RecentBlockhash | null {
  const candidate = asRecord(value);
  return candidate !== null && validNonEmptyString(candidate.value) && candidate.isRecent === true
    ? Object.freeze({ value: candidate.value, isRecent: true })
    : null;
}

function block(
  blockers: CappedInitialLiquidityStage0ReadOnlyFactsBlocker[],
  code: CappedInitialLiquidityStage0ReadOnlyFactsBlockerCode,
  message: string,
): void {
  blockers.push(Object.freeze({ code, message }));
}

function report(
  blockers: readonly CappedInitialLiquidityStage0ReadOnlyFactsBlocker[],
  observed: CappedInitialLiquidityStage0ObservedFacts | null = null,
  review: CappedInitialLiquidityStage0ReviewReport | null = null,
): CappedInitialLiquidityStage0ReadOnlyFactsReport {
  return Object.freeze({
    status: blockers.length === 0 && observed !== null && review !== null ? 'READY' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    observed,
    review,
    blockers: Object.freeze([...blockers]),
  });
}

function parseRequest(
  value: unknown,
  blockers: CappedInitialLiquidityStage0ReadOnlyFactsBlocker[],
): ParsedRequest | null {
  const request = asRecord(value);
  const plan = asRecord(request?.plan);
  const mint = asRecord(plan?.mint);
  const projectTokenAta = asRecord(plan?.projectTokenAta);
  const run = asRecord(request?.run);
  if (
    request === null ||
    plan === null ||
    mint === null ||
    projectTokenAta === null ||
    run === null ||
    !validNonEmptyString(plan.projectWalletAddress) ||
    !validNonEmptyString(plan.runId) ||
    !validNonEmptyString(mint.address) ||
    !validNonEmptyString(projectTokenAta.address) ||
    !validNonEmptyString(request.signerPublicAddress) ||
    !validNonEmptyString(run.runId) ||
    typeof run.isFresh !== 'boolean' ||
    typeof run.isClean !== 'boolean'
  ) {
    block(
      blockers,
      'INPUT_INVALID',
      'Stage 0 read-only fact collection requires a complete unsigned plan, public signer address, and durable run facts.',
    );
    return null;
  }
  if (run.runId !== plan.runId) {
    block(blockers, 'RUN_ID_MISMATCH', 'Durable run facts must name the exact Stage 0 plan run ID.');
  }
  if (run.isFresh !== true) {
    block(blockers, 'RUN_NOT_FRESH', 'The durable run gate did not establish a fresh Stage 0 run.');
  }
  if (run.isClean !== true) {
    block(blockers, 'RUN_NOT_CLEAN', 'The durable run gate did not establish a clean Stage 0 run.');
  }
  if (blockers.length > 0) return null;
  return Object.freeze({
    plan: request.plan as CappedInitialLiquidityTestMintSetupPlan,
    signerPublicAddress: request.signerPublicAddress,
    run: Object.freeze({ runId: run.runId, isFresh: true, isClean: true }),
    projectWalletAddress: plan.projectWalletAddress,
    mintAddress: mint.address,
    projectTokenAtaAddress: projectTokenAta.address,
  });
}

function isReadOnlyFactsRpc(value: unknown): value is CappedInitialLiquidityStage0ReadOnlyFactsRpc {
  const rpc = asRecord(value);
  return rpc !== null &&
    typeof rpc.getGenesisHash === 'function' &&
    typeof rpc.getBalanceLamports === 'function' &&
    typeof rpc.getAccountAllocation === 'function' &&
    typeof rpc.getLatestBlockhash === 'function' &&
    typeof rpc.getRentExemptLamports === 'function' &&
    typeof rpc.getFeeLamportsForMessage === 'function';
}

async function read<T>(operation: () => Promise<T>): Promise<ReadResult<T>> {
  try {
    return Object.freeze({ ok: true, value: await operation() });
  } catch {
    return Object.freeze({ ok: false });
  }
}

/**
 * Collect all public facts necessary for an exact Stage 0 review.  The only
 * external effects are calls through the supplied read-only interface; this
 * function itself contains no network client or mutable-chain operation.
 */
export async function collectCappedInitialLiquidityStage0ReadOnlyFacts(
  rpc: CappedInitialLiquidityStage0ReadOnlyFactsRpc | unknown,
  input: CappedInitialLiquidityStage0ReadOnlyFactsRequest | unknown,
): Promise<CappedInitialLiquidityStage0ReadOnlyFactsReport> {
  const blockers: CappedInitialLiquidityStage0ReadOnlyFactsBlocker[] = [];
  const request = parseRequest(input, blockers);
  if (request === null) return report(blockers);
  if (!isReadOnlyFactsRpc(rpc)) {
    block(
      blockers,
      'RPC_ADAPTER_INVALID',
      'Stage 0 requires the complete narrow read-only RPC facts interface.',
    );
    return report(blockers);
  }

  const [genesis, balance, mintAllocation, ataAllocation, blockhash, mintRent, ataRent] =
    await Promise.all([
      read(() => rpc.getGenesisHash()),
      read(() => rpc.getBalanceLamports(request.projectWalletAddress)),
      read(() => rpc.getAccountAllocation(request.mintAddress)),
      read(() => rpc.getAccountAllocation(request.projectTokenAtaAddress)),
      read(() => rpc.getLatestBlockhash()),
      read(() => rpc.getRentExemptLamports('SPL_LEGACY_MINT')),
      read(() => rpc.getRentExemptLamports('SPL_LEGACY_TOKEN_ACCOUNT')),
    ]);

  const genesisHash = genesis.ok && validNonEmptyString(genesis.value) ? genesis.value : null;
  if (genesisHash === null) {
    block(blockers, 'GENESIS_HASH_UNAVAILABLE', 'The read-only RPC did not return a usable genesis hash.');
  }

  const walletBalanceLamports = balance.ok && validNonNegativeBigint(balance.value)
    ? balance.value
    : null;
  if (walletBalanceLamports === null) {
    block(blockers, 'WALLET_BALANCE_UNAVAILABLE', 'The read-only RPC did not return a non-negative wallet balance in lamports.');
  }

  const mintAccountAllocation = mintAllocation.ok ? allocation(mintAllocation.value) : null;
  if (mintAccountAllocation === null) {
    block(blockers, 'MINT_ALLOCATION_UNAVAILABLE', 'The read-only RPC did not return the deterministic mint allocation state.');
  }

  const projectTokenAtaAllocation = ataAllocation.ok ? allocation(ataAllocation.value) : null;
  if (projectTokenAtaAllocation === null) {
    block(blockers, 'PROJECT_ATA_ALLOCATION_UNAVAILABLE', 'The read-only RPC did not return the project ATA allocation state.');
  }

  const freshBlockhash = blockhash.ok ? recentBlockhash(blockhash.value) : null;
  if (freshBlockhash === null) {
    block(blockers, 'RECENT_BLOCKHASH_UNAVAILABLE', 'The read-only RPC did not return a fresh recent blockhash.');
  }

  const mintAccountRentLamports = mintRent.ok && validPositiveBigint(mintRent.value)
    ? mintRent.value
    : null;
  if (mintAccountRentLamports === null) {
    block(blockers, 'MINT_RENT_UNAVAILABLE', 'The read-only RPC did not return positive SPL mint rent in lamports.');
  }

  const projectTokenAtaRentLamports = ataRent.ok && validPositiveBigint(ataRent.value)
    ? ataRent.value
    : null;
  if (projectTokenAtaRentLamports === null) {
    block(blockers, 'PROJECT_ATA_RENT_UNAVAILABLE', 'The read-only RPC did not return positive SPL token-account rent in lamports.');
  }

  if (
    blockers.length > 0 ||
    genesisHash === null ||
    walletBalanceLamports === null ||
    mintAccountAllocation === null ||
    projectTokenAtaAllocation === null ||
    freshBlockhash === null ||
    mintAccountRentLamports === null ||
    projectTokenAtaRentLamports === null
  ) {
    return report(blockers);
  }

  let message: Uint8Array;
  try {
    const built = await buildCappedInitialLiquidityTestMintTransaction({
      plan: request.plan,
      payerAddress: request.projectWalletAddress,
      recentBlockhash: freshBlockhash.value,
      mintRentExemptLamports: mintAccountRentLamports,
    });
    const transaction = built.transaction;
    const wasInitiallyUnsigned = transaction !== null &&
      transaction.signatures.length === 0 &&
      transaction.signature === null;
    if (
      built.status !== 'READY' ||
      built.executionAuthorization !== 'NOT_GRANTED' ||
      transaction === null ||
      built.requiredSignerAddress !== request.projectWalletAddress ||
      !wasInitiallyUnsigned
    ) {
      block(
        blockers,
        'UNSIGNED_FEE_MESSAGE_BLOCKED',
        'The fixed Stage 0 plan could not produce its exact unsigned fee-quote message.',
      );
      return report(blockers);
    }
    message = Uint8Array.from(transaction.serializeMessage());
    if (message.length === 0) {
      block(blockers, 'UNSIGNED_FEE_MESSAGE_INVALID', 'The exact unsigned Stage 0 fee-quote message was empty.');
      return report(blockers);
    }
  } catch {
    block(blockers, 'UNSIGNED_FEE_MESSAGE_BLOCKED', 'The fixed Stage 0 plan could not produce an unsigned fee-quote message.');
    return report(blockers);
  }

  const fee = await read(() => rpc.getFeeLamportsForMessage(Uint8Array.from(message)));
  const feeLamports = fee.ok && validPositiveBigint(fee.value) ? fee.value : null;
  if (feeLamports === null) {
    block(blockers, 'FEE_QUOTE_UNAVAILABLE', 'The read-only RPC did not return a positive fee quote for the exact Stage 0 message.');
    return report(blockers);
  }

  const observed: CappedInitialLiquidityStage0ObservedFacts = Object.freeze({
    genesisHash,
    signerPublicAddress: request.signerPublicAddress,
    run: Object.freeze({ ...request.run }),
    mint: Object.freeze({ address: request.mintAddress, isUnallocated: mintAccountAllocation === 'UNALLOCATED' }),
    projectTokenAta: Object.freeze({
      address: request.projectTokenAtaAddress,
      isUnallocated: projectTokenAtaAllocation === 'UNALLOCATED',
    }),
    walletBalanceLamports,
    quote: Object.freeze({
      mintAccountRentLamports,
      projectTokenAtaRentLamports,
      feeLamports,
      blockhash: freshBlockhash.value,
    }),
    recentBlockhash: Object.freeze({ ...freshBlockhash }),
  });

  const review = await reviewCappedInitialLiquidityStage0({ plan: request.plan, observed });
  if (review.status !== 'READY_FOR_HUMAN_REVIEW' || review.blockers.length !== 0) {
    block(
      blockers,
      'REVIEW_BLOCKED',
      `The fresh Stage 0 public facts were rejected (${review.blockers.map((item) => item.code).join(', ')}).`,
    );
    return report(blockers);
  }

  return report(blockers, observed, review);
}
