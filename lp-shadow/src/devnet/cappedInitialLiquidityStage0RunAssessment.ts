/**
 * Pure, no-I/O assessment evidence for issuing a capped-Devnet Stage 0
 * run-readiness receipt.  It binds an already ISSUED candidate and its still
 * PENDING approval to a fresh dynamic read-only review commitment and a
 * complete durable clean-state predicate. A fresh collection may legitimately
 * reproduce the original review digest, so freshness is bound by its trusted
 * collection time and versioned observation commitment rather than inequality.
 *
 * This module deliberately does not read a database or chain, construct a
 * transaction, claim an approval, or issue a receipt.  A future server-only
 * source must independently derive the input facts, including the original
 * approved-message revalidation commitment, before handing the derived
 * five-field input to the isolated persistence boundary.
 */

import { createHash } from 'node:crypto';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_MAX_DEBIT_LAMPORTS,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0ApprovalPayload,
  digestCappedInitialLiquidityStage0ApprovalPayload,
} from './cappedInitialLiquidityStage0ApprovalState.js';
import {
  trustedCappedInitialLiquidityStage0ApprovedMessageRevalidationCommitment,
  type CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult,
} from './cappedInitialLiquidityStage0ApprovedMessageRevalidation.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_KIND as DYNAMIC_READ_ONLY_REVIEW_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION as DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0FreshDynamicReadOnlyReview as canonicalizeDynamicReviewEvidence,
  trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
  type CappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
  type CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult,
} from './cappedInitialLiquidityStage0RunAssessmentDynamicCollector.js';
import type {
  CappedInitialLiquidityStage0IssuedCandidate,
  CappedInitialLiquidityStage0PendingApproval,
} from './cappedInitialLiquidityStage0PreSignReadiness.js';
import type {
  CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput,
} from './cappedInitialLiquidityStage0RunReadinessStore.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS,
} from './cappedInitialLiquidityStage0RunReadiness.js';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_KIND =
  'CAPPED_DEVNET_STAGE0_RUN_ASSESSMENT' as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_KIND =
  'CAPPED_DEVNET_STAGE0_DURABLE_CLEAN_STATE' as const;

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAX_UNIX_MS = 253_402_300_799_999n;

export {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
  digestCappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
  serializeCappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
} from './cappedInitialLiquidityStage0RunAssessmentDynamicCollector.js';
export type {
  CappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
} from './cappedInitialLiquidityStage0RunAssessmentDynamicCollector.js';

/**
 * This is derived only from the READY result of the separate no-sign original
 * approved-message revalidator. It is intentionally not a raw proof input.
 */
export type CappedInitialLiquidityStage0OriginalApprovedMessageRevalidationCommitment = Readonly<{
  proofDigest: string;
  revalidatedAtUnixMs: bigint;
}>;

/**
 * Every durable condition that must be empty before a one-per-run receipt can
 * be considered.  The empty list is normalized exactly: no aliases, warning
 * strings, or undeclared reasons are accepted.
 */
export type CappedInitialLiquidityStage0DurableCleanState = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_KIND;
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  evaluatedAtUnixMs: bigint;
  durableStateDigest: string;
  runIdIsFresh: true;
  hasExistingPoolForRun: false;
  hasExistingPositionForRun: false;
  hasPendingIntentForRun: false;
  hasUnexpectedWalletAssets: false;
  blockingReasons: readonly [];
}>;

/**
 * Canonical, audit-friendly evidence before the persistence boundary adds its
 * own database-clock issuance and expiry fields.  It contains no authority to
 * sign, send, claim, or issue anything.
 */
export type CappedInitialLiquidityStage0RunAssessmentEvidence = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_KIND;
  candidateId: string;
  approvalId: string;
  approvalDigest: string;
  approvalIssuedAtUnixMs: bigint;
  approvalExpiresAtUnixMs: bigint;
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  originalReviewDigest: string;
  originalMessageSha256: string;
  maxStage0DebitLamports: bigint;
  freshDynamicReadOnlyReview: CappedInitialLiquidityStage0FreshDynamicReadOnlyReview;
  originalApprovedMessageRevalidation: CappedInitialLiquidityStage0OriginalApprovedMessageRevalidationCommitment;
  cleanState: CappedInitialLiquidityStage0DurableCleanState;
  assessedAtUnixMs: bigint;
}>;

