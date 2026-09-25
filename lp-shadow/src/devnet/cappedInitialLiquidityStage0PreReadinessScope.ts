/**
 * Pure, data-only scope binding for the period before a Stage 0
 * run-readiness receipt exists.
 *
 * This closes the circular dependency between a future pre-readiness source
 * and a receipt-bearing work source: it can bind one ISSUED candidate, its
 * linked PENDING approval, and a declared ACTIVE project scope without asking
 * whether the run is fresh or clean.  It performs no I/O and has no database,
 * RPC, signer, sender, readiness, or authorization dependency.
 *
 * Important provenance limit: this module can only prove that caller-supplied
 * data is canonical and mutually consistent.  It cannot prove that a tenant
 * or wallet is actually active, that the rows came from an authoritative
 * store, or that either state remains current.  The exported opaque-shaped
 * value is therefore data-only, not "trusted" evidence.  A future
 * server-owned source must obtain the snapshots atomically and re-check them
 * at its own persistence boundary before it issues anything.
 */

import { createHash } from 'node:crypto';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_MAX_DEBIT_LAMPORTS,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
  canonicalizeCappedInitialLiquidityStage0ApprovalPayload,
  digestCappedInitialLiquidityStage0ApprovalPayload,
  type CappedInitialLiquidityStage0ApprovalPayload,
} from './cappedInitialLiquidityStage0ApprovalState.js';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_KIND =
  'CAPPED_DEVNET_STAGE0_PRE_READINESS_SCOPE' as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND =
  'CAPPED_DEVNET_STAGE0_DECLARED_ACTIVE_SCOPE' as const;

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAX_UNIX_MS = 253_402_300_799_999n;

/** Exact candidate projection a future server-owned source may derive. */
export type CappedInitialLiquidityStage0PreReadinessIssuedCandidate = Readonly<{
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

/** Exact PENDING approval projection; it is a snapshot, not a claim of liveness. */
export type CappedInitialLiquidityStage0PreReadinessPendingApproval = Readonly<{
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

/**
 * A declared active tenant/wallet/run scope.  "Declared" is intentional: a
 * pure caller can state ACTIVE but cannot establish its authoritative source.
 */
export type CappedInitialLiquidityStage0DeclaredActiveScope = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND;
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  state: 'ACTIVE';
}>;

export type CappedInitialLiquidityStage0PreReadinessScopeInput = Readonly<{
  candidate: CappedInitialLiquidityStage0PreReadinessIssuedCandidate;
  approval: CappedInitialLiquidityStage0PreReadinessPendingApproval;
  activeScope: CappedInitialLiquidityStage0DeclaredActiveScope;
}>;

declare const canonicalPreReadinessScopeBrand: unique symbol;

/**
 * A canonical, frozen data record suitable for a future server-internal
 * source to carry forward as an exact expected binding.  The nominal marker
 * prevents accidental typed literal construction, but deliberately does not
 * claim source provenance or grant a capability.
 */
export type CappedInitialLiquidityStage0CanonicalPreReadinessScope = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_KIND;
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
}> & Readonly<{
  readonly [canonicalPreReadinessScopeBrand]: true;
}>;

export type CappedInitialLiquidityStage0PreReadinessScopeBlocker = Readonly<{
  code:
    | 'INPUT_SCHEMA_INVALID'
    | 'CANDIDATE_INVALID'
    | 'CANDIDATE_NOT_ISSUED'
    | 'APPROVAL_INVALID'
    | 'APPROVAL_NOT_PENDING'
    | 'DECLARED_ACTIVE_SCOPE_INVALID'
    | 'DECLARED_ACTIVE_SCOPE_NOT_ACTIVE'
    | 'CANDIDATE_APPROVAL_LINK_MISMATCH'
    | 'DECLARED_ACTIVE_SCOPE_MISMATCH';
  message: string;
}>;

/**
 * SCOPE_BOUND means only that the supplied immutable data agrees.  It is not
 * a readiness result and never grants execution, signing, or broadcast.
 */
export type CappedInitialLiquidityStage0PreReadinessScopeReport = Readonly<{
  status: 'SCOPE_BOUND' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  blockers: readonly CappedInitialLiquidityStage0PreReadinessScopeBlocker[];
}>;

export type CappedInitialLiquidityStage0PreReadinessScopePreparation = Readonly<{
  scope: CappedInitialLiquidityStage0CanonicalPreReadinessScope | null;
  scopeDigest: string | null;
  report: CappedInitialLiquidityStage0PreReadinessScopeReport;
}>;

