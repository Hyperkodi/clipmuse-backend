/**
 * Server-only, no-argument dynamic review collector for the capped Devnet
 * Stage 0 run-assessment boundary. It owns no concrete RPC client, database,
 * signer, transaction-submission, or process-clock capability. A future
 * server composition root supplies a trusted snapshot source, the existing
 * attenuated read-only facts port, and a trusted clock.
 *
 * The public result deliberately exposes only a digest and timestamp. The
 * scope-bound fresh review itself remains in a module-private WeakMap, so a
 * structurally forged client object cannot become assessment evidence.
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
  collectCappedInitialLiquidityStage0ReadOnlyFacts,
  type CappedInitialLiquidityStage0ReadOnlyFactsRpc,
} from './cappedInitialLiquidityStage0ReadOnlyFacts.js';
import {
  digestCappedInitialLiquidityStage0Review,
  type CappedInitialLiquidityStage0ObservedFacts,
  type CappedInitialLiquidityStage0ReviewReport,
} from './cappedInitialLiquidityStage0Review.js';
import type {
  CappedInitialLiquidityStage0IssuedCandidate,
  CappedInitialLiquidityStage0PendingApproval,
  CappedInitialLiquidityStage0PreSignDurableContext,
} from './cappedInitialLiquidityStage0ApprovedMessageRevalidation.js';
import type { CappedInitialLiquidityTestMintSetupPlan } from './cappedInitialLiquidityTestMintPlan.js';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_KIND =
  'CAPPED_DEVNET_STAGE0_DYNAMIC_READ_ONLY_REVIEW' as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_KIND =
  'CAPPED_DEVNET_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT' as const;

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAX_UNIX_MS = 253_402_300_799_999n;

/** Exact immutable scope that every fresh dynamic observation must bind. */
export type CappedInitialLiquidityStage0RunAssessmentImmutableScope = Readonly<{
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
}>;

/**
 * Internal canonical evidence held behind the branded collector result. A
 * future persistence boundary receives only its enclosing assessment digest,
 * never this mutable source object.
 */
export type CappedInitialLiquidityStage0FreshDynamicReadOnlyReview = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_KIND;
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
  reviewDigest: string;
  observationDigest: string;
  collectedAtUnixMs: bigint;
}>;

/** Canonical commitment that binds the fresh review digest to exact scope/time. */
export type CappedInitialLiquidityStage0DynamicObservationCommitment = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_KIND;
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
  freshReviewDigest: string;
  collectedAtUnixMs: bigint;
}>;

/** Minimal no-argument source; callback callers cannot substitute its scope. */
export type CappedInitialLiquidityStage0TrustedDynamicReviewSnapshotSource = Readonly<{
  loadTrustedStage0DynamicReviewSnapshot(): Promise<CappedInitialLiquidityStage0TrustedDynamicReviewSnapshot | null>;
}>;

/** Durable candidate/approval/plan material captured by the trusted source. */
export type CappedInitialLiquidityStage0TrustedDynamicReviewSnapshot = Readonly<{
  candidate: CappedInitialLiquidityStage0IssuedCandidate;
  approval: CappedInitialLiquidityStage0PendingApproval;
  plan: CappedInitialLiquidityTestMintSetupPlan;
  durable: CappedInitialLiquidityStage0PreSignDurableContext;
}>;

/** The only clock capability this collector receives; it never samples a process clock. */
export type CappedInitialLiquidityStage0TrustedAssessmentClock = Readonly<{
  getTrustedCurrentUnixMs(): Promise<bigint>;
}>;

export type CappedInitialLiquidityStage0DynamicReviewCollectorBlocker = Readonly<{
  code:
    | 'SNAPSHOT_SOURCE_INVALID'
    | 'READ_ONLY_FACTS_PORT_INVALID'
    | 'TRUSTED_CLOCK_INVALID'
    | 'TRUSTED_SNAPSHOT_UNAVAILABLE'
    | 'TRUSTED_SNAPSHOT_INVALID'
    | 'READ_ONLY_FACT_COLLECTION_BLOCKED'
    | 'READ_ONLY_FACT_COLLECTION_INVALID'
    | 'TRUSTED_CLOCK_UNAVAILABLE'
    | 'APPROVAL_NOT_LIVE_AT_COLLECTION'
    | 'DYNAMIC_COMMITMENT_INVALID';
  message: string;
}>;

