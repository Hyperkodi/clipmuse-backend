/**
 * Pure preparation for durable Stage 0 approvals. It rebuilds the exact
 * reviewed unsigned transaction and derives the values an approval may bind.
 * It owns no database, signer, RPC client, filesystem, or broadcast path.
 */

import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import {
  buildCappedInitialLiquidityStage0ReviewedTransaction,
  type CappedInitialLiquidityStage0ReviewedTransactionBlocker,
} from './cappedInitialLiquidityStage0ReviewedTransaction.js';
import type {
  CappedInitialLiquidityStage0ObservedFacts,
  CappedInitialLiquidityStage0ReviewReport,
} from './cappedInitialLiquidityStage0Review.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
  canonicalizeCappedInitialLiquidityStage0ApprovalPayload,
  type CappedInitialLiquidityStage0ApprovalPayload,
} from './cappedInitialLiquidityStage0ApprovalState.js';
import type { CappedInitialLiquidityTestMintSetupPlan } from './cappedInitialLiquidityTestMintPlan.js';

export type CappedInitialLiquidityStage0ReviewedApprovalScope = Readonly<{
  runId: string;
  projectWalletAddress: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
}>;

export type CappedInitialLiquidityStage0ApprovalPreparationInput = Readonly<{
  plan: CappedInitialLiquidityTestMintSetupPlan;
  observed: CappedInitialLiquidityStage0ObservedFacts;
  priorReview: CappedInitialLiquidityStage0ReviewReport;
}>;

export type CappedInitialLiquidityStage0ApprovalPreparationBlocker = Readonly<{
  code: 'INPUT_INVALID' | 'REVIEWED_TRANSACTION_BLOCKED' | 'REVIEWED_TRANSACTION_INVALID' | 'PAYLOAD_INVALID';
  message: string;
}>;

export type CappedInitialLiquidityStage0ApprovalPreparationReport = Readonly<{
  status: 'READY' | 'BLOCKED';
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope | null;
  blockers: readonly CappedInitialLiquidityStage0ApprovalPreparationBlocker[];
}>;

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function block(
  blockers: CappedInitialLiquidityStage0ApprovalPreparationBlocker[],
  code: CappedInitialLiquidityStage0ApprovalPreparationBlocker['code'],
  message: string,
): void {
  blockers.push(Object.freeze({ code, message }));
}

function report(
  blockers: readonly CappedInitialLiquidityStage0ApprovalPreparationBlocker[],
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope | null = null,
): CappedInitialLiquidityStage0ApprovalPreparationReport {
  return Object.freeze({
    status: blockers.length === 0 && scope !== null ? 'READY' : 'BLOCKED',
    scope,
    blockers: Object.freeze([...blockers]),
  });
}

function digestMessage(message: Uint8Array): string {
  return `sha256:${createHash('sha256').update(message).digest('hex')}`;
}

function blockedByReviewedTransaction(
  blockers: CappedInitialLiquidityStage0ApprovalPreparationBlocker[],
  reviewedBlockers: readonly CappedInitialLiquidityStage0ReviewedTransactionBlocker[],
): void {
  const details = reviewedBlockers.map((item) => item.code).join(', ');
  block(
    blockers,
    'REVIEWED_TRANSACTION_BLOCKED',
    details.length > 0
      ? `The fresh Stage 0 reviewed transaction was blocked (${details}).`
      : 'The fresh Stage 0 reviewed transaction was blocked.',
  );
}

/**
 * Recompute the review and exact unsigned message. A caller cannot supply a
 * digest, debit cap, wallet, or run ID in place of this derivation.
 */