type UnknownRecord = Record<string, unknown>;

type ParsedCandidate = CappedInitialLiquidityStage0PreReadinessIssuedCandidate;

type ParsedApproval = Readonly<{
  approval: CappedInitialLiquidityStage0ApprovalPayload;
  approvalDigest: string;
  issuedAtUnixMs: bigint;
}>;

type ParsedActiveScope = CappedInitialLiquidityStage0DeclaredActiveScope;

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

/** Validate canonical base58 for exactly 32 bytes without acquiring a client or signer. */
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

function frozenBlocker(
  code: CappedInitialLiquidityStage0PreReadinessScopeBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0PreReadinessScopeBlocker {
  return Object.freeze({ code, message });
}

function report(
  blockers: readonly CappedInitialLiquidityStage0PreReadinessScopeBlocker[],
): CappedInitialLiquidityStage0PreReadinessScopeReport {
  return Object.freeze({
    status: blockers.length === 0 ? 'SCOPE_BOUND' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    blockers: Object.freeze([...blockers]),
  });
}

function blocked(
  code: CappedInitialLiquidityStage0PreReadinessScopeBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0PreReadinessScopePreparation {
  return Object.freeze({
    scope: null,
    scopeDigest: null,
    report: report([frozenBlocker(code, message)]),
  });
}

function freezeScope(
  scope: Omit<CappedInitialLiquidityStage0CanonicalPreReadinessScope,
    typeof canonicalPreReadinessScopeBrand>,
): CappedInitialLiquidityStage0CanonicalPreReadinessScope {
  return Object.freeze({ ...scope }) as CappedInitialLiquidityStage0CanonicalPreReadinessScope;
}

function parseIssuedCandidate(value: unknown):
  | Readonly<{ value: ParsedCandidate }>
  | Readonly<{ code: 'CANDIDATE_INVALID' | 'CANDIDATE_NOT_ISSUED'; message: string }> {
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
    return Object.freeze({
      code: 'CANDIDATE_INVALID' as const,
      message: 'The candidate must use the exact pre-readiness candidate schema.',
    });
  }
  if (value.state !== 'ISSUED') {
    return Object.freeze({
      code: 'CANDIDATE_NOT_ISSUED' as const,
      message: 'The candidate snapshot must be ISSUED.',
    });
  }
  if (
    !validIdentifier(value.candidateId) ||
    !validIdentifier(value.projectWalletId) ||
    !validIdentifier(value.approvedByTenantId) ||
    !validRunId(value.runId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validDigest(value.reviewDigest) ||
    !validDigest(value.messageSha256) ||
    !validDebitCap(value.maxStage0DebitLamports) ||
    !validIdentifier(value.issuedApprovalId) ||
    value.failureCode !== null
  ) {
    return Object.freeze({
      code: 'CANDIDATE_INVALID' as const,
      message: 'The ISSUED candidate contains an invalid immutable scope field.',
    });
  }
  return Object.freeze({
    value: Object.freeze({
      candidateId: value.candidateId,
      projectWalletId: value.projectWalletId,
      approvedByTenantId: value.approvedByTenantId,
      state: 'ISSUED' as const,
      runId: value.runId,
      projectWalletAddress: value.projectWalletAddress,
      reviewDigest: value.reviewDigest,
      messageSha256: value.messageSha256,
      maxStage0DebitLamports: value.maxStage0DebitLamports,
      issuedApprovalId: value.issuedApprovalId,
      failureCode: null,
    }),
  });
}

function parsePendingApproval(value: unknown):
  | Readonly<{ value: ParsedApproval }>
  | Readonly<{ code: 'APPROVAL_INVALID' | 'APPROVAL_NOT_PENDING'; message: string }> {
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
    return Object.freeze({
      code: 'APPROVAL_INVALID' as const,
      message: 'The approval must use the exact pre-readiness approval schema.',
    });
  }
  if (value.state !== 'PENDING') {
    return Object.freeze({
      code: 'APPROVAL_NOT_PENDING' as const,
      message: 'The approval snapshot must be PENDING.',
    });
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
    value.revision !== 0n ||
    !validTimestamp(value.issuedAtUnixMs) ||
    value.stateChangedAtUnixMs !== value.issuedAtUnixMs ||
    value.consumptionId !== null ||
    value.failureCode !== null ||
    !validTimestamp(approval.expiresAtUnixMs) ||
    approval.expiresAtUnixMs <= value.issuedAtUnixMs
  ) {
    return Object.freeze({
      code: 'APPROVAL_INVALID' as const,
      message: 'The PENDING approval snapshot failed its immutable-record integrity checks.',
    });
  }
  return Object.freeze({
    value: Object.freeze({
      approval,
      approvalDigest,
      issuedAtUnixMs: value.issuedAtUnixMs,
    }),
  });
}

function parseDeclaredActiveScope(value: unknown):
  | Readonly<{ value: ParsedActiveScope }>
  | Readonly<{
    code: 'DECLARED_ACTIVE_SCOPE_INVALID' | 'DECLARED_ACTIVE_SCOPE_NOT_ACTIVE';
    message: string;
  }> {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'tenantId',
    'projectWalletId',
    'projectWalletAddress',
    'runId',
    'state',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND
  ) {
    return Object.freeze({
      code: 'DECLARED_ACTIVE_SCOPE_INVALID' as const,
      message: 'The declared active scope must use the exact current schema.',
    });
  }
  if (value.state !== 'ACTIVE') {
    return Object.freeze({
      code: 'DECLARED_ACTIVE_SCOPE_NOT_ACTIVE' as const,
      message: 'The declared project scope must be ACTIVE.',
    });
  }
  if (
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validRunId(value.runId)
  ) {
    return Object.freeze({
      code: 'DECLARED_ACTIVE_SCOPE_INVALID' as const,
      message: 'The declared active scope contains an invalid immutable scope field.',
    });
  }
  return Object.freeze({
    value: Object.freeze({
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
      tenantId: value.tenantId,
      projectWalletId: value.projectWalletId,
      projectWalletAddress: value.projectWalletAddress,
      runId: value.runId,
      state: 'ACTIVE' as const,
    }),
  });
}