/**
 * Server-internal material accepted only after a real revalidator minted its
 * opaque result. It has no caller-supplied assessment digest, issuance
 * timestamp, expiry, receipt ID, proof-shaped commitment, or boolean
 * original-message-valid assertion.
 */
export type CappedInitialLiquidityStage0RunAssessmentInput = Readonly<{
  candidate: CappedInitialLiquidityStage0IssuedCandidate;
  approval: CappedInitialLiquidityStage0PendingApproval;
  freshDynamicReadOnlyReview: CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult;
  approvedMessageRevalidation: CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult;
  cleanState: CappedInitialLiquidityStage0DurableCleanState;
  assessedAtUnixMs: bigint;
}>;

export type CappedInitialLiquidityStage0RunAssessmentBlocker = Readonly<{
  code:
    | 'INPUT_SCHEMA_INVALID'
    | 'CANDIDATE_INVALID'
    | 'APPROVAL_INVALID'
    | 'IMMUTABLE_SCOPE_MISMATCH'
    | 'ASSESSMENT_TIME_INVALID'
    | 'APPROVAL_NOT_LIVE_AT_ASSESSMENT'
    | 'FRESH_DYNAMIC_REVIEW_INVALID'
    | 'FRESH_DYNAMIC_REVIEW_SCOPE_MISMATCH'
    | 'FRESH_DYNAMIC_REVIEW_TIME_INVALID'
    | 'DURABLE_CLEAN_STATE_INVALID'
    | 'DURABLE_CLEAN_STATE_SCOPE_MISMATCH'
    | 'DURABLE_CLEAN_STATE_TIME_INVALID'
    | 'APPROVED_MESSAGE_REVALIDATION_INVALID'
    | 'APPROVED_MESSAGE_REVALIDATION_TIME_INVALID'
    | 'ASSESSMENT_EVIDENCE_INVALID';
  message: string;
}>;

/** This report is safe to surface as a status only; it grants no capability. */
export type CappedInitialLiquidityStage0RunAssessmentReport = Readonly<{
  status: 'READY_FOR_FUTURE_ISSUER' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  blockers: readonly CappedInitialLiquidityStage0RunAssessmentBlocker[];
}>;

/**
 * The only non-status output is structurally identical to the trusted input
 * accepted by the isolated run-readiness persistence service.
 */
export type CappedInitialLiquidityStage0RunAssessmentResult = Readonly<{
  assessmentInput: CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput | null;
  report: CappedInitialLiquidityStage0RunAssessmentReport;
}>;

type UnknownRecord = Record<string, unknown>;

type ParsedCandidate = Readonly<{
  candidateId: string;
  projectWalletId: string;
  tenantId: string;
  runId: string;
  projectWalletAddress: string;
  originalReviewDigest: string;
  originalMessageSha256: string;
  maxStage0DebitLamports: bigint;
  approvalId: string;
}>;

type ParsedApproval = Readonly<{
  approvalId: string;
  approvalDigest: string;
  originalReviewDigest: string;
  originalMessageSha256: string;
  maxStage0DebitLamports: bigint;
  expiresAtUnixMs: bigint;
  issuedAtUnixMs: bigint;
  runId: string;
  projectWalletAddress: string;
}>;

function isPlainDataRecord(value: unknown): value is UnknownRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Reflect.ownKeys(value).every((key) => {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor;
  });
}

function hasExactKeys(value: UnknownRecord, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index]);
}

function validIdentifier(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER_PATTERN.test(value);
}

function validRunId(value: unknown): value is string {
  return typeof value === 'string' && RUN_ID_PATTERN.test(value) && value.toLowerCase() !== 'current';
}

function validDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_DIGEST_PATTERN.test(value);
}

function validTimestamp(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n && value <= MAX_UNIX_MS;
}

function validDebitCap(value: unknown): value is bigint {
  return typeof value === 'bigint' &&
    value > 0n &&
    value <= CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_MAX_DEBIT_LAMPORTS;
}

