/**
 * Read-only, no-sign revalidation of the exact Stage 0 message that was
 * previously reviewed and approved. This deliberately has no work-source,
 * receipt, database, custody, signer, or submission dependency so the same
 * checks can run before a run-readiness receipt is issued and again at the
 * final pre-sign boundary.
 *
 * The component never returns an unsigned transaction or message. A READY
 * result is evidence only; it does not authorize signing, broadcasting, or
 * any other state change.
 */

import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS,
} from './cappedInitialLiquidityProxyPlan.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0ApprovalPayload,
  digestCappedInitialLiquidityStage0ApprovalPayload,
  type CappedInitialLiquidityStage0ApprovalPayload,
} from './cappedInitialLiquidityStage0ApprovalState.js';
import {
  buildCappedInitialLiquidityStage0ReviewedTransaction,
} from './cappedInitialLiquidityStage0ReviewedTransaction.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
  type CappedInitialLiquidityStage0ObservedFacts,
  type CappedInitialLiquidityStage0ReviewReport,
} from './cappedInitialLiquidityStage0Review.js';
import type { CappedInitialLiquidityTestMintSetupPlan } from './cappedInitialLiquidityTestMintPlan.js';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_KIND =
  'CAPPED_DEVNET_STAGE0_ORIGINAL_APPROVED_MESSAGE_REVALIDATION' as const;

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const MAX_UNIX_MS = 253_402_300_799_999n;

/** The two rent values are quoted separately so their original binding is checked. */
export type CappedInitialLiquidityStage0PreSignRentAccount =
  | 'SPL_LEGACY_MINT'
  | 'SPL_LEGACY_TOKEN_ACCOUNT';

/** The only account-state answer this gate accepts from its injected reader. */
export type CappedInitialLiquidityStage0PreSignAccountAllocation = 'UNALLOCATED' | 'ALLOCATED';

/**
 * A deliberately narrow, read-only revalidation port. The implementation may
 * use public-chain reads and a public identity lookup, but it is not given a
 * broader client and cannot invoke a state-changing operation.
 */
export type CappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort = Readonly<{
  getCurrentUnixMs(): Promise<bigint>;
  getGenesisHash(): Promise<string>;
  getSignerPublicAddress(): Promise<string>;
  getWalletBalanceLamports(publicAddress: string): Promise<bigint>;
  getAccountAllocation(
    publicAddress: string,
  ): Promise<CappedInitialLiquidityStage0PreSignAccountAllocation>;
  getRentExemptLamports(kind: CappedInitialLiquidityStage0PreSignRentAccount): Promise<bigint>;
  /** Receives a defensive copy of the internally rebuilt unsigned message. */
  getFeeLamportsForMessage(message: Uint8Array): Promise<bigint | null>;
  /** Tests the original reviewed blockhash without replacing it. */
  isBlockhashStillValid(blockhash: string): Promise<boolean>;
}>;

/** Backward-compatible name retained for the thin pre-sign facade. */
export type CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort =
  CappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort;

/**
 * Durable candidate fields needed at this narrow boundary. The source maps
 * its private persistence row into this data-only record; this module does
 * not import or depend on that store.
 */
export type CappedInitialLiquidityStage0IssuedCandidate = Readonly<{
  candidateId: string;
  projectWalletId: string;
  approvedByTenantId: string;
  state: 'ISSUED';
  runId: string;
  projectWalletAddress: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
  issuedApprovalId: string;
  failureCode: null;
}>;

/**
 * Data-only representation of the existing one-use approval record. The
 * real storage source owns its retrieval and later state transition; this
 * component only verifies the currently returned PENDING record.
 */
export type CappedInitialLiquidityStage0PendingApproval = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND;
  approval: CappedInitialLiquidityStage0ApprovalPayload;
  approvalDigest: string;
  state: 'PENDING';
  revision: bigint;
  issuedAtUnixMs: bigint;
  stateChangedAtUnixMs: bigint;
  consumptionId: null;
  failureCode: null;
}>;

/** The durable context must be independent of the earlier public facts. */
export type CappedInitialLiquidityStage0PreSignDurableContext = Readonly<{
  projectWalletId: string;
  tenantId: string;
  projectWalletAddress: string;
  run: Readonly<{
    runId: string;
    isFresh: boolean;
    isClean: boolean;
  }>;
}>;

/**
 * Data required to prove the original candidate/approval scope is still
 * viable. It deliberately does not contain a run-readiness receipt.
 */
export type CappedInitialLiquidityStage0TrustedApprovedMessageWork = Readonly<{
  candidate: CappedInitialLiquidityStage0IssuedCandidate;
  approval: CappedInitialLiquidityStage0PendingApproval;
  plan: CappedInitialLiquidityTestMintSetupPlan;
  observed: CappedInitialLiquidityStage0ObservedFacts;
  priorReview: CappedInitialLiquidityStage0ReviewReport;
  durable: CappedInitialLiquidityStage0PreSignDurableContext;
}>;

/** Backward-compatible name retained for existing pre-sign work sources. */
export type CappedInitialLiquidityStage0TrustedPreSignWork =
  CappedInitialLiquidityStage0TrustedApprovedMessageWork;