function canonicalScopeFrom(
  candidate: ParsedCandidate,
  approval: ParsedApproval,
  activeScope: ParsedActiveScope,
): CappedInitialLiquidityStage0CanonicalPreReadinessScope | null {
  const payload = approval.approval;
  if (
    candidate.issuedApprovalId !== payload.approvalId ||
    candidate.runId !== payload.runId ||
    candidate.projectWalletAddress !== payload.projectWalletAddress ||
    candidate.reviewDigest !== payload.reviewDigest ||
    candidate.messageSha256 !== payload.messageSha256 ||
    candidate.maxStage0DebitLamports !== payload.maxStage0DebitLamports
  ) {
    return null;
  }
  if (
    candidate.approvedByTenantId !== activeScope.tenantId ||
    candidate.projectWalletId !== activeScope.projectWalletId ||
    candidate.projectWalletAddress !== activeScope.projectWalletAddress ||
    candidate.runId !== activeScope.runId
  ) {
    return null;
  }
  return freezeScope({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_KIND,
    candidateId: candidate.candidateId,
    approvalId: payload.approvalId,
    approvalDigest: approval.approvalDigest,
    approvalIssuedAtUnixMs: approval.issuedAtUnixMs,
    approvalExpiresAtUnixMs: payload.expiresAtUnixMs,
    tenantId: candidate.approvedByTenantId,
    projectWalletId: candidate.projectWalletId,
    projectWalletAddress: candidate.projectWalletAddress,
    runId: candidate.runId,
    originalReviewDigest: candidate.reviewDigest,
    originalMessageSha256: candidate.messageSha256,
    maxStage0DebitLamports: candidate.maxStage0DebitLamports,
  });
}