/** Validate canonical base58 for exactly 32 bytes without acquiring a signer. */
function validPublicAddress(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    value.length < 32 ||
    value.length > 44
  ) {
    return false;
  }

  const decoded: number[] = [0];
  for (const character of value) {
    const digit = BASE58_ALPHABET.indexOf(character);
    if (digit < 0) return false;
    let carry = digit;
    for (let index = decoded.length - 1; index >= 0; index -= 1) {
      const byte = decoded[index];
      if (byte === undefined) return false;
      carry += byte * 58;
      decoded[index] = carry & 0xff;
      carry = Math.floor(carry / 256);
    }
    while (carry > 0) {
      decoded.unshift(carry & 0xff);
      carry = Math.floor(carry / 256);
    }
  }
  for (let index = 0; index < value.length - 1 && value[index] === '1'; index += 1) {
    decoded.unshift(0);
  }
  return decoded.length === 32;
}

function isExactEmptyReasonList(value: unknown): value is readonly [] {
  return Array.isArray(value) &&
    Object.getPrototypeOf(value) === Array.prototype &&
    value.length === 0 &&
    Reflect.ownKeys(value).length === 1 &&
    Reflect.ownKeys(value)[0] === 'length';
}

function frozenBlocker(
  code: CappedInitialLiquidityStage0RunAssessmentBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0RunAssessmentBlocker {
  return Object.freeze({ code, message });
}

function report(
  blockers: readonly CappedInitialLiquidityStage0RunAssessmentBlocker[],
): CappedInitialLiquidityStage0RunAssessmentReport {
  return Object.freeze({
    status: blockers.length === 0 ? 'READY_FOR_FUTURE_ISSUER' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    blockers: Object.freeze([...blockers]),
  });
}

function blocked(
  code: CappedInitialLiquidityStage0RunAssessmentBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0RunAssessmentResult {
  return Object.freeze({
    assessmentInput: null,
    report: report([frozenBlocker(code, message)]),
  });
}

function parseIssuedCandidate(value: unknown): ParsedCandidate | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'candidateId',
    'projectWalletId',
    'approvedByTenantId',
    'state',
    'runId',
    'projectWalletAddress',
    'reviewDigest',
    'messageSha256',
    'maxStage0DebitLamports',
    'issuedApprovalId',
    'failureCode',
  ])) {
    return null;
  }
  if (
    value.state !== 'ISSUED' ||
    value.failureCode !== null ||
    !validIdentifier(value.candidateId) ||
    !validIdentifier(value.projectWalletId) ||
    !validIdentifier(value.approvedByTenantId) ||
    !validRunId(value.runId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validDigest(value.reviewDigest) ||
    !validDigest(value.messageSha256) ||
    !validDebitCap(value.maxStage0DebitLamports) ||
    !validIdentifier(value.issuedApprovalId)
  ) {
    return null;
  }
  return Object.freeze({
    candidateId: value.candidateId,
    projectWalletId: value.projectWalletId,
    tenantId: value.approvedByTenantId,
    runId: value.runId,
    projectWalletAddress: value.projectWalletAddress,
    originalReviewDigest: value.reviewDigest,
    originalMessageSha256: value.messageSha256,
    maxStage0DebitLamports: value.maxStage0DebitLamports,
    approvalId: value.issuedApprovalId,
  });
}

function parsePendingApproval(value: unknown): ParsedApproval | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'approval',
    'approvalDigest',
    'state',
    'revision',
    'issuedAtUnixMs',
    'stateChangedAtUnixMs',
    'consumptionId',
    'failureCode',
  ])) {
    return null;
  }
  const approval = canonicalizeCappedInitialLiquidityStage0ApprovalPayload(value.approval);
  const approvalDigest = approval === null
    ? null
    : digestCappedInitialLiquidityStage0ApprovalPayload(approval);
  if (
    approval === null ||
    approvalDigest === null ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND ||
    value.approvalDigest !== approvalDigest ||
    value.state !== 'PENDING' ||
    value.revision !== 0n ||
    !validTimestamp(value.issuedAtUnixMs) ||
    value.stateChangedAtUnixMs !== value.issuedAtUnixMs ||
    value.consumptionId !== null ||
    value.failureCode !== null ||
    !validTimestamp(approval.expiresAtUnixMs) ||
    approval.expiresAtUnixMs <= value.issuedAtUnixMs
  ) {
    return null;
  }
  return Object.freeze({
    approvalId: approval.approvalId,
    approvalDigest,
    originalReviewDigest: approval.reviewDigest,
    originalMessageSha256: approval.messageSha256,
    maxStage0DebitLamports: approval.maxStage0DebitLamports,
    expiresAtUnixMs: approval.expiresAtUnixMs,
    issuedAtUnixMs: value.issuedAtUnixMs,
    runId: approval.runId,
    projectWalletAddress: approval.projectWalletAddress,
  });
}

