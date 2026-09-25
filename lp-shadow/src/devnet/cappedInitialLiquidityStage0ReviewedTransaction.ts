/**
 * Pure Stage 0 composition gate. It binds a previously produced human-review
 * report to the exact unsigned transaction it constructs. This file deliberately
 * has no signer, RPC, custody, database, filesystem, simulation, or broadcast
 * dependency. A later execution runner must independently re-check and inspect
 * this result before it can ever sign anything.
 */

import type { Transaction } from '@solana/web3.js';
import {
  buildCappedInitialLiquidityTestMintTransaction,
  type CappedInitialLiquidityTestMintTransactionAction,
} from './cappedInitialLiquidityTestMintTransaction.js';
import {
  digestCappedInitialLiquidityStage0Review,
  reviewCappedInitialLiquidityStage0,
  type CappedInitialLiquidityStage0ObservedFacts,
  type CappedInitialLiquidityStage0ReviewReport,
} from './cappedInitialLiquidityStage0Review.js';
import type { CappedInitialLiquidityTestMintSetupPlan } from './cappedInitialLiquidityTestMintPlan.js';

const STAGE_ZERO_ACTIONS = Object.freeze([
  'CREATE_MINT_ACCOUNT_WITH_SEED',
  'INITIALIZE_SPL_LEGACY_MINT',
  'CREATE_PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
  'MINT_EXACT_SUPPLY_TO_PROJECT_ATA',
] as const);

export type CappedInitialLiquidityStage0ReviewedTransactionInput = {
  /** The fixed, still-unsigned disposable test-mint plan. */
  plan: CappedInitialLiquidityTestMintSetupPlan;
  /** Fresh public facts used to produce the supplied review report. */
  observed: CappedInitialLiquidityStage0ObservedFacts;
  /** A report previously returned by reviewCappedInitialLiquidityStage0. */
  priorReview: CappedInitialLiquidityStage0ReviewReport;
};

export type CappedInitialLiquidityStage0ReviewedTransactionBlockerCode =
  | 'INPUT_INVALID'
  | 'PRIOR_REVIEW_REQUIRED'
  | 'PRIOR_REVIEW_MISMATCH'
  | 'RECOMPUTED_REVIEW_BLOCKED'
  | 'FRESH_TRANSACTION_INPUTS_INVALID'
  | 'UNSIGNED_TRANSACTION_BLOCKED'
  | 'UNSIGNED_TRANSACTION_INVALID';

export type CappedInitialLiquidityStage0ReviewedTransactionBlocker = {
  code: CappedInitialLiquidityStage0ReviewedTransactionBlockerCode;
  message: string;
};

export type CappedInitialLiquidityStage0ReviewedTransactionReport = {
  status: 'READY_FOR_HUMAN_REVIEW' | 'BLOCKED';
  /** A ready result is still never an execution authorization. */
  executionAuthorization: 'NOT_GRANTED';
  /** Digest over the exact plan and observed facts used in this composition. */
  reviewDigest: string;
  /** Set only when the supplied report exactly matches a ready recomputation. */
  verifiedReview: CappedInitialLiquidityStage0ReviewReport | null;
  /** A fresh, unsigned legacy transaction, or null when any gate fails. */
  transaction: Transaction | null;
  actions: readonly CappedInitialLiquidityTestMintTransactionAction[];
  requiredSignerAddress: string | null;
  blockers: readonly CappedInitialLiquidityStage0ReviewedTransactionBlocker[];
};

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function hasExactKeys(record: UnknownRecord, expectedKeys: readonly string[]): boolean {
  const actualKeys = Object.keys(record).sort();
  const sortedExpected = [...expectedKeys].sort();
  return actualKeys.length === sortedExpected.length &&
    actualKeys.every((key, index) => key === sortedExpected[index]);
}