export async function prepareCappedInitialLiquidityStage0Approval(
  input: CappedInitialLiquidityStage0ApprovalPreparationInput | unknown,
): Promise<CappedInitialLiquidityStage0ApprovalPreparationReport> {
  const rawInput = asRecord(input);
  const blockers: CappedInitialLiquidityStage0ApprovalPreparationBlocker[] = [];
  if (rawInput === null) {
    block(blockers, 'INPUT_INVALID', 'Stage 0 approval preparation requires a plan, fresh facts, and prior review report.');
    return report(blockers);
  }

  let reviewed: Awaited<ReturnType<typeof buildCappedInitialLiquidityStage0ReviewedTransaction>>;
  try {
    reviewed = await buildCappedInitialLiquidityStage0ReviewedTransaction({
      plan: rawInput.plan,
      observed: rawInput.observed,
      priorReview: rawInput.priorReview,
    } as unknown);
  } catch {
    block(blockers, 'REVIEWED_TRANSACTION_BLOCKED', 'The Stage 0 reviewed-transaction finalizer failed closed.');
    return report(blockers);
  }

  const plan = asRecord(rawInput.plan);
  const runId = plan?.runId;
  const projectWalletAddress = plan?.projectWalletAddress;
  const verifiedReview = reviewed.verifiedReview;
  const transaction = reviewed.transaction;
  if (
    reviewed.status !== 'READY_FOR_HUMAN_REVIEW' ||
    reviewed.executionAuthorization !== 'NOT_GRANTED' ||
    reviewed.blockers.length !== 0 ||
    verifiedReview === null ||
    verifiedReview.status !== 'READY_FOR_HUMAN_REVIEW' ||
    verifiedReview.executionAuthorization !== 'NOT_GRANTED' ||
    verifiedReview.blockers.length !== 0 ||
    reviewed.reviewDigest !== verifiedReview.reviewDigest ||
    typeof runId !== 'string' ||
    typeof projectWalletAddress !== 'string' ||
    reviewed.requiredSignerAddress !== projectWalletAddress ||
    typeof verifiedReview.budget.stage0DebitLamports !== 'bigint' ||
    transaction === null
  ) {
    blockedByReviewedTransaction(blockers, reviewed.blockers);
    return report(blockers);
  }

  try {
    const requiredSigner = new PublicKey(projectWalletAddress);
    // web3.js materializes an empty signature slot while compiling/serializing
    // a legacy transaction. Capture the truly unsigned state first, exactly
    // as the sign-only seam does, so that harmless serialization does not
    // masquerade as a caller-provided signature.
    const wasInitiallyUnsigned = transaction.signatures.length === 0 && transaction.signature === null;
    const message = Uint8Array.from(transaction.serializeMessage());
    const compiled = transaction.compileMessage();
    if (
      message.length === 0 ||
      !wasInitiallyUnsigned ||
      compiled.header.numRequiredSignatures !== 1 ||
      !compiled.accountKeys[0]?.equals(requiredSigner)
    ) {
      block(blockers, 'REVIEWED_TRANSACTION_INVALID', 'The finalizer did not retain an unsigned one-wallet Stage 0 message.');
      return report(blockers);
    }
    const scope: CappedInitialLiquidityStage0ReviewedApprovalScope = Object.freeze({
      runId,
      projectWalletAddress,
      reviewDigest: reviewed.reviewDigest,
      messageSha256: digestMessage(message),
      maxStage0DebitLamports: verifiedReview.budget.stage0DebitLamports,
    });
    // Run the values through the domain parser using only a placeholder expiry
    // to validate their exact schema. The real expiry is created from the DB
    // clock by the persistence boundary, never by this caller.
    const probe = canonicalizeCappedInitialLiquidityStage0ApprovalPayload({
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
      approvalId: 'approval-preparation-probe',
      authorization: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION,
      approved: true,
      stage: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
      runId: scope.runId,
      projectWalletAddress: scope.projectWalletAddress,
      reviewDigest: scope.reviewDigest,
      messageSha256: scope.messageSha256,
      maxStage0DebitLamports: scope.maxStage0DebitLamports,
      expiresAtUnixMs: 0n,
    });
    if (probe === null) {
      block(blockers, 'PAYLOAD_INVALID', 'The freshly derived Stage 0 scope did not satisfy the approval contract.');
      return report(blockers);
    }
    return report(blockers, scope);
  } catch {
    block(blockers, 'REVIEWED_TRANSACTION_INVALID', 'The exact reviewed Stage 0 message could not be serialized and verified.');
    return report(blockers);
  }
}

/**
 * Bind an already-derived reviewed scope to a server-generated ID and a
 * server-clock expiry. This is pure; the persistence store supplies both
 * values and enforces expiry against CURRENT_TIMESTAMP before insertion.
 */
export function approvalFromCappedInitialLiquidityStage0ReviewedScope(
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope,
  approvalId: string,
  expiresAtUnixMs: bigint,
): CappedInitialLiquidityStage0ApprovalPayload | null {
  return canonicalizeCappedInitialLiquidityStage0ApprovalPayload({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
    approvalId,
    authorization: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION,
    approved: true,
    stage: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
    runId: scope.runId,
    projectWalletAddress: scope.projectWalletAddress,
    reviewDigest: scope.reviewDigest,
    messageSha256: scope.messageSha256,
    maxStage0DebitLamports: scope.maxStage0DebitLamports,
    expiresAtUnixMs,
  });
}