/** Sanitized only: it contains no plan, observed facts, message, or capability. */
export type CappedInitialLiquidityStage0DynamicReviewCollectorResult = Readonly<{
  status: 'READY' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  commitmentDigest: string | null;
  collectedAtUnixMs: bigint | null;
  blockers: readonly CappedInitialLiquidityStage0DynamicReviewCollectorBlocker[];
}>;

declare const dynamicReviewCollectorResultBrand: unique symbol;

/** Opaque typed result minted only by this collector's no-argument method. */
export type CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult =
  CappedInitialLiquidityStage0DynamicReviewCollectorResult & Readonly<{
    readonly [dynamicReviewCollectorResultBrand]: true;
  }>;

export type CappedInitialLiquidityStage0DynamicReviewCollector = Readonly<{
  collectTrustedFreshDynamicReadOnlyReview(): Promise<CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult>;
}>;

type UnknownRecord = Record<string, unknown>;

type ParsedCandidate = Readonly<{
  candidateId: string;
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  originalReviewDigest: string;
  originalMessageSha256: string;
  maxStage0DebitLamports: bigint;
  approvalId: string;
}>;

type ParsedApproval = Readonly<{
  approvalId: string;
  approvalDigest: string;
  approvalIssuedAtUnixMs: bigint;
  approvalExpiresAtUnixMs: bigint;
  runId: string;
  projectWalletAddress: string;
  originalReviewDigest: string;
  originalMessageSha256: string;
  maxStage0DebitLamports: bigint;
}>;

type ParsedSnapshot = Readonly<{
  scope: CappedInitialLiquidityStage0RunAssessmentImmutableScope;
  plan: CappedInitialLiquidityTestMintSetupPlan;
}>;

const trustedCollectorResults = new WeakSet<object>();
const trustedFreshDynamicReviews = new WeakMap<
  object,
  CappedInitialLiquidityStage0FreshDynamicReadOnlyReview
>();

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

function isExactEmptyArray(value: unknown): value is readonly [] {
  return Array.isArray(value) &&
    Object.getPrototypeOf(value) === Array.prototype &&
    value.length === 0 &&
    Reflect.ownKeys(value).length === 1 &&
    Reflect.ownKeys(value)[0] === 'length';
}

function frozenBlocker(
  code: CappedInitialLiquidityStage0DynamicReviewCollectorBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0DynamicReviewCollectorBlocker {
  return Object.freeze({ code, message });
}

function report(
  blockers: readonly CappedInitialLiquidityStage0DynamicReviewCollectorBlocker[],
  commitment: CappedInitialLiquidityStage0FreshDynamicReadOnlyReview | null = null,
): CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult {
  const commitmentDigest = commitment === null
    ? null
    : digestCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(commitment);
  const result = Object.freeze({
    status: commitment !== null && commitmentDigest !== null && blockers.length === 0 ? 'READY' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    commitmentDigest: blockers.length === 0 ? commitmentDigest : null,
    collectedAtUnixMs: blockers.length === 0 && commitment !== null ? commitment.collectedAtUnixMs : null,
    blockers: Object.freeze([...blockers]),
  }) as CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult;
  trustedCollectorResults.add(result);
  if (result.status === 'READY' && commitment !== null) {
    trustedFreshDynamicReviews.set(result, commitment);
  }
  return result;
}

function blocked(
  code: CappedInitialLiquidityStage0DynamicReviewCollectorBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult {
  return report([frozenBlocker(code, message)]);
}

function parseCandidate(value: unknown): ParsedCandidate | null {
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
  ]) ||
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
    tenantId: value.approvedByTenantId,
    projectWalletId: value.projectWalletId,
    projectWalletAddress: value.projectWalletAddress,
    runId: value.runId,
    originalReviewDigest: value.reviewDigest,
    originalMessageSha256: value.messageSha256,
    maxStage0DebitLamports: value.maxStage0DebitLamports,
    approvalId: value.issuedApprovalId,
  });
}

function parseApproval(value: unknown): ParsedApproval | null {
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
    approvalIssuedAtUnixMs: value.issuedAtUnixMs,
    approvalExpiresAtUnixMs: approval.expiresAtUnixMs,
    runId: approval.runId,
    projectWalletAddress: approval.projectWalletAddress,
    originalReviewDigest: approval.reviewDigest,
    originalMessageSha256: approval.messageSha256,
    maxStage0DebitLamports: approval.maxStage0DebitLamports,
  });
}