function matchesBlockers(
  value: unknown,
  expected: readonly CappedInitialLiquidityStage0ReviewReport['blockers'][number][],
): boolean {
  if (!Array.isArray(value) || value.length !== expected.length) return false;
  return value.every((item, index) => {
    const blocker = asRecord(item);
    const expectedBlocker = expected[index];
    return blocker !== null &&
      hasExactKeys(blocker, ['code', 'message']) &&
      blocker.code === expectedBlocker?.code &&
      blocker.message === expectedBlocker?.message;
  });
}

/**
 * Compare every public field instead of trusting a caller-provided READY
 * label, digest, budget, or blocker list. An exact recomputation is the only
 * meaningful proof available for a pure, serializable review report.
 */
function exactlyMatchesReviewReport(
  candidate: unknown,
  expected: CappedInitialLiquidityStage0ReviewReport,
): boolean {
  const report = asRecord(candidate);
  if (
    report === null ||
    !hasExactKeys(report, [
      'status',
      'executionAuthorization',
      'reviewDigest',
      'budget',
      'blockers',
    ]) ||
    report.status !== expected.status ||
    report.executionAuthorization !== expected.executionAuthorization ||
    report.reviewDigest !== expected.reviewDigest
  ) {
    return false;
  }
  const budget = asRecord(report.budget);
  if (
    budget === null ||
    !hasExactKeys(budget, [
      'stage0DebitLamports',
      'futureLiquidityLamports',
      'overallProjectedDebitLamports',
      'walletBalanceLamports',
      'projectedRemainingLamports',
    ]) ||
    budget.stage0DebitLamports !== expected.budget.stage0DebitLamports ||
    budget.futureLiquidityLamports !== expected.budget.futureLiquidityLamports ||
    budget.overallProjectedDebitLamports !== expected.budget.overallProjectedDebitLamports ||
    budget.walletBalanceLamports !== expected.budget.walletBalanceLamports ||
    budget.projectedRemainingLamports !== expected.budget.projectedRemainingLamports
  ) {
    return false;
  }
  return matchesBlockers(report.blockers, expected.blockers);
}

function hasExactActions(value: readonly string[]): boolean {
  return value.length === STAGE_ZERO_ACTIONS.length &&
    value.every((action, index) => action === STAGE_ZERO_ACTIONS[index]);
}

function transactionInputsFromObserved(
  plan: unknown,
  observed: unknown,
): { payerAddress: string; recentBlockhash: string; mintRentExemptLamports: bigint } | null {
  const rawPlan = asRecord(plan);
  const rawObserved = asRecord(observed);
  const recentBlockhash = asRecord(rawObserved?.recentBlockhash);
  const quote = asRecord(rawObserved?.quote);
  const payerAddress = rawPlan?.projectWalletAddress;
  const blockhashValue = recentBlockhash?.value;
  const mintRentExemptLamports = quote?.mintAccountRentLamports;
  if (
    typeof payerAddress !== 'string' ||
    typeof blockhashValue !== 'string' ||
    typeof mintRentExemptLamports !== 'bigint'
  ) {
    return null;
  }
  return { payerAddress, recentBlockhash: blockhashValue, mintRentExemptLamports };
}

function result(
  reviewDigest: string,
  blockers: readonly CappedInitialLiquidityStage0ReviewedTransactionBlocker[],
  options: {
    verifiedReview?: CappedInitialLiquidityStage0ReviewReport;
    transaction?: Transaction;
    requiredSignerAddress?: string;
  } = {},
): CappedInitialLiquidityStage0ReviewedTransactionReport {
  return {
    status: blockers.length === 0 ? 'READY_FOR_HUMAN_REVIEW' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    reviewDigest,
    verifiedReview: options.verifiedReview ?? null,
    transaction: options.transaction ?? null,
    actions: STAGE_ZERO_ACTIONS,
    requiredSignerAddress: options.requiredSignerAddress ?? null,
    blockers,
  };
}