function parseCanonicalScope(value: unknown): CappedInitialLiquidityStage0CanonicalPreReadinessScope | null {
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
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_KIND ||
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
  const approval = canonicalizeCappedInitialLiquidityStage0ApprovalPayload({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
    approvalId: value.approvalId,
    authorization: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION,
    approved: true,
    stage: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
    runId: value.runId,
    projectWalletAddress: value.projectWalletAddress,
    reviewDigest: value.originalReviewDigest,
    messageSha256: value.originalMessageSha256,
    maxStage0DebitLamports: value.maxStage0DebitLamports,
    expiresAtUnixMs: value.approvalExpiresAtUnixMs,
  });
  const approvalDigest = approval === null
    ? null
    : digestCappedInitialLiquidityStage0ApprovalPayload(approval);
  if (approvalDigest === null || approvalDigest !== value.approvalDigest) {
    return null;
  }

  return freezeScope({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_KIND,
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

function serializeScope(scope: CappedInitialLiquidityStage0CanonicalPreReadinessScope): string {
  return JSON.stringify({
    approvalDigest: scope.approvalDigest,
    approvalExpiresAtUnixMs: scope.approvalExpiresAtUnixMs.toString(10),
    approvalId: scope.approvalId,
    approvalIssuedAtUnixMs: scope.approvalIssuedAtUnixMs.toString(10),
    candidateId: scope.candidateId,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_KIND,
    maxStage0DebitLamports: scope.maxStage0DebitLamports.toString(10),
    originalMessageSha256: scope.originalMessageSha256,
    originalReviewDigest: scope.originalReviewDigest,
    projectWalletAddress: scope.projectWalletAddress,
    projectWalletId: scope.projectWalletId,
    runId: scope.runId,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_SCHEMA_VERSION,
    tenantId: scope.tenantId,
  });
}

function digestScope(scope: CappedInitialLiquidityStage0CanonicalPreReadinessScope): string {
  return 'sha256:' + createHash('sha256').update(serializeScope(scope)).digest('hex');
}

/**
 * Build a canonical, frozen, data-only scope binding.  It does not read any
 * source, decide whether an approval is live, or create a readiness result.
 */
export function prepareCappedInitialLiquidityStage0PreReadinessScope(
  input: CappedInitialLiquidityStage0PreReadinessScopeInput | unknown,
): CappedInitialLiquidityStage0PreReadinessScopePreparation {
  if (!isPlainDataRecord(input) || !hasExactKeys(input, ['candidate', 'approval', 'activeScope'])) {
    return blocked('INPUT_SCHEMA_INVALID', 'Pre-readiness scope preparation requires candidate, approval, and activeScope only.');
  }

  const candidateResult = parseIssuedCandidate(input.candidate);
  if (!('value' in candidateResult)) return blocked(candidateResult.code, candidateResult.message);
  const approvalResult = parsePendingApproval(input.approval);
  if (!('value' in approvalResult)) return blocked(approvalResult.code, approvalResult.message);
  const activeScopeResult = parseDeclaredActiveScope(input.activeScope);
  if (!('value' in activeScopeResult)) return blocked(activeScopeResult.code, activeScopeResult.message);

  const candidate = candidateResult.value;
  const approval = approvalResult.value;
  const activeScope = activeScopeResult.value;
  const payload = approval.approval;
  if (
    candidate.issuedApprovalId !== payload.approvalId ||
    candidate.runId !== payload.runId ||
    candidate.projectWalletAddress !== payload.projectWalletAddress ||
    candidate.reviewDigest !== payload.reviewDigest ||
    candidate.messageSha256 !== payload.messageSha256 ||
    candidate.maxStage0DebitLamports !== payload.maxStage0DebitLamports
  ) {
    return blocked(
      'CANDIDATE_APPROVAL_LINK_MISMATCH',
      'The ISSUED candidate does not bind exactly to the PENDING approval.',
    );
  }
  if (
    candidate.approvedByTenantId !== activeScope.tenantId ||
    candidate.projectWalletId !== activeScope.projectWalletId ||
    candidate.projectWalletAddress !== activeScope.projectWalletAddress ||
    candidate.runId !== activeScope.runId
  ) {
    return blocked(
      'DECLARED_ACTIVE_SCOPE_MISMATCH',
      'The declared ACTIVE scope does not match the ISSUED candidate exactly.',
    );
  }

  const scope = canonicalScopeFrom(candidate, approval, activeScope);
  if (scope === null) {
    return blocked(
      'CANDIDATE_APPROVAL_LINK_MISMATCH',
      'The supplied pre-readiness scope could not be canonically bound.',
    );
  }
  return Object.freeze({
    scope,
    scopeDigest: digestScope(scope),
    report: report([]),
  });
}

/** Parse and freeze a previously materialized data-only pre-readiness scope. */
export function canonicalizeCappedInitialLiquidityStage0PreReadinessScope(
  value: unknown,
): CappedInitialLiquidityStage0CanonicalPreReadinessScope | null {
  return parseCanonicalScope(value);
}

/** Stable alphabetic JSON with decimal-string bigint fields. */
export function serializeCappedInitialLiquidityStage0PreReadinessScope(value: unknown): string | null {
  const scope = canonicalizeCappedInitialLiquidityStage0PreReadinessScope(value);
  return scope === null ? null : serializeScope(scope);
}

/** SHA-256 over exact canonical pre-readiness scope data. */
export function digestCappedInitialLiquidityStage0PreReadinessScope(value: unknown): string | null {
  const serialized = serializeCappedInitialLiquidityStage0PreReadinessScope(value);
  return serialized === null
    ? null
    : 'sha256:' + createHash('sha256').update(serialized).digest('hex');
}
