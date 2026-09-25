/**
 * Stage 0's deliberately narrow signing seam. It rebuilds the reviewed
 * transaction itself, supplies an injected signer only an immutable-by-copy
 * message payload, and never owns an RPC client, custody adapter, database,
 * filesystem, or network submission capability.
 */

import { createHash } from 'node:crypto';
import { Message, PublicKey, Transaction } from '@solana/web3.js';
import {
  buildCappedInitialLiquidityStage0ReviewedTransaction,
  type CappedInitialLiquidityStage0ReviewedTransactionReport,
} from './cappedInitialLiquidityStage0ReviewedTransaction.js';
import type {
  CappedInitialLiquidityStage0ObservedFacts,
  CappedInitialLiquidityStage0ReviewReport,
} from './cappedInitialLiquidityStage0Review.js';
import type { CappedInitialLiquidityTestMintSetupPlan } from './cappedInitialLiquidityTestMintPlan.js';

/**
 * An adapter-facing domain label. The Ed25519 signature covers the Solana
 * message bytes, not this separate field, so a trusted custody adapter must
 * independently validate the label, digest, and durable approval record.
 */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_SIGNING_DOMAIN =
  'CAPPED_DEVNET_STAGE0_TEST_MINT_SETUP_V1' as const;

const APPROVAL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;

export type CappedInitialLiquidityStage0MessageSigningRequest = {
  domain: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_SIGNING_DOMAIN;
  /** A defensive copy of the exact legacy transaction message bytes. */
  message: Uint8Array;
  messageSha256: string;
  requiredSignerAddress: string;
};

/**
 * Intentionally incapable of receiving a Transaction object. A production
 * adapter may implement this contract later; this module neither discovers nor
 * constructs one.
 */
export type CappedInitialLiquidityStage0MessageSigner = {
  publicKey: string;
  signMessage(
    request: CappedInitialLiquidityStage0MessageSigningRequest,
  ): Promise<Uint8Array>;
};

/**
 * A caller-provided, one-stage authorization contract. This pure module does
 * not mistake it for durable human consent or one-use persistence: a future
 * custody boundary must atomically consume a durable approval before invoking
 * a real signer. Every field is nevertheless checked against the freshly
 * rebuilt review and message immediately before the one local signing attempt.
 */
export type CappedInitialLiquidityStage0SignOnlyApproval = {
  schemaVersion: 1;
  kind: 'CAPPED_DEVNET_STAGE0_SIGN_ONLY_APPROVAL';
  /** Future durable approval storage can consume this identifier exactly once. */
  approvalId: string;
  authorization: 'SIGN_ONLY';
  approved: true;
  stage: 'TEST_MINT_SETUP';
  runId: string;
  projectWalletAddress: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
  expiresAtUnixMs: bigint;
};

export type CappedInitialLiquidityStage0SignOnlyInput = {
  plan: CappedInitialLiquidityTestMintSetupPlan;
  observed: CappedInitialLiquidityStage0ObservedFacts;
  priorReview: CappedInitialLiquidityStage0ReviewReport;
  approval: CappedInitialLiquidityStage0SignOnlyApproval;
  signer: CappedInitialLiquidityStage0MessageSigner;
  /** Injected current time keeps this contract deterministic and testable. */
  nowUnixMs: bigint;
};

export type CappedInitialLiquidityStage0SignOnlyBlockerCode =
  | 'INPUT_INVALID'
  | 'REVIEWED_TRANSACTION_BLOCKED'
  | 'REVIEWED_TRANSACTION_INVALID'
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_SCHEMA_INVALID'
  | 'APPROVAL_NOT_APPROVED'
  | 'APPROVAL_STAGE_INVALID'
  | 'APPROVAL_RUN_ID_MISMATCH'
  | 'APPROVAL_PROJECT_WALLET_MISMATCH'
  | 'APPROVAL_REVIEW_DIGEST_MISMATCH'
  | 'APPROVAL_MESSAGE_DIGEST_MISMATCH'
  | 'APPROVAL_DEBIT_CAP_MISMATCH'
  | 'APPROVAL_EXPIRY_INVALID'
  | 'APPROVAL_EXPIRED'
  | 'SIGNER_REQUIRED'
  | 'SIGNER_PUBLIC_KEY_INVALID'
  | 'SIGNER_PROJECT_WALLET_MISMATCH'
  | 'SIGNER_FAILED'
  | 'SIGNATURE_TYPE_INVALID'
  | 'SIGNATURE_LENGTH_INVALID'
  | 'SIGNED_TRANSACTION_MESSAGE_MUTATED'
  | 'SIGNED_TRANSACTION_SIGNATURES_INVALID';