export type CappedInitialLiquidityStage0PreSignReadinessBlocker = Readonly<{
  code:
    | 'WORK_SOURCE_INVALID'
    | 'REVALIDATION_PORT_INVALID'
    | 'TRUSTED_WORK_UNAVAILABLE'
    | 'TRUSTED_WORK_INVALID'
    | 'CANDIDATE_NOT_ISSUED'
    | 'APPROVAL_NOT_PENDING'
    | 'CANDIDATE_APPROVAL_LINK_INVALID'
    | 'APPROVAL_NOT_LIVE'
    | 'APPROVAL_EXPIRED'
    | 'REVIEWED_TRANSACTION_BLOCKED'
    | 'REVIEWED_TRANSACTION_INVALID'
    | 'DURABLE_CONTEXT_MISMATCH'
    | 'CURRENT_TIME_UNAVAILABLE'
    | 'DEVNET_GENESIS_UNAVAILABLE'
    | 'DEVNET_GENESIS_MISMATCH'
    | 'SIGNER_PUBLIC_IDENTITY_UNAVAILABLE'
    | 'SIGNER_PUBLIC_IDENTITY_MISMATCH'
    | 'WALLET_BALANCE_UNAVAILABLE'
    | 'MINIMUM_RESERVE_BREACHED'
    | 'MINT_ALLOCATION_UNAVAILABLE'
    | 'MINT_ALREADY_ALLOCATED'
    | 'PROJECT_ATA_ALLOCATION_UNAVAILABLE'
    | 'PROJECT_ATA_ALREADY_ALLOCATED'
    | 'MINT_RENT_UNAVAILABLE'
    | 'MINT_RENT_MISMATCH'
    | 'PROJECT_ATA_RENT_UNAVAILABLE'
    | 'PROJECT_ATA_RENT_MISMATCH'
    | 'FEE_QUOTE_UNAVAILABLE'
    | 'FEE_QUOTE_MISMATCH'
    | 'ORIGINAL_BLOCKHASH_INVALID';
  message: string;
}>;

/**
 * Canonical, data-only evidence of a successful revalidation. It intentionally
 * contains only immutable identifiers, hashes, amounts, and public read
 * results: not an unsigned message, transaction, key, or signer capability.
 */
export type CappedInitialLiquidityStage0ApprovedMessageRevalidationProof = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_KIND;
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  candidateId: string;
  approvalId: string;
  approvalDigest: string;
  approvalIssuedAtUnixMs: bigint;
  approvalExpiresAtUnixMs: bigint;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
  originalBlockhash: string;
  originalMintRentLamports: bigint;
  originalAtaRentLamports: bigint;
  originalFeeLamports: bigint;
  revalidatedGenesisHash: string;
  revalidatedSignerPublicAddress: string;
  revalidatedWalletBalanceLamports: bigint;
  mintIsUnallocated: true;
  projectTokenAtaIsUnallocated: true;
  revalidatedMintRentLamports: bigint;
  revalidatedAtaRentLamports: bigint;
  revalidatedFeeLamports: bigint;
  originalBlockhashStillValid: true;
  firstCheckedAtUnixMs: bigint;
  finalCheckedAtUnixMs: bigint;
}>;

/**
 * The safe result intentionally exposes only a digest and final trusted clock
 * value. Its proof is not an input to any persistence API and grants no
 * signing or broadcast authority.
 */
export type CappedInitialLiquidityStage0ApprovedMessageRevalidationResult = Readonly<{
  status: 'READY' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  proofDigest: string | null;
  revalidatedAtUnixMs: bigint | null;
  blockers: readonly CappedInitialLiquidityStage0PreSignReadinessBlocker[];
}>;

declare const approvedMessageRevalidationResultBrand: unique symbol;

/**
 * An opaque result minted only by this module's actual no-sign revalidator.
 * Its compile-time marker prevents accidental construction at typed seams;
 * `isCappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult`
 * supplies the runtime WeakSet provenance check for untyped data.
 */
export type CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult =
  CappedInitialLiquidityStage0ApprovedMessageRevalidationResult & Readonly<{
    readonly [approvedMessageRevalidationResultBrand]: true;
  }>;