function parseDurableContext(value: unknown): CappedInitialLiquidityStage0PreSignDurableContext | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'projectWalletId',
    'tenantId',
    'projectWalletAddress',
    'run',
  ]) ||
    !validIdentifier(value.projectWalletId) ||
    !validIdentifier(value.tenantId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !isPlainDataRecord(value.run) ||
    !hasExactKeys(value.run, ['runId', 'isFresh', 'isClean']) ||
    !validRunId(value.run.runId) ||
    value.run.isFresh !== true ||
    value.run.isClean !== true
  ) {
    return null;
  }
  return Object.freeze({
    projectWalletId: value.projectWalletId,
    tenantId: value.tenantId,
    projectWalletAddress: value.projectWalletAddress,
    run: Object.freeze({ runId: value.run.runId, isFresh: true, isClean: true }),
  });
}

function immutableScopeFrom(
  candidate: ParsedCandidate,
  approval: ParsedApproval,
): CappedInitialLiquidityStage0RunAssessmentImmutableScope | null {
  if (
    candidate.approvalId !== approval.approvalId ||
    candidate.runId !== approval.runId ||
    candidate.projectWalletAddress !== approval.projectWalletAddress ||
    candidate.originalReviewDigest !== approval.originalReviewDigest ||
    candidate.originalMessageSha256 !== approval.originalMessageSha256 ||
    candidate.maxStage0DebitLamports !== approval.maxStage0DebitLamports
  ) {
    return null;
  }
  return Object.freeze({
    candidateId: candidate.candidateId,
    approvalId: approval.approvalId,
    approvalDigest: approval.approvalDigest,
    approvalIssuedAtUnixMs: approval.approvalIssuedAtUnixMs,
    approvalExpiresAtUnixMs: approval.approvalExpiresAtUnixMs,
    tenantId: candidate.tenantId,
    projectWalletId: candidate.projectWalletId,
    projectWalletAddress: candidate.projectWalletAddress,
    runId: candidate.runId,
    originalReviewDigest: candidate.originalReviewDigest,
    originalMessageSha256: candidate.originalMessageSha256,
    maxStage0DebitLamports: candidate.maxStage0DebitLamports,
  });
}

function parseSnapshot(value: unknown): ParsedSnapshot | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'candidate',
    'approval',
    'plan',
    'durable',
  ]) || !isPlainDataRecord(value.plan)) {
    return null;
  }
  const candidate = parseCandidate(value.candidate);
  const approval = parseApproval(value.approval);
  const durable = parseDurableContext(value.durable);
  const scope = candidate === null || approval === null ? null : immutableScopeFrom(candidate, approval);
  if (
    candidate === null ||
    approval === null ||
    durable === null ||
    scope === null ||
    durable.tenantId !== scope.tenantId ||
    durable.projectWalletId !== scope.projectWalletId ||
    durable.projectWalletAddress !== scope.projectWalletAddress ||
    durable.run.runId !== scope.runId ||
    value.plan.runId !== scope.runId ||
    value.plan.projectWalletAddress !== scope.projectWalletAddress
  ) {
    return null;
  }
  return Object.freeze({
    scope,
    plan: value.plan as CappedInitialLiquidityTestMintSetupPlan,
  });
}

function parseImmutableScope(
  value: unknown,
): CappedInitialLiquidityStage0RunAssessmentImmutableScope | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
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
  ]) ||
    !validIdentifier(value.candidateId) ||
    !validIdentifier(value.approvalId) ||
    !validDigest(value.approvalDigest) ||
    !validTimestamp(value.approvalIssuedAtUnixMs) ||
    !validTimestamp(value.approvalExpiresAtUnixMs) ||
    value.approvalExpiresAtUnixMs <= value.approvalIssuedAtUnixMs ||
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validRunId(value.runId) ||
    !validDigest(value.originalReviewDigest) ||
    !validDigest(value.originalMessageSha256) ||
    !validDebitCap(value.maxStage0DebitLamports)
  ) {
    return null;
  }
  return Object.freeze({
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
  });
}