export type CappedInitialLiquidityStage0SignOnlyBlocker = {
  code: CappedInitialLiquidityStage0SignOnlyBlockerCode;
  message: string;
};

export type CappedInitialLiquidityStage0SignOnlyReport = {
  status: 'SIGNED_NOT_BROADCAST' | 'BLOCKED';
  signingAuthorization: 'SIGN_ONLY_APPROVED' | 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED_TO_BROADCAST';
  /** True only after every review, approval, signer, and message gate passed. */
  signAttempted: boolean;
  reviewDigest: string | null;
  messageSha256: string | null;
  requiredSignerAddress: string | null;
  approvalId: string | null;
  /** Present only after one valid signature was attached and verified locally. */
  signedTransaction: Transaction | null;
  blockers: readonly CappedInitialLiquidityStage0SignOnlyBlocker[];
};

type UnknownRecord = Record<string, unknown>;

type ReadyReviewedTransaction = {
  report: CappedInitialLiquidityStage0ReviewedTransactionReport;
  transaction: Transaction;
  runId: string;
  projectWalletAddress: string;
  stage0DebitLamports: bigint;
  message: Uint8Array;
  messageSha256: string;
};

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function hasExactKeys(record: UnknownRecord, expected: readonly string[]): boolean {
  const actual = Object.keys(record).sort();
  const sortedExpected = [...expected].sort();
  return actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index]);
}

function isCanonicalPublicKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() !== value || value.length === 0) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function canonicalApprovalId(value: unknown): string | null {
  const approval = asRecord(value);
  return typeof approval?.approvalId === 'string' && APPROVAL_ID_PATTERN.test(approval.approvalId)
    ? approval.approvalId
    : null;
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

export function digestCappedInitialLiquidityStage0Message(message: Uint8Array): string {
  return `sha256:${createHash('sha256').update(message).digest('hex')}`;
}

function block(
  blockers: CappedInitialLiquidityStage0SignOnlyBlocker[],
  code: CappedInitialLiquidityStage0SignOnlyBlockerCode,
  message: string,
): void {
  blockers.push({ code, message });
}

function result(
  blockers: readonly CappedInitialLiquidityStage0SignOnlyBlocker[],
  options: {
    signAttempted?: boolean;
    reviewDigest?: string | null;
    messageSha256?: string | null;
    requiredSignerAddress?: string | null;
    approvalId?: string | null;
    signedTransaction?: Transaction | null;
  } = {},
): CappedInitialLiquidityStage0SignOnlyReport {
  const signed = blockers.length === 0;
  return {
    status: signed ? 'SIGNED_NOT_BROADCAST' : 'BLOCKED',
    signingAuthorization: signed ? 'SIGN_ONLY_APPROVED' : 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED_TO_BROADCAST',
    signAttempted: options.signAttempted ?? false,
    reviewDigest: options.reviewDigest ?? null,
    messageSha256: options.messageSha256 ?? null,
    requiredSignerAddress: options.requiredSignerAddress ?? null,
    approvalId: options.approvalId ?? null,
    signedTransaction: signed ? options.signedTransaction ?? null : null,
    blockers,
  };
}

function readyReviewedTransaction(
  report: CappedInitialLiquidityStage0ReviewedTransactionReport,
  plan: unknown,
  blockers: CappedInitialLiquidityStage0SignOnlyBlocker[],
): ReadyReviewedTransaction | null {
  const rawPlan = asRecord(plan);
  const runId = rawPlan?.runId;
  const projectWalletAddress = rawPlan?.projectWalletAddress;
  const verifiedReview = report.verifiedReview;
  const transaction = report.transaction;
  const stage0DebitLamports = verifiedReview?.budget.stage0DebitLamports;
  const requiredSignerAddress = report.requiredSignerAddress;

  if (report.status !== 'READY_FOR_HUMAN_REVIEW' || report.blockers.length !== 0) {
    block(
      blockers,
      'REVIEWED_TRANSACTION_BLOCKED',
      'Fresh Stage 0 review and transaction construction did not produce a ready reviewed transaction.',
    );
    return null;
  }
  if (
    report.executionAuthorization !== 'NOT_GRANTED' ||
    verifiedReview === null ||
    verifiedReview.status !== 'READY_FOR_HUMAN_REVIEW' ||
    verifiedReview.executionAuthorization !== 'NOT_GRANTED' ||
    verifiedReview.blockers.length !== 0 ||
    report.reviewDigest !== verifiedReview.reviewDigest ||
    !(transaction instanceof Transaction) ||
    !isCanonicalPublicKey(projectWalletAddress) ||
    typeof runId !== 'string' ||
    !isCanonicalPublicKey(requiredSignerAddress) ||
    requiredSignerAddress !== projectWalletAddress ||
    typeof stage0DebitLamports !== 'bigint' ||
    stage0DebitLamports <= 0n
  ) {
    block(
      blockers,
      'REVIEWED_TRANSACTION_INVALID',
      'The reviewed Stage 0 result did not retain its unsigned one-wallet transaction contract.',
    );
    return null;
  }

  try {
    if (transaction.signatures.length !== 0 || transaction.signature !== null) {
      block(
        blockers,
        'REVIEWED_TRANSACTION_INVALID',
        'The finalizer result was not initially an unsigned legacy transaction.',
      );
      return null;
    }
    const message = Uint8Array.from(transaction.serializeMessage());
    const compiled = transaction.compileMessage();
    if (
      transaction.signature !== null ||
      message.length === 0 ||
      compiled.header.numRequiredSignatures !== 1 ||
      !compiled.accountKeys[0]?.equals(new PublicKey(requiredSignerAddress))
    ) {
      block(
        blockers,
        'REVIEWED_TRANSACTION_INVALID',
        'The finalizer result was not the exact unsigned legacy transaction for the reviewed project wallet.',
      );
      return null;
    }
    return {
      report,
      transaction,
      runId,
      projectWalletAddress,
      stage0DebitLamports,
      message,
      messageSha256: digestCappedInitialLiquidityStage0Message(message),
    };
  } catch {
    block(
      blockers,
      'REVIEWED_TRANSACTION_INVALID',
      'The finalizer result could not be serialized as the reviewed legacy transaction message.',
    );
    return null;
  }
}

function validateApproval(
  approval: unknown,
  nowUnixMs: unknown,
  reviewed: ReadyReviewedTransaction,
  blockers: CappedInitialLiquidityStage0SignOnlyBlocker[],
): void {
  if (approval === undefined || approval === null) {
    block(blockers, 'APPROVAL_REQUIRED', 'A separate, explicit Stage 0 sign-only approval is required.');
    return;
  }
  const rawApproval = asRecord(approval);
  if (
    rawApproval === null ||
    !hasExactKeys(rawApproval, [
      'schemaVersion',
      'kind',
      'approvalId',
      'authorization',
      'approved',
      'stage',
      'runId',
      'projectWalletAddress',
      'reviewDigest',
      'messageSha256',
      'maxStage0DebitLamports',
      'expiresAtUnixMs',
    ]) ||
    rawApproval.schemaVersion !== 1 ||
    rawApproval.kind !== 'CAPPED_DEVNET_STAGE0_SIGN_ONLY_APPROVAL' ||
    typeof rawApproval.approvalId !== 'string' ||
    !APPROVAL_ID_PATTERN.test(rawApproval.approvalId) ||
    rawApproval.authorization !== 'SIGN_ONLY'
  ) {
    block(blockers, 'APPROVAL_SCHEMA_INVALID', 'The Stage 0 approval must use the exact narrow sign-only schema.');
    return;
  }
  if (rawApproval.approved !== true) {
    block(blockers, 'APPROVAL_NOT_APPROVED', 'The Stage 0 sign-only approval must be explicitly approved.');
  }
  if (rawApproval.stage !== 'TEST_MINT_SETUP') {
    block(blockers, 'APPROVAL_STAGE_INVALID', 'The approval may authorize only the disposable test-mint setup stage.');
  }
  if (rawApproval.runId !== reviewed.runId) {
    block(blockers, 'APPROVAL_RUN_ID_MISMATCH', 'The approval run ID does not match the freshly reviewed Stage 0 plan.');
  }
  if (rawApproval.projectWalletAddress !== reviewed.projectWalletAddress) {
    block(
      blockers,
      'APPROVAL_PROJECT_WALLET_MISMATCH',
      'The approval project wallet does not match the freshly reviewed Stage 0 plan.',
    );
  }
  if (rawApproval.reviewDigest !== reviewed.report.reviewDigest) {
    block(blockers, 'APPROVAL_REVIEW_DIGEST_MISMATCH', 'The approval does not bind the fresh reviewed Stage 0 digest.');
  }
  if (rawApproval.messageSha256 !== reviewed.messageSha256) {
    block(blockers, 'APPROVAL_MESSAGE_DIGEST_MISMATCH', 'The approval does not bind the exact reviewed transaction message.');
  }
  if (
    typeof rawApproval.maxStage0DebitLamports !== 'bigint' ||
    rawApproval.maxStage0DebitLamports !== reviewed.stage0DebitLamports
  ) {
    block(
      blockers,
      'APPROVAL_DEBIT_CAP_MISMATCH',
      'The approval maximum must exactly equal the fresh reviewed Stage 0 debit in lamports.',
    );
  }
  if (
    typeof nowUnixMs !== 'bigint' ||
    nowUnixMs < 0n ||
    typeof rawApproval.expiresAtUnixMs !== 'bigint' ||
    rawApproval.expiresAtUnixMs < 0n
  ) {
    block(blockers, 'APPROVAL_EXPIRY_INVALID', 'Approval expiry and the supplied current time must be non-negative bigint milliseconds.');
  } else if (rawApproval.expiresAtUnixMs <= nowUnixMs) {
    block(blockers, 'APPROVAL_EXPIRED', 'The Stage 0 sign-only approval has expired.');
  }
}

function validSigner(
  signer: unknown,
  requiredSignerAddress: string,
  blockers: CappedInitialLiquidityStage0SignOnlyBlocker[],
): CappedInitialLiquidityStage0MessageSigner | null {
  const rawSigner = asRecord(signer);
  if (rawSigner === null || typeof rawSigner.signMessage !== 'function') {
    block(blockers, 'SIGNER_REQUIRED', 'A narrow Stage 0 message signer is required after all review gates pass.');
    return null;
  }
  if (!isCanonicalPublicKey(rawSigner.publicKey)) {
    block(blockers, 'SIGNER_PUBLIC_KEY_INVALID', 'The supplied Stage 0 signer public key is not canonical.');
    return null;
  }
  if (rawSigner.publicKey !== requiredSignerAddress) {
    block(blockers, 'SIGNER_PROJECT_WALLET_MISMATCH', 'The supplied signer must exactly equal the reviewed project wallet.');
    return null;
  }
  return rawSigner as unknown as CappedInitialLiquidityStage0MessageSigner;
}

function rebuildUnsignedLegacyTransaction(
  reviewed: ReadyReviewedTransaction,
  blockers: CappedInitialLiquidityStage0SignOnlyBlocker[],
): Transaction | null {
  try {
    const rebuilt = Transaction.populate(Message.from(reviewed.message));
    if (!sameBytes(Uint8Array.from(rebuilt.serializeMessage()), reviewed.message)) {
      block(
        blockers,
        'REVIEWED_TRANSACTION_INVALID',
        'The reviewed legacy message could not be rebuilt without changing a byte.',
      );
      return null;
    }
    return rebuilt;
  } catch {
    block(
      blockers,
      'REVIEWED_TRANSACTION_INVALID',
      'The reviewed legacy message could not be rebuilt for local signature attachment.',
    );
    return null;
  }
}

function validSignedTransaction(
  transaction: Transaction,
  reviewed: ReadyReviewedTransaction,
  signature: Uint8Array,
): boolean {
  try {
    const expectedPublicKey = new PublicKey(reviewed.projectWalletAddress);
    const message = Uint8Array.from(transaction.serializeMessage());
    const entry = transaction.signatures[0];
    return sameBytes(message, reviewed.message) &&
      transaction.signatures.length === 1 &&
      entry !== undefined &&
      entry.publicKey.equals(expectedPublicKey) &&
      entry.signature !== null &&
      sameBytes(Uint8Array.from(entry.signature), signature) &&
      transaction.verifySignatures();
  } catch {
    return false;
  }
}

/**
 * Perform exactly one local signature attachment after recomputing the prior
 * review and binding an explicit approval to the exact message hash. This
 * returns a signed transaction object only; it has no network submission path.
 */
export async function signCappedInitialLiquidityStage0(
  input: CappedInitialLiquidityStage0SignOnlyInput | unknown,
): Promise<CappedInitialLiquidityStage0SignOnlyReport> {
  const rawInput = asRecord(input);
  const blockers: CappedInitialLiquidityStage0SignOnlyBlocker[] = [];
  if (rawInput === null) {
    block(blockers, 'INPUT_INVALID', 'Stage 0 sign-only input must be an object.');
    return result(blockers);
  }
  const approvalId = canonicalApprovalId(rawInput.approval);

  let finalizer: CappedInitialLiquidityStage0ReviewedTransactionReport;
  try {
    finalizer = await buildCappedInitialLiquidityStage0ReviewedTransaction({
      plan: rawInput.plan,
      observed: rawInput.observed,
      priorReview: rawInput.priorReview,
    });
  } catch {
    block(blockers, 'REVIEWED_TRANSACTION_BLOCKED', 'The Stage 0 reviewed-transaction finalizer failed closed.');
    return result(blockers);
  }

  const reviewed = readyReviewedTransaction(finalizer, rawInput.plan, blockers);
  if (reviewed === null) {
    return result(blockers, { reviewDigest: finalizer.reviewDigest ?? null });
  }
  validateApproval(rawInput.approval, rawInput.nowUnixMs, reviewed, blockers);
  const signer = validSigner(rawInput.signer, reviewed.projectWalletAddress, blockers);
  if (blockers.length > 0 || signer === null) {
    return result(blockers, {
      reviewDigest: reviewed.report.reviewDigest,
      messageSha256: reviewed.messageSha256,
      requiredSignerAddress: reviewed.projectWalletAddress,
      approvalId,
    });
  }

  const transaction = rebuildUnsignedLegacyTransaction(reviewed, blockers);
  if (transaction === null) {
    return result(blockers, {
      reviewDigest: reviewed.report.reviewDigest,
      messageSha256: reviewed.messageSha256,
      requiredSignerAddress: reviewed.projectWalletAddress,
      approvalId,
    });
  }

  let signature: Uint8Array;
  try {
    signature = await signer.signMessage({
      domain: CAPPED_INITIAL_LIQUIDITY_STAGE0_SIGNING_DOMAIN,
      message: Uint8Array.from(reviewed.message),
      messageSha256: reviewed.messageSha256,
      requiredSignerAddress: reviewed.projectWalletAddress,
    });
  } catch {
    block(blockers, 'SIGNER_FAILED', 'The Stage 0 message signer did not return a signature.');
    return result(blockers, {
      signAttempted: true,
      reviewDigest: reviewed.report.reviewDigest,
      messageSha256: reviewed.messageSha256,
      requiredSignerAddress: reviewed.projectWalletAddress,
      approvalId,
    });
  }
  if (!(signature instanceof Uint8Array)) {
    block(blockers, 'SIGNATURE_TYPE_INVALID', 'The Stage 0 message signer must return a Uint8Array signature.');
  } else if (signature.byteLength !== 64) {
    block(blockers, 'SIGNATURE_LENGTH_INVALID', 'The Stage 0 message signer must return one 64-byte Ed25519 signature.');
  }
  if (blockers.length > 0) {
    return result(blockers, {
      signAttempted: true,
      reviewDigest: reviewed.report.reviewDigest,
      messageSha256: reviewed.messageSha256,
      requiredSignerAddress: reviewed.projectWalletAddress,
      approvalId,
    });
  }

  try {
    transaction.addSignature(new PublicKey(reviewed.projectWalletAddress), Buffer.from(signature));
  } catch {
    block(blockers, 'SIGNED_TRANSACTION_SIGNATURES_INVALID', 'The signature could not be attached to the reviewed legacy transaction.');
  }
  if (!sameBytes(Uint8Array.from(transaction.serializeMessage()), reviewed.message)) {
    block(blockers, 'SIGNED_TRANSACTION_MESSAGE_MUTATED', 'Signature attachment changed the reviewed transaction message bytes.');
  }
  if (blockers.length === 0 && !validSignedTransaction(transaction, reviewed, signature)) {
    block(
      blockers,
      'SIGNED_TRANSACTION_SIGNATURES_INVALID',
      'The signed Stage 0 transaction did not retain exactly one valid project-wallet signature.',
    );
  }
  return result(blockers, {
    signAttempted: true,
    reviewDigest: reviewed.report.reviewDigest,
    messageSha256: reviewed.messageSha256,
    requiredSignerAddress: reviewed.projectWalletAddress,
    approvalId,
    signedTransaction: transaction,
  });
}