/** Exact immutable scope a branded READY result must carry into a later gate. */
export type CappedInitialLiquidityStage0ApprovedMessageRevalidationScope = Readonly<{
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

/** Digest-only commitment extracted after a branded result matches exact scope. */
export type CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationCommitment = Readonly<{
  proofDigest: string;
  revalidatedAtUnixMs: bigint;
}>;

export type CappedInitialLiquidityStage0ApprovedMessageRevalidation = Readonly<{
  revalidateTrustedApprovedMessage(): Promise<CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult>;
}>;

type UnknownRecord = Record<string, unknown>;

const trustedApprovedMessageRevalidationResults = new WeakSet<object>();
const trustedApprovedMessageRevalidationScopes = new WeakMap<
  object,
  CappedInitialLiquidityStage0ApprovedMessageRevalidationScope
>();

type ParsedCandidate = CappedInitialLiquidityStage0IssuedCandidate;

type ParsedApproval = Readonly<{
  approval: CappedInitialLiquidityStage0ApprovalPayload;
  approvalDigest: string;
  issuedAtUnixMs: bigint;
}>;

type ParsedDurableContext = CappedInitialLiquidityStage0PreSignDurableContext;

type ParsedTrustedWork = Readonly<{
  candidate: ParsedCandidate;
  approval: ParsedApproval;
  plan: CappedInitialLiquidityTestMintSetupPlan;
  observed: CappedInitialLiquidityStage0ObservedFacts;
  priorReview: CappedInitialLiquidityStage0ReviewReport;
  durable: ParsedDurableContext;
}>;

type RebuiltReviewedMessage = Readonly<{
  reviewDigest: string;
  messageSha256: string;
  message: Uint8Array;
  stage0DebitLamports: bigint;
  futureLiquidityLamports: bigint;
  overallProjectedDebitLamports: bigint;
  originalBlockhash: string;
  originalMintRentLamports: bigint;
  originalAtaRentLamports: bigint;
  originalFeeLamports: bigint;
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

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function nonNegativeBigint(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n;
}

function positiveBigint(value: unknown): value is bigint {
  return typeof value === 'bigint' && value > 0n;
}

function validTimestamp(value: unknown): value is bigint {
  return nonNegativeBigint(value) && value <= MAX_UNIX_MS;
}

function validIdentifier(value: unknown): value is string {
  return nonEmptyString(value) && IDENTIFIER_PATTERN.test(value);
}

function validRunId(value: unknown): value is string {
  return nonEmptyString(value) && RUN_ID_PATTERN.test(value) && value.toLowerCase() !== 'current';
}

function validDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_DIGEST_PATTERN.test(value);
}

function validPublicAddress(value: unknown): value is string {
  if (!nonEmptyString(value)) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function parseApprovedMessageRevalidationScope(
  value: unknown,
): CappedInitialLiquidityStage0ApprovedMessageRevalidationScope | null {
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
    !positiveBigint(value.maxStage0DebitLamports)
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

function revalidationScopeFromWork(
  work: ParsedTrustedWork,
): CappedInitialLiquidityStage0ApprovedMessageRevalidationScope {
  return Object.freeze({
    candidateId: work.candidate.candidateId,
    approvalId: work.approval.approval.approvalId,
    approvalDigest: work.approval.approvalDigest,
    approvalIssuedAtUnixMs: work.approval.issuedAtUnixMs,
    approvalExpiresAtUnixMs: work.approval.approval.expiresAtUnixMs,
    tenantId: work.durable.tenantId,
    projectWalletId: work.durable.projectWalletId,
    projectWalletAddress: work.durable.projectWalletAddress,
    runId: work.durable.run.runId,
    originalReviewDigest: work.candidate.reviewDigest,
    originalMessageSha256: work.candidate.messageSha256,
    maxStage0DebitLamports: work.candidate.maxStage0DebitLamports,
  });
}

function revalidationScopesMatch(
  actual: CappedInitialLiquidityStage0ApprovedMessageRevalidationScope,
  expected: CappedInitialLiquidityStage0ApprovedMessageRevalidationScope,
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

function digestMessage(message: Uint8Array): string {
  return `sha256:${createHash('sha256').update(message).digest('hex')}`;
}

function frozenBlocker(
  code: CappedInitialLiquidityStage0PreSignReadinessBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0PreSignReadinessBlocker {
  return Object.freeze({ code, message });
}

function report(
  blockers: readonly CappedInitialLiquidityStage0PreSignReadinessBlocker[],
  proofDigest: string | null = null,
  revalidatedAtUnixMs: bigint | null = null,
  scope: CappedInitialLiquidityStage0ApprovedMessageRevalidationScope | null = null,
): CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult {
  const result = Object.freeze({
    status: blockers.length === 0 && proofDigest !== null && revalidatedAtUnixMs !== null ? 'READY' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    proofDigest: blockers.length === 0 ? proofDigest : null,
    revalidatedAtUnixMs: blockers.length === 0 ? revalidatedAtUnixMs : null,
    blockers: Object.freeze([...blockers]),
  }) as CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult;
  trustedApprovedMessageRevalidationResults.add(result);
  if (result.status === 'READY' && scope !== null) {
    trustedApprovedMessageRevalidationScopes.set(result, scope);
  }
  return result;
}

function blocked(
  code: CappedInitialLiquidityStage0PreSignReadinessBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult {
  return report([frozenBlocker(code, message)]);
}

/**
 * Return true only for the frozen result object minted by this module. A
 * structurally identical caller-owned object, including a cloned READY
 * result, cannot cross this provenance boundary.
 */
export function isCappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult(
  value: unknown,
): value is CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult {
  return value !== null && typeof value === 'object' &&
    trustedApprovedMessageRevalidationResults.has(value);
}

/**
 * Extract digest-only evidence only when this exact branded READY result was
 * produced for the caller's immutable candidate/approval scope. The scope is
 * retained privately in a WeakMap, so a structurally forged or cloned result
 * cannot substitute a proof from another run.
 */
export function trustedCappedInitialLiquidityStage0ApprovedMessageRevalidationCommitment(
  result: unknown,
  expectedScope: CappedInitialLiquidityStage0ApprovedMessageRevalidationScope | unknown,
): CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationCommitment | null {
  if (!isCappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult(result)) return null;
  const expected = parseApprovedMessageRevalidationScope(expectedScope);
  const actual = trustedApprovedMessageRevalidationScopes.get(result);
  if (
    expected === null ||
    actual === undefined ||
    !revalidationScopesMatch(actual, expected) ||
    result.status !== 'READY' ||
    result.executionAuthorization !== 'NOT_GRANTED' ||
    result.signingAuthorization !== 'NOT_GRANTED' ||
    result.broadcastAuthorization !== 'NOT_GRANTED' ||
    result.blockers.length !== 0 ||
    !validDigest(result.proofDigest) ||
    !validTimestamp(result.revalidatedAtUnixMs)
  ) {
    return null;
  }
  return Object.freeze({
    proofDigest: result.proofDigest,
    revalidatedAtUnixMs: result.revalidatedAtUnixMs,
  });
}

export function isCappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort(
  value: unknown,
): value is CappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort {
  const port = isPlainDataRecord(value);
  return port &&
    typeof value.getCurrentUnixMs === 'function' &&
    typeof value.getGenesisHash === 'function' &&
    typeof value.getSignerPublicAddress === 'function' &&
    typeof value.getWalletBalanceLamports === 'function' &&
    typeof value.getAccountAllocation === 'function' &&
    typeof value.getRentExemptLamports === 'function' &&
    typeof value.getFeeLamportsForMessage === 'function' &&
    typeof value.isBlockhashStillValid === 'function';
}

function candidateFrom(value: unknown): ParsedCandidate | null {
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
    !nonEmptyString(value.candidateId) ||
    !nonEmptyString(value.projectWalletId) ||
    !nonEmptyString(value.approvedByTenantId) ||
    !nonEmptyString(value.runId) ||
    !nonEmptyString(value.projectWalletAddress) ||
    !nonEmptyString(value.reviewDigest) ||
    !nonEmptyString(value.messageSha256) ||
    !positiveBigint(value.maxStage0DebitLamports) ||
    !nonEmptyString(value.issuedApprovalId) ||
    value.failureCode !== null
  ) {
    return null;
  }
  if (value.state !== 'ISSUED') return null;
  return Object.freeze({
    candidateId: value.candidateId,
    projectWalletId: value.projectWalletId,
    approvedByTenantId: value.approvedByTenantId,
    state: 'ISSUED',
    runId: value.runId,
    projectWalletAddress: value.projectWalletAddress,
    reviewDigest: value.reviewDigest,
    messageSha256: value.messageSha256,
    maxStage0DebitLamports: value.maxStage0DebitLamports,
    issuedApprovalId: value.issuedApprovalId,
    failureCode: null,
  });
}

function pendingApprovalFrom(value: unknown): ParsedApproval | null {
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
  const approvalDigest = digestCappedInitialLiquidityStage0ApprovalPayload(approval);
  if (
    approval === null ||
    approvalDigest === null ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND ||
    value.approvalDigest !== approvalDigest ||
    value.state !== 'PENDING' ||
    value.revision !== 0n ||
    !nonNegativeBigint(value.issuedAtUnixMs) ||
    value.stateChangedAtUnixMs !== value.issuedAtUnixMs ||
    value.consumptionId !== null ||
    value.failureCode !== null
  ) {
    return null;
  }
  return Object.freeze({
    approval,
    approvalDigest,
    issuedAtUnixMs: value.issuedAtUnixMs,
  });
}

function durableContextFrom(value: unknown): ParsedDurableContext | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'projectWalletId',
    'tenantId',
    'projectWalletAddress',
    'run',
  ])) {
    return null;
  }
  const run = value.run;
  if (!isPlainDataRecord(run) || !hasExactKeys(run, ['runId', 'isFresh', 'isClean'])) return null;
  if (
    !nonEmptyString(value.projectWalletId) ||
    !nonEmptyString(value.tenantId) ||
    !nonEmptyString(value.projectWalletAddress) ||
    !nonEmptyString(run.runId) ||
    typeof run.isFresh !== 'boolean' ||
    typeof run.isClean !== 'boolean'
  ) {
    return null;
  }
  return Object.freeze({
    projectWalletId: value.projectWalletId,
    tenantId: value.tenantId,
    projectWalletAddress: value.projectWalletAddress,
    run: Object.freeze({ runId: run.runId, isFresh: run.isFresh, isClean: run.isClean }),
  });
}

function trustedWorkFrom(value: unknown): ParsedTrustedWork | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'candidate',
    'approval',
    'plan',
    'observed',
    'priorReview',
    'durable',
  ])) {
    return null;
  }
  const candidate = candidateFrom(value.candidate);
  const approval = pendingApprovalFrom(value.approval);
  const durable = durableContextFrom(value.durable);
  if (
    candidate === null ||
    approval === null ||
    durable === null ||
    !isPlainDataRecord(value.plan) ||
    !isPlainDataRecord(value.observed) ||
    !isPlainDataRecord(value.priorReview)
  ) {
    return null;
  }
  return Object.freeze({
    candidate,
    approval,
    plan: value.plan as CappedInitialLiquidityTestMintSetupPlan,
    observed: value.observed as CappedInitialLiquidityStage0ObservedFacts,
    priorReview: value.priorReview as CappedInitialLiquidityStage0ReviewReport,
    durable,
  });
}