/**
 * Recompute the review over the supplied plan and facts, require exact equality
 * with the previously produced report, then construct the unsigned transaction
 * from those same facts. In particular, callers cannot substitute a different
 * blockhash, payer, or mint-rent value after review.
 */
export async function buildCappedInitialLiquidityStage0ReviewedTransaction(
  input: CappedInitialLiquidityStage0ReviewedTransactionInput | unknown,
): Promise<CappedInitialLiquidityStage0ReviewedTransactionReport> {
  const rawInput = asRecord(input);
  const rawPlan = rawInput?.plan;
  const rawObserved = rawInput?.observed;
  const digest = digestCappedInitialLiquidityStage0Review(rawPlan, rawObserved);
  const blockers: CappedInitialLiquidityStage0ReviewedTransactionBlocker[] = [];
  const block = (code: CappedInitialLiquidityStage0ReviewedTransactionBlockerCode, message: string) => {
    blockers.push({ code, message });
  };

  if (rawInput === null) {
    block('INPUT_INVALID', 'Stage 0 reviewed-transaction input must be an object.');
  }
  if (rawInput?.priorReview === undefined || rawInput?.priorReview === null) {
    block('PRIOR_REVIEW_REQUIRED', 'A previously produced Stage 0 review report is required.');
  }

  const recomputedReview = await reviewCappedInitialLiquidityStage0({
    plan: rawPlan,
    observed: rawObserved,
  });
  if (recomputedReview.reviewDigest !== digest) {
    block('RECOMPUTED_REVIEW_BLOCKED', 'The Stage 0 review digest could not be reproduced from the supplied plan and facts.');
  }
  if (recomputedReview.status !== 'READY_FOR_HUMAN_REVIEW' || recomputedReview.blockers.length !== 0) {
    block('RECOMPUTED_REVIEW_BLOCKED', 'Fresh Stage 0 review facts are blocked and cannot produce a transaction.');
  }
  if (!exactlyMatchesReviewReport(rawInput?.priorReview, recomputedReview)) {
    block(
      'PRIOR_REVIEW_MISMATCH',
      'The supplied prior review does not exactly match a fresh recomputation for this plan and observed facts.',
    );
  }

  const transactionInputs = transactionInputsFromObserved(rawPlan, rawObserved);
  if (transactionInputs === null) {
    block(
      'FRESH_TRANSACTION_INPUTS_INVALID',
      'Fresh reviewed facts must supply the project wallet, recent blockhash, and bigint mint-rent amount.',
    );
  }
  if (blockers.length > 0 || transactionInputs === null) return result(digest, blockers);

  const transactionReport = await buildCappedInitialLiquidityTestMintTransaction({
    plan: rawPlan as CappedInitialLiquidityTestMintSetupPlan,
    payerAddress: transactionInputs.payerAddress,
    recentBlockhash: transactionInputs.recentBlockhash,
    mintRentExemptLamports: transactionInputs.mintRentExemptLamports,
  });
  if (transactionReport.status !== 'READY' || transactionReport.blockers.length !== 0) {
    block('UNSIGNED_TRANSACTION_BLOCKED', 'The reviewed Stage 0 plan could not produce its fixed unsigned transaction.');
    return result(digest, blockers);
  }
  if (
    transactionReport.executionAuthorization !== 'NOT_GRANTED' ||
    transactionReport.transaction === null ||
    transactionReport.requiredSignerAddress !== transactionInputs.payerAddress ||
    !hasExactActions(transactionReport.actions)
  ) {
    block('UNSIGNED_TRANSACTION_INVALID', 'The constructed Stage 0 transaction did not retain its unsigned one-wallet contract.');
    return result(digest, blockers);
  }
  return result(digest, blockers, {
    verifiedReview: recomputedReview,
    transaction: transactionReport.transaction,
    requiredSignerAddress: transactionReport.requiredSignerAddress,
  });
}