function immutableScopesMatch(candidate: ParsedCandidate, approval: ParsedApproval): boolean {
  return candidate.approvalId === approval.approvalId &&
    candidate.runId === approval.runId &&
    candidate.projectWalletAddress === approval.projectWalletAddress &&
    candidate.originalReviewDigest === approval.originalReviewDigest &&
    candidate.originalMessageSha256 === approval.originalMessageSha256 &&
    candidate.maxStage0DebitLamports === approval.maxStage0DebitLamports;
}

function parseCleanState(value: unknown): CappedInitialLiquidityStage0DurableCleanState | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'tenantId',
    'projectWalletId',
    'projectWalletAddress',
    'runId',
    'evaluatedAtUnixMs',
    'durableStateDigest',
    'runIdIsFresh',
    'hasExistingPoolForRun',
    'hasExistingPositionForRun',
    'hasPendingIntentForRun',
    'hasUnexpectedWalletAssets',
    'blockingReasons',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_KIND ||
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validRunId(value.runId) ||
    !validTimestamp(value.evaluatedAtUnixMs) ||
    !validDigest(value.durableStateDigest) ||
    value.runIdIsFresh !== true ||
    value.hasExistingPoolForRun !== false ||
    value.hasExistingPositionForRun !== false ||
    value.hasPendingIntentForRun !== false ||
    value.hasUnexpectedWalletAssets !== false ||
    !isExactEmptyReasonList(value.blockingReasons)
  ) {
    return null;
  }
  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_KIND,
    tenantId: value.tenantId,
    projectWalletId: value.projectWalletId,
    projectWalletAddress: value.projectWalletAddress,
    runId: value.runId,
    evaluatedAtUnixMs: value.evaluatedAtUnixMs,
    durableStateDigest: value.durableStateDigest,
    runIdIsFresh: true,
    hasExistingPoolForRun: false,
    hasExistingPositionForRun: false,
    hasPendingIntentForRun: false,
    hasUnexpectedWalletAssets: false,
    blockingReasons: Object.freeze([]) as readonly [],
  });
}

function cleanStateMatchesCandidate(
  cleanState: CappedInitialLiquidityStage0DurableCleanState,
  candidate: ParsedCandidate,
): boolean {
  return cleanState.tenantId === candidate.tenantId &&
    cleanState.projectWalletId === candidate.projectWalletId &&
    cleanState.projectWalletAddress === candidate.projectWalletAddress &&
    cleanState.runId === candidate.runId;
}

function parseApprovedMessageRevalidationCommitment(
  value: unknown,
): CappedInitialLiquidityStage0OriginalApprovedMessageRevalidationCommitment | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'proofDigest',
    'revalidatedAtUnixMs',
  ]) ||
    !validDigest(value.proofDigest) ||
    !validTimestamp(value.revalidatedAtUnixMs)
  ) {
    return null;
  }
  return Object.freeze({
    proofDigest: value.proofDigest,
    revalidatedAtUnixMs: value.revalidatedAtUnixMs,
  });
}

function dynamicReviewIsCurrentAtAssessment(
  dynamicReview: CappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
  approvalIssuedAtUnixMs: bigint,
  assessedAtUnixMs: bigint,
): boolean {
  return dynamicReview.collectedAtUnixMs >= approvalIssuedAtUnixMs &&
    dynamicReview.collectedAtUnixMs <= assessedAtUnixMs &&
    assessedAtUnixMs - dynamicReview.collectedAtUnixMs <=
      CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS;
}