function candidateBindsApproval(work: ParsedTrustedWork): boolean {
  const { candidate, approval, durable } = work;
  const payload = approval.approval;
  return candidate.issuedApprovalId === payload.approvalId &&
    candidate.projectWalletId === durable.projectWalletId &&
    candidate.approvedByTenantId === durable.tenantId &&
    candidate.runId === payload.runId &&
    candidate.projectWalletAddress === payload.projectWalletAddress &&
    candidate.reviewDigest === payload.reviewDigest &&
    candidate.messageSha256 === payload.messageSha256 &&
    candidate.maxStage0DebitLamports === payload.maxStage0DebitLamports;
}

function durableContextMatches(work: ParsedTrustedWork): boolean {
  const plan = work.plan as unknown as UnknownRecord;
  const run = work.durable.run;
  return work.durable.run.isFresh === true &&
    work.durable.run.isClean === true &&
    plan.runId === run.runId &&
    plan.projectWalletAddress === work.durable.projectWalletAddress &&
    work.candidate.runId === run.runId &&
    work.candidate.projectWalletAddress === work.durable.projectWalletAddress;
}

function observedQuoteFrom(
  observed: CappedInitialLiquidityStage0ObservedFacts,
): Readonly<{
  blockhash: string;
  mintRentLamports: bigint;
  ataRentLamports: bigint;
  feeLamports: bigint;
}> | null {
  const raw = observed as unknown as UnknownRecord;
  const quote = raw.quote;
  const recentBlockhash = raw.recentBlockhash;
  if (!isPlainDataRecord(quote) || !isPlainDataRecord(recentBlockhash)) return null;
  if (
    !nonEmptyString(quote.blockhash) ||
    quote.blockhash !== recentBlockhash.value ||
    !positiveBigint(quote.mintAccountRentLamports) ||
    !positiveBigint(quote.projectTokenAtaRentLamports) ||
    !positiveBigint(quote.feeLamports)
  ) {
    return null;
  }
  return Object.freeze({
    blockhash: quote.blockhash,
    mintRentLamports: quote.mintAccountRentLamports,
    ataRentLamports: quote.projectTokenAtaRentLamports,
    feeLamports: quote.feeLamports,
  });
}