function scopesMatch(
  actual: CappedInitialLiquidityStage0RunAssessmentImmutableScope,
  expected: CappedInitialLiquidityStage0RunAssessmentImmutableScope,
): boolean {
  return actual.candidateId === expected.candidateId &&
    actual.approvalId === expected.approvalId &&
    actual.approvalDigest === expected.approvalDigest &&
    actual.approvalIssuedAtUnixMs === expected.approvalIssuedAtUnixMs &&
    actual.approvalExpiresAtUnixMs === expected.approvalExpiresAtUnixMs &&
    actual.tenantId === expected.tenantId &&
    actual.projectWalletId === expected.projectWalletId &&
    actual.projectWalletAddress === expected.projectWalletAddress &&
    actual.runId === expected.runId &&
    actual.originalReviewDigest === expected.originalReviewDigest &&
    actual.originalMessageSha256 === expected.originalMessageSha256 &&
    actual.maxStage0DebitLamports === expected.maxStage0DebitLamports;
}

function serializableFreshDynamicReview(
  review: CappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
) {
  return {
    approvalDigest: review.approvalDigest,
    approvalExpiresAtUnixMs: review.approvalExpiresAtUnixMs.toString(10),
    approvalId: review.approvalId,
    approvalIssuedAtUnixMs: review.approvalIssuedAtUnixMs.toString(10),
    candidateId: review.candidateId,
    collectedAtUnixMs: review.collectedAtUnixMs.toString(10),
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_KIND,
    maxStage0DebitLamports: review.maxStage0DebitLamports.toString(10),
    observationDigest: review.observationDigest,
    originalMessageSha256: review.originalMessageSha256,
    originalReviewDigest: review.originalReviewDigest,
    projectWalletAddress: review.projectWalletAddress,
    projectWalletId: review.projectWalletId,
    reviewDigest: review.reviewDigest,
    runId: review.runId,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION,
    tenantId: review.tenantId,
  };
}

function parseFreshDynamicReview(
  value: unknown,
): CappedInitialLiquidityStage0FreshDynamicReadOnlyReview | null {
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
    'reviewDigest',
    'observationDigest',
    'collectedAtUnixMs',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_KIND ||
    !validIdentifier(value.candidateId) ||
    !validIdentifier(value.approvalId) ||
    !validDigest(value.approvalDigest) ||
    !validTimestamp(value.approvalIssuedAtUnixMs) ||
    !validTimestamp(value.approvalExpiresAtUnixMs) ||
    value.approvalExpiresAtUnixMs <= value.approvalIssuedAtUnixMs ||
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validRunId(value.runId) ||
    !validDigest(value.originalReviewDigest) ||
    !validDigest(value.originalMessageSha256) ||
    !validDebitCap(value.maxStage0DebitLamports) ||
    !validDigest(value.reviewDigest) ||
    !validDigest(value.observationDigest) ||
    !validTimestamp(value.collectedAtUnixMs)
  ) {
    return null;
  }
  const scope = parseImmutableScope({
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
  });
  const expectedObservationDigest = scope === null
    ? null
    : digestCappedInitialLiquidityStage0DynamicObservationCommitment(
      observationCommitmentFrom(scope, value.reviewDigest, value.collectedAtUnixMs),
    );
  if (expectedObservationDigest === null || value.observationDigest !== expectedObservationDigest) {
    return null;
  }
  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_KIND,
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
    reviewDigest: value.reviewDigest,
    observationDigest: value.observationDigest,
    collectedAtUnixMs: value.collectedAtUnixMs,
  });
}

/** Rebuild exact dynamic evidence; this codec does not itself grant provenance. */
export function canonicalizeCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(
  value: unknown,
): CappedInitialLiquidityStage0FreshDynamicReadOnlyReview | null {
  return parseFreshDynamicReview(value);
}

/** Serialize exact dynamic evidence with alphabetically ordered keys and decimal bigints. */
export function serializeCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(
  value: unknown,
): string | null {
  const review = parseFreshDynamicReview(value);
  return review === null ? null : JSON.stringify(serializableFreshDynamicReview(review));
}