function approvedMessageRevalidationIsCurrentAtAssessment(
  revalidation: CappedInitialLiquidityStage0OriginalApprovedMessageRevalidationCommitment,
  approvalIssuedAtUnixMs: bigint,
  assessedAtUnixMs: bigint,
): boolean {
  return revalidation.revalidatedAtUnixMs >= approvalIssuedAtUnixMs &&
    revalidation.revalidatedAtUnixMs <= assessedAtUnixMs &&
    assessedAtUnixMs - revalidation.revalidatedAtUnixMs <=
      CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS;
}

function cleanStateIsCurrentAtAssessment(
  cleanState: CappedInitialLiquidityStage0DurableCleanState,
  approvalIssuedAtUnixMs: bigint,
  assessedAtUnixMs: bigint,
): boolean {
  return cleanState.evaluatedAtUnixMs >= approvalIssuedAtUnixMs &&
    cleanState.evaluatedAtUnixMs <= assessedAtUnixMs &&
    assessedAtUnixMs - cleanState.evaluatedAtUnixMs <=
      CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS;
}

function parseEvidence(value: unknown): CappedInitialLiquidityStage0RunAssessmentEvidence | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'candidateId',
    'approvalId',
    'approvalDigest',
    'approvalIssuedAtUnixMs',
    'approvalExpiresAtUnixMs',
    'tenantId',
    'projectWalletId',
    'projectWalletAddress',
    'runId',
    'originalReviewDigest',
    'originalMessageSha256',
    'maxStage0DebitLamports',
    'freshDynamicReadOnlyReview',
    'originalApprovedMessageRevalidation',
    'cleanState',
    'assessedAtUnixMs',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_KIND ||
    !validIdentifier(value.candidateId) ||
    !validIdentifier(value.approvalId) ||
    !validDigest(value.approvalDigest) ||
    !validTimestamp(value.approvalIssuedAtUnixMs) ||
    !validTimestamp(value.approvalExpiresAtUnixMs) ||
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validRunId(value.runId) ||
    !validDigest(value.originalReviewDigest) ||
    !validDigest(value.originalMessageSha256) ||
    !validDebitCap(value.maxStage0DebitLamports) ||
    !validTimestamp(value.assessedAtUnixMs)
  ) {
    return null;
  }
  const cleanState = parseCleanState(value.cleanState);
  const dynamicReview = canonicalizeDynamicReviewEvidence(value.freshDynamicReadOnlyReview);
  const revalidation = parseApprovedMessageRevalidationCommitment(value.originalApprovedMessageRevalidation);
  if (cleanState === null || dynamicReview === null || revalidation === null) return null;
  if (
    value.approvalExpiresAtUnixMs <= value.approvalIssuedAtUnixMs ||
    value.assessedAtUnixMs < value.approvalIssuedAtUnixMs ||
    value.assessedAtUnixMs >= value.approvalExpiresAtUnixMs ||
    cleanState.tenantId !== value.tenantId ||
    cleanState.projectWalletId !== value.projectWalletId ||
    cleanState.projectWalletAddress !== value.projectWalletAddress ||
    cleanState.runId !== value.runId ||
    dynamicReview.candidateId !== value.candidateId ||
    dynamicReview.approvalId !== value.approvalId ||
    dynamicReview.approvalDigest !== value.approvalDigest ||
    dynamicReview.approvalIssuedAtUnixMs !== value.approvalIssuedAtUnixMs ||
    dynamicReview.approvalExpiresAtUnixMs !== value.approvalExpiresAtUnixMs ||
    dynamicReview.tenantId !== value.tenantId ||
    dynamicReview.projectWalletId !== value.projectWalletId ||
    dynamicReview.projectWalletAddress !== value.projectWalletAddress ||
    dynamicReview.runId !== value.runId ||
    dynamicReview.originalReviewDigest !== value.originalReviewDigest ||
    dynamicReview.originalMessageSha256 !== value.originalMessageSha256 ||
    dynamicReview.maxStage0DebitLamports !== value.maxStage0DebitLamports ||
    !dynamicReviewIsCurrentAtAssessment(
      dynamicReview,
      value.approvalIssuedAtUnixMs,
      value.assessedAtUnixMs,
    ) ||
    !approvedMessageRevalidationIsCurrentAtAssessment(
      revalidation,
      value.approvalIssuedAtUnixMs,
      value.assessedAtUnixMs,
    ) ||
    !cleanStateIsCurrentAtAssessment(
      cleanState,
      value.approvalIssuedAtUnixMs,
      value.assessedAtUnixMs,
    )
  ) {
    return null;
  }
  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_KIND,
    candidateId: value.candidateId,
    approvalId: value.approvalId,
    approvalDigest: value.approvalDigest,
    approvalIssuedAtUnixMs: value.approvalIssuedAtUnixMs,
    approvalExpiresAtUnixMs: value.approvalExpiresAtUnixMs,
    tenantId: value.tenantId,
    projectWalletId: value.projectWalletId,
    projectWalletAddress: value.projectWalletAddress,
    runId: value.runId,
    originalReviewDigest: value.originalReviewDigest,
    originalMessageSha256: value.originalMessageSha256,
    maxStage0DebitLamports: value.maxStage0DebitLamports,
    freshDynamicReadOnlyReview: dynamicReview,
    originalApprovedMessageRevalidation: revalidation,
    cleanState,
    assessedAtUnixMs: value.assessedAtUnixMs,
  });
}