async function rebuildReviewedMessage(
  work: ParsedTrustedWork,
): Promise<RebuiltReviewedMessage | CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult> {
  let reviewed: Awaited<ReturnType<typeof buildCappedInitialLiquidityStage0ReviewedTransaction>>;
  try {
    reviewed = await buildCappedInitialLiquidityStage0ReviewedTransaction({
      plan: work.plan,
      observed: work.observed,
      priorReview: work.priorReview,
    });
  } catch {
    return blocked('REVIEWED_TRANSACTION_BLOCKED', 'The reviewed Stage 0 transaction could not be rebuilt.');
  }
  if (reviewed.status !== 'READY_FOR_HUMAN_REVIEW' || reviewed.blockers.length !== 0) {
    return blocked('REVIEWED_TRANSACTION_BLOCKED', 'The reviewed Stage 0 transaction is no longer ready.');
  }
  const verifiedReview = reviewed.verifiedReview;
  const transaction = reviewed.transaction;
  const plan = work.plan as unknown as UnknownRecord;
  const quote = observedQuoteFrom(work.observed);
  if (
    reviewed.executionAuthorization !== 'NOT_GRANTED' ||
    verifiedReview === null ||
    verifiedReview.status !== 'READY_FOR_HUMAN_REVIEW' ||
    verifiedReview.executionAuthorization !== 'NOT_GRANTED' ||
    verifiedReview.blockers.length !== 0 ||
    reviewed.reviewDigest !== verifiedReview.reviewDigest ||
    reviewed.requiredSignerAddress !== plan.projectWalletAddress ||
    transaction === null ||
    quote === null ||
    typeof verifiedReview.budget.stage0DebitLamports !== 'bigint' ||
    typeof verifiedReview.budget.futureLiquidityLamports !== 'bigint' ||
    typeof verifiedReview.budget.overallProjectedDebitLamports !== 'bigint'
  ) {
    return blocked('REVIEWED_TRANSACTION_INVALID', 'The rebuilt Stage 0 transaction did not retain its unsigned one-wallet contract.');
  }
  try {
    const wasInitiallyUnsigned = transaction.signatures.length === 0 && transaction.signature === null;
    const message = Uint8Array.from(transaction.serializeMessage());
    const compiled = transaction.compileMessage();
    const transactionSigner = compiled.accountKeys[0]?.toBase58();
    if (
      !wasInitiallyUnsigned ||
      transaction.signature !== null ||
      message.length === 0 ||
      compiled.header.numRequiredSignatures !== 1 ||
      transactionSigner !== plan.projectWalletAddress ||
      transaction.recentBlockhash !== quote.blockhash
    ) {
      return blocked('REVIEWED_TRANSACTION_INVALID', 'The rebuilt Stage 0 message did not retain its original unsigned scope.');
    }
    const messageSha256 = digestMessage(message);
    if (
      verifiedReview.budget.stage0DebitLamports !==
        quote.mintRentLamports + quote.ataRentLamports + quote.feeLamports ||
      verifiedReview.budget.overallProjectedDebitLamports !==
        verifiedReview.budget.stage0DebitLamports + verifiedReview.budget.futureLiquidityLamports
    ) {
      return blocked('REVIEWED_TRANSACTION_INVALID', 'The rebuilt Stage 0 budget did not retain its exact quoted debit.');
    }
    return Object.freeze({
      reviewDigest: reviewed.reviewDigest,
      messageSha256,
      message,
      stage0DebitLamports: verifiedReview.budget.stage0DebitLamports,
      futureLiquidityLamports: verifiedReview.budget.futureLiquidityLamports,
      overallProjectedDebitLamports: verifiedReview.budget.overallProjectedDebitLamports,
      originalBlockhash: quote.blockhash,
      originalMintRentLamports: quote.mintRentLamports,
      originalAtaRentLamports: quote.ataRentLamports,
      originalFeeLamports: quote.feeLamports,
    });
  } catch {
    return blocked('REVIEWED_TRANSACTION_INVALID', 'The rebuilt Stage 0 message could not be locally inspected.');
  }
}

function isRevalidationResult(
  value: RebuiltReviewedMessage | CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult,
): value is CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult {
  return 'status' in value;
}

async function read<T>(operation: () => Promise<T>): Promise<Readonly<{ ok: true; value: T }> | Readonly<{ ok: false }>> {
  try {
    return Object.freeze({ ok: true, value: await operation() });
  } catch {
    return Object.freeze({ ok: false });
  }
}