/** SHA-256 of exact scope-bound dynamic review evidence. */
export function digestCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(
  value: unknown,
): string | null {
  const serialized = serializeCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(value);
  return serialized === null
    ? null
    : `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

function observationCommitmentFrom(
  scope: CappedInitialLiquidityStage0RunAssessmentImmutableScope,
  freshReviewDigest: string,
  collectedAtUnixMs: bigint,
): CappedInitialLiquidityStage0DynamicObservationCommitment {
  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_KIND,
    candidateId: scope.candidateId,
    approvalId: scope.approvalId,
    approvalDigest: scope.approvalDigest,
    approvalIssuedAtUnixMs: scope.approvalIssuedAtUnixMs,
    approvalExpiresAtUnixMs: scope.approvalExpiresAtUnixMs,
    tenantId: scope.tenantId,
    projectWalletId: scope.projectWalletId,
    projectWalletAddress: scope.projectWalletAddress,
    runId: scope.runId,
    originalReviewDigest: scope.originalReviewDigest,
    originalMessageSha256: scope.originalMessageSha256,
    maxStage0DebitLamports: scope.maxStage0DebitLamports,
    freshReviewDigest,
    collectedAtUnixMs,
  });
}

function parseObservationCommitment(
  value: unknown,
): CappedInitialLiquidityStage0DynamicObservationCommitment | null {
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
    'freshReviewDigest',
    'collectedAtUnixMs',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_KIND ||
    !validDigest(value.freshReviewDigest) ||
    !validTimestamp(value.collectedAtUnixMs)
  ) {
    return null;
  }
  const scope = parseImmutableScope({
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
  });
  return scope === null
    ? null
    : observationCommitmentFrom(scope, value.freshReviewDigest, value.collectedAtUnixMs);
}

function serializableObservationCommitment(
  commitment: CappedInitialLiquidityStage0DynamicObservationCommitment,
) {
  return {
    approvalDigest: commitment.approvalDigest,
    approvalExpiresAtUnixMs: commitment.approvalExpiresAtUnixMs.toString(10),
    approvalId: commitment.approvalId,
    approvalIssuedAtUnixMs: commitment.approvalIssuedAtUnixMs.toString(10),
    candidateId: commitment.candidateId,
    collectedAtUnixMs: commitment.collectedAtUnixMs.toString(10),
    freshReviewDigest: commitment.freshReviewDigest,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_KIND,
    maxStage0DebitLamports: commitment.maxStage0DebitLamports.toString(10),
    originalMessageSha256: commitment.originalMessageSha256,
    originalReviewDigest: commitment.originalReviewDigest,
    projectWalletAddress: commitment.projectWalletAddress,
    projectWalletId: commitment.projectWalletId,
    runId: commitment.runId,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_SCHEMA_VERSION,
    tenantId: commitment.tenantId,
  };
}

/** Rebuild exact dynamic observation material before it is hashed. */
export function canonicalizeCappedInitialLiquidityStage0DynamicObservationCommitment(
  value: unknown,
): CappedInitialLiquidityStage0DynamicObservationCommitment | null {
  return parseObservationCommitment(value);
}

/** Serialize exact observation material with alphabetically ordered keys. */
export function serializeCappedInitialLiquidityStage0DynamicObservationCommitment(
  value: unknown,
): string | null {
  const commitment = parseObservationCommitment(value);
  return commitment === null ? null : JSON.stringify(serializableObservationCommitment(commitment));
}

/** SHA-256 of the exact scope-bound fresh observation commitment. */
export function digestCappedInitialLiquidityStage0DynamicObservationCommitment(
  value: unknown,
): string | null {
  const serialized = serializeCappedInitialLiquidityStage0DynamicObservationCommitment(value);
  return serialized === null
    ? null
    : `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

function readyCollection(
  value: unknown,
): Readonly<{ observed: CappedInitialLiquidityStage0ObservedFacts; review: CappedInitialLiquidityStage0ReviewReport }> | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'status',
    'executionAuthorization',
    'observed',
    'review',
    'blockers',
  ]) ||
    value.status !== 'READY' ||
    value.executionAuthorization !== 'NOT_GRANTED' ||
    !isExactEmptyArray(value.blockers) ||
    !isPlainDataRecord(value.observed) ||
    !isPlainDataRecord(value.review) ||
    value.review.status !== 'READY_FOR_HUMAN_REVIEW' ||
    value.review.executionAuthorization !== 'NOT_GRANTED' ||
    !validDigest(value.review.reviewDigest) ||
    !isExactEmptyArray(value.review.blockers)
  ) {
    return null;
  }
  return Object.freeze({
    observed: value.observed as CappedInitialLiquidityStage0ObservedFacts,
    review: value.review as CappedInitialLiquidityStage0ReviewReport,
  });
}

function validSnapshotSource(value: unknown): value is CappedInitialLiquidityStage0TrustedDynamicReviewSnapshotSource {
  return isPlainDataRecord(value) &&
    typeof value.loadTrustedStage0DynamicReviewSnapshot === 'function';
}