function serializableDurableCleanState(
  cleanState: CappedInitialLiquidityStage0DurableCleanState,
) {
  return {
    blockingReasons: [],
    durableStateDigest: cleanState.durableStateDigest,
    evaluatedAtUnixMs: cleanState.evaluatedAtUnixMs.toString(10),
    hasExistingPoolForRun: false,
    hasExistingPositionForRun: false,
    hasPendingIntentForRun: false,
    hasUnexpectedWalletAssets: false,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_KIND,
    projectWalletAddress: cleanState.projectWalletAddress,
    projectWalletId: cleanState.projectWalletId,
    runId: cleanState.runId,
    runIdIsFresh: true,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_SCHEMA_VERSION,
    tenantId: cleanState.tenantId,
  };
}

function serializableFreshDynamicReadOnlyReview(
  dynamicReview: CappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
) {
  return {
    approvalDigest: dynamicReview.approvalDigest,
    approvalExpiresAtUnixMs: dynamicReview.approvalExpiresAtUnixMs.toString(10),
    approvalId: dynamicReview.approvalId,
    approvalIssuedAtUnixMs: dynamicReview.approvalIssuedAtUnixMs.toString(10),
    candidateId: dynamicReview.candidateId,
    collectedAtUnixMs: dynamicReview.collectedAtUnixMs.toString(10),
    kind: DYNAMIC_READ_ONLY_REVIEW_KIND,
    maxStage0DebitLamports: dynamicReview.maxStage0DebitLamports.toString(10),
    observationDigest: dynamicReview.observationDigest,
    originalMessageSha256: dynamicReview.originalMessageSha256,
    originalReviewDigest: dynamicReview.originalReviewDigest,
    projectWalletAddress: dynamicReview.projectWalletAddress,
    projectWalletId: dynamicReview.projectWalletId,
    reviewDigest: dynamicReview.reviewDigest,
    runId: dynamicReview.runId,
    schemaVersion: DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION,
    tenantId: dynamicReview.tenantId,
  };
}

function serializeExact(evidence: CappedInitialLiquidityStage0RunAssessmentEvidence): string {
  return JSON.stringify({
    approvalDigest: evidence.approvalDigest,
    approvalExpiresAtUnixMs: evidence.approvalExpiresAtUnixMs.toString(10),
    approvalId: evidence.approvalId,
    approvalIssuedAtUnixMs: evidence.approvalIssuedAtUnixMs.toString(10),
    assessedAtUnixMs: evidence.assessedAtUnixMs.toString(10),
    candidateId: evidence.candidateId,
    cleanState: serializableDurableCleanState(evidence.cleanState),
    freshDynamicReadOnlyReview: serializableFreshDynamicReadOnlyReview(
      evidence.freshDynamicReadOnlyReview,
    ),
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_KIND,
    maxStage0DebitLamports: evidence.maxStage0DebitLamports.toString(10),
    originalApprovedMessageRevalidation: {
      proofDigest: evidence.originalApprovedMessageRevalidation.proofDigest,
      revalidatedAtUnixMs: evidence.originalApprovedMessageRevalidation.revalidatedAtUnixMs.toString(10),
    },
    originalMessageSha256: evidence.originalMessageSha256,
    originalReviewDigest: evidence.originalReviewDigest,
    projectWalletAddress: evidence.projectWalletAddress,
    projectWalletId: evidence.projectWalletId,
    runId: evidence.runId,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_SCHEMA_VERSION,
    tenantId: evidence.tenantId,
  });
}