/** Strictly canonicalize a data-only successful revalidation proof. */
export function canonicalizeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(
  value: unknown,
): CappedInitialLiquidityStage0ApprovedMessageRevalidationProof | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'tenantId',
    'projectWalletId',
    'projectWalletAddress',
    'runId',
    'candidateId',
    'approvalId',
    'approvalDigest',
    'approvalIssuedAtUnixMs',
    'approvalExpiresAtUnixMs',
    'reviewDigest',
    'messageSha256',
    'maxStage0DebitLamports',
    'originalBlockhash',
    'originalMintRentLamports',
    'originalAtaRentLamports',
    'originalFeeLamports',
    'revalidatedGenesisHash',
    'revalidatedSignerPublicAddress',
    'revalidatedWalletBalanceLamports',
    'mintIsUnallocated',
    'projectTokenAtaIsUnallocated',
    'revalidatedMintRentLamports',
    'revalidatedAtaRentLamports',
    'revalidatedFeeLamports',
    'originalBlockhashStillValid',
    'firstCheckedAtUnixMs',
    'finalCheckedAtUnixMs',
  ])) {
    return null;
  }
  if (
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_KIND ||
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validRunId(value.runId) ||
    !validIdentifier(value.candidateId) ||
    !validIdentifier(value.approvalId) ||
    !validDigest(value.approvalDigest) ||
    !validTimestamp(value.approvalIssuedAtUnixMs) ||
    !validTimestamp(value.approvalExpiresAtUnixMs) ||
    !validDigest(value.reviewDigest) ||
    !validDigest(value.messageSha256) ||
    !positiveBigint(value.maxStage0DebitLamports) ||
    !validPublicAddress(value.originalBlockhash) ||
    !positiveBigint(value.originalMintRentLamports) ||
    !positiveBigint(value.originalAtaRentLamports) ||
    !positiveBigint(value.originalFeeLamports) ||
    value.revalidatedGenesisHash !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH ||
    !validPublicAddress(value.revalidatedSignerPublicAddress) ||
    !nonNegativeBigint(value.revalidatedWalletBalanceLamports) ||
    value.mintIsUnallocated !== true ||
    value.projectTokenAtaIsUnallocated !== true ||
    !positiveBigint(value.revalidatedMintRentLamports) ||
    !positiveBigint(value.revalidatedAtaRentLamports) ||
    !positiveBigint(value.revalidatedFeeLamports) ||
    value.originalBlockhashStillValid !== true ||
    !validTimestamp(value.firstCheckedAtUnixMs) ||
    !validTimestamp(value.finalCheckedAtUnixMs)
  ) {
    return null;
  }
  if (
    value.revalidatedSignerPublicAddress !== value.projectWalletAddress ||
    value.revalidatedMintRentLamports !== value.originalMintRentLamports ||
    value.revalidatedAtaRentLamports !== value.originalAtaRentLamports ||
    value.revalidatedFeeLamports !== value.originalFeeLamports ||
    value.maxStage0DebitLamports !==
      value.originalMintRentLamports + value.originalAtaRentLamports + value.originalFeeLamports ||
    value.approvalExpiresAtUnixMs <= value.approvalIssuedAtUnixMs ||
    value.firstCheckedAtUnixMs < value.approvalIssuedAtUnixMs ||
    value.firstCheckedAtUnixMs > value.finalCheckedAtUnixMs ||
    value.approvalExpiresAtUnixMs <= value.firstCheckedAtUnixMs ||
    value.approvalExpiresAtUnixMs <= value.finalCheckedAtUnixMs
  ) {
    return null;
  }
  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_KIND,
    tenantId: value.tenantId,
    projectWalletId: value.projectWalletId,
    projectWalletAddress: value.projectWalletAddress,
    runId: value.runId,
    candidateId: value.candidateId,
    approvalId: value.approvalId,
    approvalDigest: value.approvalDigest,
    approvalIssuedAtUnixMs: value.approvalIssuedAtUnixMs,
    approvalExpiresAtUnixMs: value.approvalExpiresAtUnixMs,
    reviewDigest: value.reviewDigest,
    messageSha256: value.messageSha256,
    maxStage0DebitLamports: value.maxStage0DebitLamports,
    originalBlockhash: value.originalBlockhash,
    originalMintRentLamports: value.originalMintRentLamports,
    originalAtaRentLamports: value.originalAtaRentLamports,
    originalFeeLamports: value.originalFeeLamports,
    revalidatedGenesisHash: CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    revalidatedSignerPublicAddress: value.revalidatedSignerPublicAddress,
    revalidatedWalletBalanceLamports: value.revalidatedWalletBalanceLamports,
    mintIsUnallocated: true,
    projectTokenAtaIsUnallocated: true,
    revalidatedMintRentLamports: value.revalidatedMintRentLamports,
    revalidatedAtaRentLamports: value.revalidatedAtaRentLamports,
    revalidatedFeeLamports: value.revalidatedFeeLamports,
    originalBlockhashStillValid: true,
    firstCheckedAtUnixMs: value.firstCheckedAtUnixMs,
    finalCheckedAtUnixMs: value.finalCheckedAtUnixMs,
  });
}

/** Stable alphabetical JSON with all bigint values encoded as decimal strings. */
export function serializeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(
  value: unknown,
): string | null {
  const proof = canonicalizeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(value);
  return proof === null
    ? null
    : JSON.stringify({
      approvalDigest: proof.approvalDigest,
      approvalExpiresAtUnixMs: proof.approvalExpiresAtUnixMs.toString(10),
      approvalId: proof.approvalId,
      approvalIssuedAtUnixMs: proof.approvalIssuedAtUnixMs.toString(10),
      candidateId: proof.candidateId,
      finalCheckedAtUnixMs: proof.finalCheckedAtUnixMs.toString(10),
      firstCheckedAtUnixMs: proof.firstCheckedAtUnixMs.toString(10),
      kind: proof.kind,
      maxStage0DebitLamports: proof.maxStage0DebitLamports.toString(10),
      messageSha256: proof.messageSha256,
      mintIsUnallocated: true,
      originalAtaRentLamports: proof.originalAtaRentLamports.toString(10),
      originalBlockhash: proof.originalBlockhash,
      originalBlockhashStillValid: true,
      originalFeeLamports: proof.originalFeeLamports.toString(10),
      originalMintRentLamports: proof.originalMintRentLamports.toString(10),
      projectTokenAtaIsUnallocated: true,
      projectWalletAddress: proof.projectWalletAddress,
      projectWalletId: proof.projectWalletId,
      revalidatedAtaRentLamports: proof.revalidatedAtaRentLamports.toString(10),
      revalidatedFeeLamports: proof.revalidatedFeeLamports.toString(10),
      revalidatedGenesisHash: proof.revalidatedGenesisHash,
      revalidatedMintRentLamports: proof.revalidatedMintRentLamports.toString(10),
      revalidatedSignerPublicAddress: proof.revalidatedSignerPublicAddress,
      revalidatedWalletBalanceLamports: proof.revalidatedWalletBalanceLamports.toString(10),
      reviewDigest: proof.reviewDigest,
      runId: proof.runId,
      schemaVersion: proof.schemaVersion,
      tenantId: proof.tenantId,
    });
}