function validTrustedClock(value: unknown): value is CappedInitialLiquidityStage0TrustedAssessmentClock {
  return isPlainDataRecord(value) && typeof value.getTrustedCurrentUnixMs === 'function';
}

function validReadOnlyFactsPort(value: unknown): value is CappedInitialLiquidityStage0ReadOnlyFactsRpc {
  return isPlainDataRecord(value) &&
    typeof value.getGenesisHash === 'function' &&
    typeof value.getBalanceLamports === 'function' &&
    typeof value.getAccountAllocation === 'function' &&
    typeof value.getLatestBlockhash === 'function' &&
    typeof value.getRentExemptLamports === 'function' &&
    typeof value.getFeeLamportsForMessage === 'function';
}

async function read<T>(operation: () => Promise<T>): Promise<Readonly<{ ok: true; value: T }> | Readonly<{ ok: false }>> {
  try {
    return Object.freeze({ ok: true, value: await operation() });
  } catch {
    return Object.freeze({ ok: false });
  }
}

/** Runtime provenance verifier for the opaque no-argument collector result. */
export function isCappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult(
  value: unknown,
): value is CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult {
  return value !== null && typeof value === 'object' && trustedCollectorResults.has(value);
}

/**
 * Return canonical fresh evidence only for a branded READY result whose
 * private scope exactly matches the current candidate and approval.
 */
export function trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(
  result: unknown,
  expectedScope: CappedInitialLiquidityStage0RunAssessmentImmutableScope | unknown,
): CappedInitialLiquidityStage0FreshDynamicReadOnlyReview | null {
  if (!isCappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult(result)) return null;
  const expected = parseImmutableScope(expectedScope);
  const review = trustedFreshDynamicReviews.get(result);
  if (
    expected === null ||
    review === undefined ||
    result.status !== 'READY' ||
    result.executionAuthorization !== 'NOT_GRANTED' ||
    result.signingAuthorization !== 'NOT_GRANTED' ||
    result.broadcastAuthorization !== 'NOT_GRANTED' ||
    result.collectedAtUnixMs !== review.collectedAtUnixMs ||
    !isExactEmptyArray(result.blockers) ||
    !scopesMatch({
      candidateId: review.candidateId,
      approvalId: review.approvalId,
      approvalDigest: review.approvalDigest,
      approvalIssuedAtUnixMs: review.approvalIssuedAtUnixMs,
      approvalExpiresAtUnixMs: review.approvalExpiresAtUnixMs,
      tenantId: review.tenantId,
      projectWalletId: review.projectWalletId,
      projectWalletAddress: review.projectWalletAddress,
      runId: review.runId,
      originalReviewDigest: review.originalReviewDigest,
      originalMessageSha256: review.originalMessageSha256,
      maxStage0DebitLamports: review.maxStage0DebitLamports,
    }, expected) ||
    result.commitmentDigest !== digestCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(review)
  ) {
    return null;
  }
  return parseFreshDynamicReview(review);
}

/**
 * Construct the only dynamic source accepted by RunAssessment. The method is
 * deliberately no-argument: the caller receives a sanitized status, not a
 * way to choose a wallet, run, plan, source facts, or assessment timestamp.
 */