/** Rebuild and freeze one exact, versioned assessment-evidence record. */
export function canonicalizeCappedInitialLiquidityStage0RunAssessmentEvidence(
  value: unknown,
): CappedInitialLiquidityStage0RunAssessmentEvidence | null {
  return parseEvidence(value);
}

/** Serialize exact evidence with alphabetically ordered object keys and decimal bigints. */
export function serializeCappedInitialLiquidityStage0RunAssessmentEvidence(value: unknown): string | null {
  const evidence = parseEvidence(value);
  return evidence === null ? null : serializeExact(evidence);
}

/** SHA-256 over exact canonical assessment evidence. */
export function digestCappedInitialLiquidityStage0RunAssessmentEvidence(value: unknown): string | null {
  const serialized = serializeCappedInitialLiquidityStage0RunAssessmentEvidence(value);
  return serialized === null
    ? null
    : `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

/**
 * Validate server-owned assessment material and derive the only input a later
 * receipt issuer may need.  No receipt is created here and no external clock
 * is sampled: `assessedAtUnixMs` must already come from the trusted source.
 */
export function prepareCappedInitialLiquidityStage0RunAssessment(
  value: CappedInitialLiquidityStage0RunAssessmentInput | unknown,
): CappedInitialLiquidityStage0RunAssessmentResult {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'candidate',
    'approval',
    'freshDynamicReadOnlyReview',
    'approvedMessageRevalidation',
    'cleanState',
    'assessedAtUnixMs',
  ])) {
    return blocked('INPUT_SCHEMA_INVALID', 'Run assessment material must use the exact server-owned schema.');
  }
  const candidate = parseIssuedCandidate(value.candidate);
  if (candidate === null) {
    return blocked('CANDIDATE_INVALID', 'The assessment requires one exact ISSUED Stage 0 candidate.');
  }
  const approval = parsePendingApproval(value.approval);
  if (approval === null) {
    return blocked('APPROVAL_INVALID', 'The assessment requires one exact PENDING Stage 0 approval.');
  }
  if (!immutableScopesMatch(candidate, approval)) {
    return blocked('IMMUTABLE_SCOPE_MISMATCH', 'The ISSUED candidate and PENDING approval do not retain one immutable scope.');
  }
  if (!validTimestamp(value.assessedAtUnixMs)) {
    return blocked('ASSESSMENT_TIME_INVALID', 'assessedAtUnixMs must be a bounded server-owned bigint timestamp.');
  }
  if (value.assessedAtUnixMs < approval.issuedAtUnixMs) {
    return blocked('ASSESSMENT_TIME_INVALID', 'The assessment cannot predate its PENDING approval issuance.');
  }
  if (value.assessedAtUnixMs >= approval.expiresAtUnixMs) {
    return blocked('APPROVAL_NOT_LIVE_AT_ASSESSMENT', 'The PENDING approval was not live at the trusted assessment time.');
  }
  const dynamicReview = trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(
    value.freshDynamicReadOnlyReview,
    {
      candidateId: candidate.candidateId,
      approvalId: approval.approvalId,
      approvalDigest: approval.approvalDigest,
      approvalIssuedAtUnixMs: approval.issuedAtUnixMs,
      approvalExpiresAtUnixMs: approval.expiresAtUnixMs,
      tenantId: candidate.tenantId,
      projectWalletId: candidate.projectWalletId,
      projectWalletAddress: candidate.projectWalletAddress,
      runId: candidate.runId,
      originalReviewDigest: candidate.originalReviewDigest,
      originalMessageSha256: candidate.originalMessageSha256,
      maxStage0DebitLamports: candidate.maxStage0DebitLamports,
    },
  );
  if (dynamicReview === null) {
    return blocked(
      'FRESH_DYNAMIC_REVIEW_INVALID',
      'The fresh dynamic review must be a scope-matched READY result minted by the no-argument collector.',
    );
  }
  const revalidation = trustedCappedInitialLiquidityStage0ApprovedMessageRevalidationCommitment(
    value.approvedMessageRevalidation,
    {
      candidateId: candidate.candidateId,
      approvalId: approval.approvalId,
      approvalDigest: approval.approvalDigest,
      approvalIssuedAtUnixMs: approval.issuedAtUnixMs,
      approvalExpiresAtUnixMs: approval.expiresAtUnixMs,
      tenantId: candidate.tenantId,
      projectWalletId: candidate.projectWalletId,
      projectWalletAddress: candidate.projectWalletAddress,
      runId: candidate.runId,
      originalReviewDigest: candidate.originalReviewDigest,
      originalMessageSha256: candidate.originalMessageSha256,
      maxStage0DebitLamports: candidate.maxStage0DebitLamports,
    },
  );
  if (revalidation === null) {
    return blocked(
      'APPROVED_MESSAGE_REVALIDATION_INVALID',
      'Original approved-message revalidation must be a scope-matched READY result minted by the no-sign revalidator.',
    );
  }
  if (!dynamicReviewIsCurrentAtAssessment(
    dynamicReview,
    approval.issuedAtUnixMs,
    value.assessedAtUnixMs,
  )) {
    return blocked(
      'FRESH_DYNAMIC_REVIEW_TIME_INVALID',
      'Dynamic collection must be current at the trusted assessment time.',
    );
  }
  if (!approvedMessageRevalidationIsCurrentAtAssessment(
    revalidation,
    approval.issuedAtUnixMs,
    value.assessedAtUnixMs,
  )) {
    return blocked(
      'APPROVED_MESSAGE_REVALIDATION_TIME_INVALID',
      'Original approved-message revalidation must be current at the trusted assessment time.',
    );
  }
  const cleanState = parseCleanState(value.cleanState);
  if (cleanState === null) {
    return blocked(
      'DURABLE_CLEAN_STATE_INVALID',
      'The durable clean-state predicate must contain every normalized empty condition.',
    );
  }
  if (!cleanStateMatchesCandidate(cleanState, candidate)) {
    return blocked(
      'DURABLE_CLEAN_STATE_SCOPE_MISMATCH',
      'The durable clean-state predicate must bind the immutable candidate scope exactly.',
    );
  }
  if (!cleanStateIsCurrentAtAssessment(cleanState, approval.issuedAtUnixMs, value.assessedAtUnixMs)) {
    return blocked(
      'DURABLE_CLEAN_STATE_TIME_INVALID',
      'Durable clean-state evaluation must be current and cannot predate approval issuance.',
    );
  }

  const evidence = parseEvidence({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_KIND,
    candidateId: candidate.candidateId,
    approvalId: approval.approvalId,
    approvalDigest: approval.approvalDigest,
    approvalIssuedAtUnixMs: approval.issuedAtUnixMs,
    approvalExpiresAtUnixMs: approval.expiresAtUnixMs,
    tenantId: candidate.tenantId,
    projectWalletId: candidate.projectWalletId,
    projectWalletAddress: candidate.projectWalletAddress,
    runId: candidate.runId,
    originalReviewDigest: candidate.originalReviewDigest,
    originalMessageSha256: candidate.originalMessageSha256,
    maxStage0DebitLamports: candidate.maxStage0DebitLamports,
    freshDynamicReadOnlyReview: dynamicReview,
    originalApprovedMessageRevalidation: revalidation,
    cleanState,
    assessedAtUnixMs: value.assessedAtUnixMs,
  });
  const assessmentDigest = evidence === null ? null : digestCappedInitialLiquidityStage0RunAssessmentEvidence(evidence);
  if (evidence === null || assessmentDigest === null) {
    return blocked('ASSESSMENT_EVIDENCE_INVALID', 'The server-owned assessment could not form canonical evidence.');
  }

  const assessmentInput: CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput = Object.freeze({
    projectWalletId: evidence.projectWalletId,
    tenantId: evidence.tenantId,
    runId: evidence.runId,
    assessmentDigest,
    assessedAtUnixMs: evidence.assessedAtUnixMs,
  });
  return Object.freeze({
    assessmentInput,
    report: report([]),
  });
}