/** SHA-256 of the exact canonical proof serialization. */
export function digestCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(
  value: unknown,
): string | null {
  const serialized = serializeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(value);
  return serialized === null
    ? null
    : `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

function proofFrom(
  work: ParsedTrustedWork,
  rebuilt: RebuiltReviewedMessage,
  dynamic: Readonly<{
    firstCheckedAtUnixMs: bigint;
    finalCheckedAtUnixMs: bigint;
    genesisHash: string;
    signerPublicAddress: string;
    walletBalanceLamports: bigint;
    mintRentLamports: bigint;
    ataRentLamports: bigint;
    feeLamports: bigint;
  }>,
): CappedInitialLiquidityStage0ApprovedMessageRevalidationProof | null {
  return canonicalizeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_KIND,
    tenantId: work.durable.tenantId,
    projectWalletId: work.durable.projectWalletId,
    projectWalletAddress: work.durable.projectWalletAddress,
    runId: work.durable.run.runId,
    candidateId: work.candidate.candidateId,
    approvalId: work.approval.approval.approvalId,
    approvalDigest: work.approval.approvalDigest,
    approvalIssuedAtUnixMs: work.approval.issuedAtUnixMs,
    approvalExpiresAtUnixMs: work.approval.approval.expiresAtUnixMs,
    reviewDigest: rebuilt.reviewDigest,
    messageSha256: rebuilt.messageSha256,
    maxStage0DebitLamports: rebuilt.stage0DebitLamports,
    originalBlockhash: rebuilt.originalBlockhash,
    originalMintRentLamports: rebuilt.originalMintRentLamports,
    originalAtaRentLamports: rebuilt.originalAtaRentLamports,
    originalFeeLamports: rebuilt.originalFeeLamports,
    revalidatedGenesisHash: dynamic.genesisHash,
    revalidatedSignerPublicAddress: dynamic.signerPublicAddress,
    revalidatedWalletBalanceLamports: dynamic.walletBalanceLamports,
    mintIsUnallocated: true,
    projectTokenAtaIsUnallocated: true,
    revalidatedMintRentLamports: dynamic.mintRentLamports,
    revalidatedAtaRentLamports: dynamic.ataRentLamports,
    revalidatedFeeLamports: dynamic.feeLamports,
    originalBlockhashStillValid: true,
    firstCheckedAtUnixMs: dynamic.firstCheckedAtUnixMs,
    finalCheckedAtUnixMs: dynamic.finalCheckedAtUnixMs,
  });
}

/**
 * Construct a no-argument revalidator. Input is captured once and defensively
 * cloned when used; callers cannot pass a proof, timestamp, message, or
 * signing capability to its method.
 */
export function createCappedInitialLiquidityStage0ApprovedMessageRevalidation(
  trustedWorkInput: CappedInitialLiquidityStage0TrustedApprovedMessageWork | unknown,
  revalidationPortInput: CappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort | unknown,
): CappedInitialLiquidityStage0ApprovedMessageRevalidation {
  return Object.freeze({
    async revalidateTrustedApprovedMessage(): Promise<CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult> {
      if (!isCappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort(revalidationPortInput)) {
        return blocked('REVALIDATION_PORT_INVALID', 'Stage 0 pre-sign readiness requires the complete read-only revalidation port.');
      }

      let snapshot: unknown;
      try {
        snapshot = structuredClone(trustedWorkInput);
      } catch {
        return blocked('TRUSTED_WORK_INVALID', 'The trusted Stage 0 work could not be detached for validation.');
      }
      const work = trustedWorkFrom(snapshot);
      if (work === null) {
        return blocked('TRUSTED_WORK_INVALID', 'The trusted Stage 0 work does not have the exact required shape.');
      }
      if (!candidateBindsApproval(work)) {
        return blocked('CANDIDATE_APPROVAL_LINK_INVALID', 'The issued candidate is not bound exactly to the pending Stage 0 approval.');
      }
      if (!durableContextMatches(work)) {
        return blocked('DURABLE_CONTEXT_MISMATCH', 'The durable wallet or run context does not match the issued Stage 0 scope.');
      }

      const rebuilt = await rebuildReviewedMessage(work);
      if (isRevalidationResult(rebuilt)) return rebuilt;
      if (
        rebuilt.reviewDigest !== work.candidate.reviewDigest ||
        rebuilt.messageSha256 !== work.candidate.messageSha256 ||
        rebuilt.stage0DebitLamports !== work.candidate.maxStage0DebitLamports ||
        rebuilt.reviewDigest !== work.approval.approval.reviewDigest ||
        rebuilt.messageSha256 !== work.approval.approval.messageSha256 ||
        rebuilt.stage0DebitLamports !== work.approval.approval.maxStage0DebitLamports
      ) {
        return blocked('CANDIDATE_APPROVAL_LINK_INVALID', 'The issued candidate and pending approval do not bind the rebuilt Stage 0 message.');
      }

      const firstNow = await read(() => revalidationPortInput.getCurrentUnixMs());
      if (!firstNow.ok || !validTimestamp(firstNow.value)) {
        return blocked('CURRENT_TIME_UNAVAILABLE', 'The read-only revalidation port did not provide a valid current time.');
      }
      if (firstNow.value < work.approval.issuedAtUnixMs) {
        return blocked('APPROVAL_NOT_LIVE', 'The pending Stage 0 approval is not yet live.');
      }
      if (work.approval.approval.expiresAtUnixMs <= firstNow.value) {
        return blocked('APPROVAL_EXPIRED', 'The pending Stage 0 approval is no longer current.');
      }

      const genesis = await read(() => revalidationPortInput.getGenesisHash());
      if (!genesis.ok || !nonEmptyString(genesis.value)) {
        return blocked('DEVNET_GENESIS_UNAVAILABLE', 'The read-only revalidation port did not provide a usable genesis hash.');
      }
      if (genesis.value !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH) {
        return blocked('DEVNET_GENESIS_MISMATCH', 'The revalidated genesis hash is not canonical Devnet.');
      }

      const signerAddress = await read(() => revalidationPortInput.getSignerPublicAddress());
      if (!signerAddress.ok || !nonEmptyString(signerAddress.value)) {
        return blocked('SIGNER_PUBLIC_IDENTITY_UNAVAILABLE', 'The read-only revalidation port did not provide a usable signer public identity.');
      }
      if (signerAddress.value !== work.durable.projectWalletAddress) {
        return blocked('SIGNER_PUBLIC_IDENTITY_MISMATCH', 'The revalidated signer public identity does not match the durable project wallet.');
      }

      const balance = await read(() => revalidationPortInput.getWalletBalanceLamports(work.durable.projectWalletAddress));
      if (!balance.ok || !nonNegativeBigint(balance.value)) {
        return blocked('WALLET_BALANCE_UNAVAILABLE', 'The read-only revalidation port did not provide a valid wallet balance.');
      }
      if (balance.value - rebuilt.overallProjectedDebitLamports < CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS) {
        return blocked('MINIMUM_RESERVE_BREACHED', 'The revalidated wallet balance would not retain the mandatory reserve.');
      }

      const mintAllocation = await read(() => revalidationPortInput.getAccountAllocation(work.plan.mint.address));
      if (!mintAllocation.ok || (mintAllocation.value !== 'UNALLOCATED' && mintAllocation.value !== 'ALLOCATED')) {
        return blocked('MINT_ALLOCATION_UNAVAILABLE', 'The revalidation port did not provide the deterministic mint allocation state.');
      }
      if (mintAllocation.value !== 'UNALLOCATED') {
        return blocked('MINT_ALREADY_ALLOCATED', 'The deterministic Stage 0 mint is already allocated.');
      }

      const ataAllocation = await read(() => revalidationPortInput.getAccountAllocation(work.plan.projectTokenAta.address));
      if (!ataAllocation.ok || (ataAllocation.value !== 'UNALLOCATED' && ataAllocation.value !== 'ALLOCATED')) {
        return blocked('PROJECT_ATA_ALLOCATION_UNAVAILABLE', 'The revalidation port did not provide the project ATA allocation state.');
      }
      if (ataAllocation.value !== 'UNALLOCATED') {
        return blocked('PROJECT_ATA_ALREADY_ALLOCATED', 'The project Stage 0 ATA is already allocated.');
      }

      const mintRent = await read(() => revalidationPortInput.getRentExemptLamports('SPL_LEGACY_MINT'));
      if (!mintRent.ok || !positiveBigint(mintRent.value)) {
        return blocked('MINT_RENT_UNAVAILABLE', 'The revalidation port did not provide positive SPL mint rent.');
      }
      if (mintRent.value !== rebuilt.originalMintRentLamports) {
        return blocked('MINT_RENT_MISMATCH', 'The revalidated mint rent no longer matches the reviewed message quote.');
      }

      const ataRent = await read(() => revalidationPortInput.getRentExemptLamports('SPL_LEGACY_TOKEN_ACCOUNT'));
      if (!ataRent.ok || !positiveBigint(ataRent.value)) {
        return blocked('PROJECT_ATA_RENT_UNAVAILABLE', 'The revalidation port did not provide positive SPL token-account rent.');
      }
      if (ataRent.value !== rebuilt.originalAtaRentLamports) {
        return blocked('PROJECT_ATA_RENT_MISMATCH', 'The revalidated token-account rent no longer matches the reviewed message quote.');
      }

      const fee = await read(() => revalidationPortInput.getFeeLamportsForMessage(Uint8Array.from(rebuilt.message)));
      if (!fee.ok || !positiveBigint(fee.value)) {
        return blocked('FEE_QUOTE_UNAVAILABLE', 'The revalidation port did not provide a positive exact-message fee quote.');
      }
      if (fee.value !== rebuilt.originalFeeLamports) {
        return blocked('FEE_QUOTE_MISMATCH', 'The revalidated fee no longer matches the original reviewed message quote.');
      }

      const blockhashValid = await read(() => revalidationPortInput.isBlockhashStillValid(rebuilt.originalBlockhash));
      if (!blockhashValid.ok || blockhashValid.value !== true) {
        return blocked('ORIGINAL_BLOCKHASH_INVALID', 'The original reviewed blockhash is no longer valid.');
      }

      const finalNow = await read(() => revalidationPortInput.getCurrentUnixMs());
      if (!finalNow.ok || !validTimestamp(finalNow.value) || finalNow.value < firstNow.value) {
        return blocked('CURRENT_TIME_UNAVAILABLE', 'The read-only revalidation port did not provide a valid final current time.');
      }
      if (finalNow.value < work.approval.issuedAtUnixMs) {
        return blocked('APPROVAL_NOT_LIVE', 'The pending Stage 0 approval was not live at final revalidation.');
      }
      if (work.approval.approval.expiresAtUnixMs <= finalNow.value) {
        return blocked('APPROVAL_EXPIRED', 'The pending Stage 0 approval expired during revalidation.');
      }

      const proof = proofFrom(work, rebuilt, {
        firstCheckedAtUnixMs: firstNow.value,
        finalCheckedAtUnixMs: finalNow.value,
        genesisHash: genesis.value,
        signerPublicAddress: signerAddress.value,
        walletBalanceLamports: balance.value,
        mintRentLamports: mintRent.value,
        ataRentLamports: ataRent.value,
        feeLamports: fee.value,
      });
      const proofDigest = proof === null
        ? null
        : digestCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(proof);
      if (proofDigest === null) {
        return blocked('TRUSTED_WORK_INVALID', 'The successful Stage 0 revalidation could not form canonical evidence.');
      }
      return report([], proofDigest, finalNow.value, revalidationScopeFromWork(work));
    },
  });
}