export function createCappedInitialLiquidityStage0RunAssessmentDynamicCollector(
  snapshotSource: CappedInitialLiquidityStage0TrustedDynamicReviewSnapshotSource | unknown,
  factsPort: CappedInitialLiquidityStage0ReadOnlyFactsRpc | unknown,
  trustedClock: CappedInitialLiquidityStage0TrustedAssessmentClock | unknown,
): CappedInitialLiquidityStage0DynamicReviewCollector {
  return Object.freeze({
    async collectTrustedFreshDynamicReadOnlyReview(): Promise<CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult> {
      if (!validSnapshotSource(snapshotSource)) {
        return blocked('SNAPSHOT_SOURCE_INVALID', 'Stage 0 dynamic collection requires the trusted no-argument snapshot source.');
      }
      if (!validReadOnlyFactsPort(factsPort)) {
        return blocked('READ_ONLY_FACTS_PORT_INVALID', 'Stage 0 dynamic collection requires the complete attenuated read-only facts port.');
      }
      if (!validTrustedClock(trustedClock)) {
        return blocked('TRUSTED_CLOCK_INVALID', 'Stage 0 dynamic collection requires the trusted assessment clock.');
      }

      const sourceValue = await read(() => snapshotSource.loadTrustedStage0DynamicReviewSnapshot());
      if (!sourceValue.ok || sourceValue.value === null) {
        return blocked('TRUSTED_SNAPSHOT_UNAVAILABLE', 'The trusted Stage 0 dynamic snapshot is unavailable.');
      }
      let detached: unknown;
      try {
        detached = structuredClone(sourceValue.value);
      } catch {
        return blocked('TRUSTED_SNAPSHOT_INVALID', 'The trusted Stage 0 dynamic snapshot could not be detached for validation.');
      }
      const snapshot = parseSnapshot(detached);
      if (snapshot === null) {
        return blocked('TRUSTED_SNAPSHOT_INVALID', 'The trusted Stage 0 dynamic snapshot does not bind one exact candidate, approval, wallet, and run.');
      }

      let collected: Awaited<ReturnType<typeof collectCappedInitialLiquidityStage0ReadOnlyFacts>>;
      try {
        collected = await collectCappedInitialLiquidityStage0ReadOnlyFacts(factsPort, {
          plan: snapshot.plan,
          signerPublicAddress: snapshot.scope.projectWalletAddress,
          run: { runId: snapshot.scope.runId, isFresh: true, isClean: true },
        });
      } catch {
        return blocked('READ_ONLY_FACT_COLLECTION_BLOCKED', 'The dynamic read-only fact collection did not complete safely.');
      }
      const ready = readyCollection(collected);
      if (ready === null) {
        return collected.status === 'BLOCKED'
          ? blocked('READ_ONLY_FACT_COLLECTION_BLOCKED', 'Fresh dynamic facts did not pass the read-only Stage 0 review.')
          : blocked('READ_ONLY_FACT_COLLECTION_INVALID', 'Fresh dynamic facts did not return the exact READY evidence shape.');
      }

      const collectedAt = await read(() => trustedClock.getTrustedCurrentUnixMs());
      if (!collectedAt.ok || !validTimestamp(collectedAt.value)) {
        return blocked('TRUSTED_CLOCK_UNAVAILABLE', 'The trusted assessment clock did not provide a bounded collection time.');
      }
      if (
        collectedAt.value < snapshot.scope.approvalIssuedAtUnixMs ||
        collectedAt.value >= snapshot.scope.approvalExpiresAtUnixMs
      ) {
        return blocked('APPROVAL_NOT_LIVE_AT_COLLECTION', 'The pending approval was not live when fresh dynamic facts were completed.');
      }
      let recomputedReviewDigest: string;
      try {
        recomputedReviewDigest = digestCappedInitialLiquidityStage0Review(snapshot.plan, ready.observed);
      } catch {
        return blocked('DYNAMIC_COMMITMENT_INVALID', 'Fresh dynamic facts could not be committed canonically.');
      }
      if (recomputedReviewDigest !== ready.review.reviewDigest) {
        return blocked('DYNAMIC_COMMITMENT_INVALID', 'Fresh dynamic facts no longer match the read-only review digest.');
      }
      const review = parseFreshDynamicReview({
        schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_SCHEMA_VERSION,
        kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_READ_ONLY_REVIEW_KIND,
        candidateId: snapshot.scope.candidateId,
        approvalId: snapshot.scope.approvalId,
        approvalDigest: snapshot.scope.approvalDigest,
        approvalIssuedAtUnixMs: snapshot.scope.approvalIssuedAtUnixMs,
        approvalExpiresAtUnixMs: snapshot.scope.approvalExpiresAtUnixMs,
        tenantId: snapshot.scope.tenantId,
        projectWalletId: snapshot.scope.projectWalletId,
        projectWalletAddress: snapshot.scope.projectWalletAddress,
        runId: snapshot.scope.runId,
        originalReviewDigest: snapshot.scope.originalReviewDigest,
        originalMessageSha256: snapshot.scope.originalMessageSha256,
        maxStage0DebitLamports: snapshot.scope.maxStage0DebitLamports,
        reviewDigest: recomputedReviewDigest,
        observationDigest: digestCappedInitialLiquidityStage0DynamicObservationCommitment(
          observationCommitmentFrom(snapshot.scope, recomputedReviewDigest, collectedAt.value),
        ),
        collectedAtUnixMs: collectedAt.value,
      });
      if (review === null || digestCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(review) === null) {
        return blocked('DYNAMIC_COMMITMENT_INVALID', 'Fresh dynamic facts could not form exact canonical evidence.');
      }
      return report([], review);
    },
  });
}
