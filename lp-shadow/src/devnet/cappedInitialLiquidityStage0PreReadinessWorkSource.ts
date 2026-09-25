/**
 * Private, read-only bridge from the durable reviewed-candidate and approval
 * ledgers to the data-only pre-readiness scope.  This source is deliberately
 * unwired: a server-internal coordinator closes over one exact locator, and
 * the sole runtime method accepts no caller-controlled scope or identifier.
 *
 * It takes one non-locking database snapshot and returns only a sanitized
 * status plus a scope digest.  The canonical scope is retained in a
 * module-private WeakMap so a structurally forged result cannot substitute
 * evidence from another candidate/approval tuple.  This is evidence only;
 * it does not establish current cleanliness, issue a receipt, or grant any
 * execution, signing, or broadcast authority.
 */

import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  digestCappedInitialLiquidityStage0ApprovalPayload,
} from './cappedInitialLiquidityStage0ApprovalState.js';
import {
  approvalFromCappedInitialLiquidityStage0ReviewedScope,
  prepareCappedInitialLiquidityStage0Approval,
  type CappedInitialLiquidityStage0ApprovalPreparationInput,
  type CappedInitialLiquidityStage0ReviewedApprovalScope,
} from './cappedInitialLiquidityStage0ApprovalPreparation.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
  digestCappedInitialLiquidityStage0PreReadinessScope,
  prepareCappedInitialLiquidityStage0PreReadinessScope,
  type CappedInitialLiquidityStage0CanonicalPreReadinessScope,
  type CappedInitialLiquidityStage0PreReadinessIssuedCandidate,
  type CappedInitialLiquidityStage0PreReadinessPendingApproval,
} from './cappedInitialLiquidityStage0PreReadinessScope.js';
import {
  deserializeCappedInitialLiquidityStage0ReviewedCandidateInput,
  digestCappedInitialLiquidityStage0ReviewedCandidateInput,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from './cappedInitialLiquidityStage0ReviewedCandidatePayload.js';

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const MAX_REVIEWED_INPUT_JSON_LENGTH = 262_144;
const MAX_REVIEWED_CANDIDATE_TTL_MS = 300_000n;
// The issuing store derives expiry from its sampled database clock and writes
// issuedAt moments later with CURRENT_TIMESTAMP.  Therefore equality is not
// stable at millisecond precision, but a later row can never legitimately
// exceed the store's five-minute issuance horizon.
const MAX_APPROVAL_ISSUANCE_TTL_MS = 5n * 60n * 1_000n;
const MAX_UNIX_MS = 253_402_300_799_999n;

/**
 * This locator is supplied only by a server-internal coordinator.  The
 * factory copies and freezes it before any read, so later caller mutation
 * cannot change the durable tuple that is selected.
 */
export type CappedInitialLiquidityStage0PreReadinessWorkLocator = Readonly<{
  candidateId: string;
  approvalId: string;
  projectWalletId: string;
  tenantId: string;
  runId: string;
}>;

/**
 * The source receives only the tagged read-query capability it needs.  A
 * normal Prisma client is structurally compatible, but no full client is
 * required or constructed here.
 */
export type CappedInitialLiquidityStage0PreReadinessWorkReadOnlyQueryPort = Readonly<{
  $queryRaw<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}>;

export type CappedInitialLiquidityStage0PreReadinessWorkSourceBlocker = Readonly<{
  code:
    | 'SOURCE_CONFIGURATION_INVALID'
    | 'DURABLE_RECORD_UNAVAILABLE'
    | 'DURABLE_RECORD_INVALID'
    | 'PRE_READINESS_SCOPE_INVALID';
  message: string;
}>;

/**
 * This deliberately omits the reviewed input, plan, observations, and review
 * report.  A successful status is still not an authority or a liveness claim.
 */
export type CappedInitialLiquidityStage0PreReadinessWorkResult = Readonly<{
  status: 'SCOPE_BOUND' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  scopeDigest: string | null;
  blockers: readonly CappedInitialLiquidityStage0PreReadinessWorkSourceBlocker[];
}>;

declare const preReadinessWorkResultBrand: unique symbol;

/** Opaque result minted only by this source's no-argument runtime method. */
export type CappedInitialLiquidityStage0TrustedPreReadinessWorkResult =
  CappedInitialLiquidityStage0PreReadinessWorkResult & Readonly<{
    readonly [preReadinessWorkResultBrand]: true;
  }>;

/** Digest-only commitment that never discloses the private canonical scope. */
export type CappedInitialLiquidityStage0TrustedPreReadinessScopeCommitment = Readonly<{
  scopeDigest: string;
}>;

export type CappedInitialLiquidityStage0PreReadinessWorkSource = Readonly<{
  loadTrustedStage0PreReadinessWork(): Promise<CappedInitialLiquidityStage0TrustedPreReadinessWorkResult>;
}>;

type PreReadinessWorkDatabaseRow = Readonly<{
  databaseNow: Date;

  candidateId: string;
  candidateSchemaVersion: number;
  candidateProjectWalletId: string;
  candidateTenantId: string;
  candidateReviewedInputDigest: string;
  candidateReviewedInputJson: string;
  candidateRunId: string;
  candidateProjectWalletAddress: string;
  candidateReviewDigest: string;
  candidateMessageSha256: string;
  candidateMaxStage0DebitLamports: bigint;
  candidateExpiresAt: Date;
  candidateState: string;
  candidateRevision: bigint;
  candidateCreatedAt: Date;
  candidateStateChangedAt: Date;
  candidateIssuanceAttemptId: string | null;
  candidateIssuedApprovalId: string | null;
  candidateFailureCode: string | null;

  approvalId: string;
  approvalSchemaVersion: number;
  approvalProjectWalletId: string;
  approvalTenantId: string;
  approvalDigest: string;
  approvalRunId: string;
  approvalProjectWalletAddress: string;
  approvalReviewDigest: string;
  approvalMessageSha256: string;
  approvalMaxStage0DebitLamports: bigint;
  approvalExpiresAt: Date;
  approvalState: string;
  approvalRevision: bigint;
  approvalIssuedAt: Date;
  approvalStateChangedAt: Date;
  approvalConsumptionId: string | null;
  approvalFailureCode: string | null;

  walletId: string;
  walletTenantId: string;
  walletPublicAddress: string;
  activeTenantId: string;
  activeTenantStatus: string;
}>;

type HydratedCandidate = Readonly<{
  candidate: CappedInitialLiquidityStage0PreReadinessIssuedCandidate;
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope;
}>;

type HydratedApproval = CappedInitialLiquidityStage0PreReadinessPendingApproval;

type BoundScope = Readonly<{
  scope: CappedInitialLiquidityStage0CanonicalPreReadinessScope;
  scopeDigest: string;
}>;

type UnknownRecord = Record<string, unknown>;

const trustedPreReadinessWorkResults = new WeakSet<object>();
const trustedPreReadinessWorkScopes = new WeakMap<
  object,
  CappedInitialLiquidityStage0CanonicalPreReadinessScope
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

function isExactEmptyArray(value: unknown): value is readonly [] {
  return Array.isArray(value) &&
    Object.getPrototypeOf(value) === Array.prototype &&
    value.length === 0 &&
    Reflect.ownKeys(value).length === 1 &&
    Reflect.ownKeys(value)[0] === 'length';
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

function unixMilliseconds(value: unknown): bigint | null {
  if (!(value instanceof Date)) return null;
  try {
    const milliseconds = Date.prototype.getTime.call(value);
    return Number.isSafeInteger(milliseconds) && milliseconds >= 0 && BigInt(milliseconds) <= MAX_UNIX_MS
      ? BigInt(milliseconds)
      : null;
  } catch {
    return null;
  }
}

function locatorFrom(value: unknown): CappedInitialLiquidityStage0PreReadinessWorkLocator | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'candidateId',
    'approvalId',
    'projectWalletId',
    'tenantId',
    'runId',
  ]) ||
    !validIdentifier(value.candidateId) ||
    !validIdentifier(value.approvalId) ||
    !validIdentifier(value.projectWalletId) ||
    !validIdentifier(value.tenantId) ||
    !validRunId(value.runId)
  ) {
    return null;
  }
  return Object.freeze({
    candidateId: value.candidateId,
    approvalId: value.approvalId,
    projectWalletId: value.projectWalletId,
    tenantId: value.tenantId,
    runId: value.runId,
  });
}

function isReadOnlyQueryPort(value: unknown): value is CappedInitialLiquidityStage0PreReadinessWorkReadOnlyQueryPort {
  return value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as Readonly<{ $queryRaw?: unknown }>).$queryRaw === 'function';
}

function databaseRowFrom(value: unknown): PreReadinessWorkDatabaseRow | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'databaseNow',
    'candidateId',
    'candidateSchemaVersion',
    'candidateProjectWalletId',
    'candidateTenantId',
    'candidateReviewedInputDigest',
    'candidateReviewedInputJson',
    'candidateRunId',
    'candidateProjectWalletAddress',
    'candidateReviewDigest',
    'candidateMessageSha256',
    'candidateMaxStage0DebitLamports',
    'candidateExpiresAt',
    'candidateState',
    'candidateRevision',
    'candidateCreatedAt',
    'candidateStateChangedAt',
    'candidateIssuanceAttemptId',
    'candidateIssuedApprovalId',
    'candidateFailureCode',
    'approvalId',
    'approvalSchemaVersion',
    'approvalProjectWalletId',
    'approvalTenantId',
    'approvalDigest',
    'approvalRunId',
    'approvalProjectWalletAddress',
    'approvalReviewDigest',
    'approvalMessageSha256',
    'approvalMaxStage0DebitLamports',
    'approvalExpiresAt',
    'approvalState',
    'approvalRevision',
    'approvalIssuedAt',
    'approvalStateChangedAt',
    'approvalConsumptionId',
    'approvalFailureCode',
    'walletId',
    'walletTenantId',
    'walletPublicAddress',
    'activeTenantId',
    'activeTenantStatus',
  ])) {
    return null;
  }
  return value as unknown as PreReadinessWorkDatabaseRow;
}

function candidateScopeMatchesRow(
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope,
  row: PreReadinessWorkDatabaseRow,
): boolean {
  return scope.runId === row.candidateRunId &&
    scope.projectWalletAddress === row.candidateProjectWalletAddress &&
    scope.reviewDigest === row.candidateReviewDigest &&
    scope.messageSha256 === row.candidateMessageSha256 &&
    scope.maxStage0DebitLamports === row.candidateMaxStage0DebitLamports;
}

async function hydrateCandidate(
  row: PreReadinessWorkDatabaseRow,
  locator: CappedInitialLiquidityStage0PreReadinessWorkLocator,
  databaseNowUnixMs: bigint,
): Promise<HydratedCandidate | null> {
  const createdAtUnixMs = unixMilliseconds(row.candidateCreatedAt);
  const expiresAtUnixMs = unixMilliseconds(row.candidateExpiresAt);
  const stateChangedAtUnixMs = unixMilliseconds(row.candidateStateChangedAt);
  if (
    row.candidateSchemaVersion !== 1 ||
    row.candidateId !== locator.candidateId ||
    row.candidateProjectWalletId !== locator.projectWalletId ||
    row.candidateTenantId !== locator.tenantId ||
    row.candidateRunId !== locator.runId ||
    !validIdentifier(row.candidateId) ||
    !validIdentifier(row.candidateProjectWalletId) ||
    !validIdentifier(row.candidateTenantId) ||
    !validRunId(row.candidateRunId) ||
    !validDigest(row.candidateReviewedInputDigest) ||
    !validDigest(row.candidateReviewDigest) ||
    !validDigest(row.candidateMessageSha256) ||
    typeof row.candidateReviewedInputJson !== 'string' ||
    row.candidateReviewedInputJson.length === 0 ||
    row.candidateReviewedInputJson.length > MAX_REVIEWED_INPUT_JSON_LENGTH ||
    typeof row.candidateProjectWalletAddress !== 'string' ||
    row.candidateProjectWalletAddress.length === 0 ||
    typeof row.candidateMaxStage0DebitLamports !== 'bigint' ||
    row.candidateMaxStage0DebitLamports <= 0n ||
    row.candidateState !== 'ISSUED' ||
    row.candidateRevision !== 2n ||
    !validIdentifier(row.candidateIssuanceAttemptId) ||
    row.candidateIssuedApprovalId !== locator.approvalId ||
    !validIdentifier(row.candidateIssuedApprovalId) ||
    row.candidateFailureCode !== null ||
    createdAtUnixMs === null ||
    expiresAtUnixMs === null ||
    stateChangedAtUnixMs === null ||
    createdAtUnixMs > databaseNowUnixMs ||
    stateChangedAtUnixMs > databaseNowUnixMs ||
    expiresAtUnixMs <= createdAtUnixMs ||
    expiresAtUnixMs - createdAtUnixMs > MAX_REVIEWED_CANDIDATE_TTL_MS ||
    stateChangedAtUnixMs < createdAtUnixMs
  ) {
    return null;
  }

  const input = deserializeCappedInitialLiquidityStage0ReviewedCandidateInput(row.candidateReviewedInputJson);
  if (input === null) return null;
  const canonicalInput = serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  const inputDigest = digestCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  if (canonicalInput !== row.candidateReviewedInputJson || inputDigest !== row.candidateReviewedInputDigest) {
    return null;
  }

  try {
    const prepared = await prepareCappedInitialLiquidityStage0Approval(
      input as CappedInitialLiquidityStage0ApprovalPreparationInput,
    );
    if (
      prepared.status !== 'READY' ||
      prepared.scope === null ||
      !candidateScopeMatchesRow(prepared.scope, row)
    ) {
      return null;
    }
    return Object.freeze({
      candidate: Object.freeze({
        candidateId: row.candidateId,
        projectWalletId: row.candidateProjectWalletId,
        approvedByTenantId: row.candidateTenantId,
        state: 'ISSUED',
        runId: row.candidateRunId,
        projectWalletAddress: row.candidateProjectWalletAddress,
        reviewDigest: row.candidateReviewDigest,
        messageSha256: row.candidateMessageSha256,
        maxStage0DebitLamports: row.candidateMaxStage0DebitLamports,
        issuedApprovalId: locator.approvalId,
        failureCode: null,
      }),
      scope: prepared.scope,
    });
  } catch {
    return null;
  }
}

function hydrateApproval(
  row: PreReadinessWorkDatabaseRow,
  locator: CappedInitialLiquidityStage0PreReadinessWorkLocator,
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope,
  databaseNowUnixMs: bigint,
): HydratedApproval | null {
  const expiresAtUnixMs = unixMilliseconds(row.approvalExpiresAt);
  const issuedAtUnixMs = unixMilliseconds(row.approvalIssuedAt);
  const stateChangedAtUnixMs = unixMilliseconds(row.approvalStateChangedAt);
  if (
    row.approvalSchemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION ||
    row.approvalId !== locator.approvalId ||
    row.approvalProjectWalletId !== locator.projectWalletId ||
    row.approvalTenantId !== locator.tenantId ||
    row.approvalRunId !== locator.runId ||
    row.approvalProjectWalletAddress !== scope.projectWalletAddress ||
    row.approvalReviewDigest !== scope.reviewDigest ||
    row.approvalMessageSha256 !== scope.messageSha256 ||
    row.approvalMaxStage0DebitLamports !== scope.maxStage0DebitLamports ||
    !validIdentifier(row.approvalId) ||
    !validIdentifier(row.approvalProjectWalletId) ||
    !validIdentifier(row.approvalTenantId) ||
    !validRunId(row.approvalRunId) ||
    !validDigest(row.approvalDigest) ||
    row.approvalState !== 'PENDING' ||
    row.approvalRevision !== 0n ||
    row.approvalConsumptionId !== null ||
    row.approvalFailureCode !== null ||
    expiresAtUnixMs === null ||
    issuedAtUnixMs === null ||
    stateChangedAtUnixMs === null ||
    issuedAtUnixMs > databaseNowUnixMs ||
    stateChangedAtUnixMs !== issuedAtUnixMs ||
    expiresAtUnixMs <= issuedAtUnixMs ||
    expiresAtUnixMs - issuedAtUnixMs > MAX_APPROVAL_ISSUANCE_TTL_MS ||
    expiresAtUnixMs <= databaseNowUnixMs
  ) {
    return null;
  }

  const approval = approvalFromCappedInitialLiquidityStage0ReviewedScope(
    scope,
    row.approvalId,
    expiresAtUnixMs,
  );
  const approvalDigest = approval === null
    ? null
    : digestCappedInitialLiquidityStage0ApprovalPayload(approval);
  if (approval === null || approvalDigest === null || approvalDigest !== row.approvalDigest) return null;

  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
    approval,
    approvalDigest,
    state: 'PENDING',
    revision: 0n,
    issuedAtUnixMs,
    stateChangedAtUnixMs,
    consumptionId: null,
    failureCode: null,
  });
}

function rowMatchesActiveWallet(
  row: PreReadinessWorkDatabaseRow,
  locator: CappedInitialLiquidityStage0PreReadinessWorkLocator,
): boolean {
  return row.walletId === locator.projectWalletId &&
    row.walletTenantId === locator.tenantId &&
    row.walletPublicAddress === row.candidateProjectWalletAddress &&
    row.activeTenantId === locator.tenantId &&
    row.activeTenantStatus === 'ACTIVE';
}

function candidateApprovalScopesMatch(
  row: PreReadinessWorkDatabaseRow,
  locator: CappedInitialLiquidityStage0PreReadinessWorkLocator,
): boolean {
  return row.candidateId === locator.candidateId &&
    row.candidateProjectWalletId === locator.projectWalletId &&
    row.candidateTenantId === locator.tenantId &&
    row.candidateRunId === locator.runId &&
    row.candidateIssuedApprovalId === locator.approvalId &&
    row.approvalId === locator.approvalId &&
    row.approvalProjectWalletId === row.candidateProjectWalletId &&
    row.approvalTenantId === row.candidateTenantId &&
    row.approvalRunId === row.candidateRunId &&
    row.approvalProjectWalletAddress === row.candidateProjectWalletAddress &&
    row.approvalReviewDigest === row.candidateReviewDigest &&
    row.approvalMessageSha256 === row.candidateMessageSha256 &&
    row.approvalMaxStage0DebitLamports === row.candidateMaxStage0DebitLamports;
}

function bindPreReadinessScope(
  row: PreReadinessWorkDatabaseRow,
  candidate: HydratedCandidate,
  approval: HydratedApproval,
): BoundScope | null {
  const prepared = prepareCappedInitialLiquidityStage0PreReadinessScope({
    candidate: candidate.candidate,
    approval,
    activeScope: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
      tenantId: row.activeTenantId,
      projectWalletId: row.walletId,
      projectWalletAddress: row.walletPublicAddress,
      runId: candidate.candidate.runId,
      state: 'ACTIVE',
    },
  });
  if (
    prepared.report.status !== 'SCOPE_BOUND' ||
    prepared.report.executionAuthorization !== 'NOT_GRANTED' ||
    prepared.report.signingAuthorization !== 'NOT_GRANTED' ||
    prepared.report.broadcastAuthorization !== 'NOT_GRANTED' ||
    !isExactEmptyArray(prepared.report.blockers) ||
    prepared.scope === null ||
    prepared.scopeDigest === null
  ) {
    return null;
  }
  const scopeDigest = digestCappedInitialLiquidityStage0PreReadinessScope(prepared.scope);
  return scopeDigest === null || scopeDigest !== prepared.scopeDigest
    ? null
    : Object.freeze({ scope: prepared.scope, scopeDigest });
}

function frozenBlocker(
  code: CappedInitialLiquidityStage0PreReadinessWorkSourceBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0PreReadinessWorkSourceBlocker {
  return Object.freeze({ code, message });
}

function report(
  blockers: readonly CappedInitialLiquidityStage0PreReadinessWorkSourceBlocker[],
  bound: BoundScope | null = null,
): CappedInitialLiquidityStage0TrustedPreReadinessWorkResult {
  const result = Object.freeze({
    status: blockers.length === 0 && bound !== null ? 'SCOPE_BOUND' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    scopeDigest: blockers.length === 0 && bound !== null ? bound.scopeDigest : null,
    blockers: Object.freeze([...blockers]),
  }) as CappedInitialLiquidityStage0TrustedPreReadinessWorkResult;
  trustedPreReadinessWorkResults.add(result);
  if (result.status === 'SCOPE_BOUND' && bound !== null) {
    trustedPreReadinessWorkScopes.set(result, bound.scope);
  }
  return result;
}

function blocked(
  code: CappedInitialLiquidityStage0PreReadinessWorkSourceBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0TrustedPreReadinessWorkResult {
  return report([frozenBlocker(code, message)]);
}

/**
 * Return true only for the frozen result object minted by this module.  A
 * structurally identical caller-owned object, including a cloned success
 * report, cannot cross the provenance boundary.
 */
export function isCappedInitialLiquidityStage0TrustedPreReadinessWorkResult(
  value: unknown,
): value is CappedInitialLiquidityStage0TrustedPreReadinessWorkResult {
  return value !== null && typeof value === 'object' && trustedPreReadinessWorkResults.has(value);
}

/**
 * Confirm a private successful scope against an expected fixed locator while
 * returning only its digest.  The canonical scope remains module-private.
 */
export function trustedCappedInitialLiquidityStage0PreReadinessScopeCommitment(
  result: unknown,
  expectedLocator: CappedInitialLiquidityStage0PreReadinessWorkLocator | unknown,
): CappedInitialLiquidityStage0TrustedPreReadinessScopeCommitment | null {
  if (!isCappedInitialLiquidityStage0TrustedPreReadinessWorkResult(result)) return null;
  const locator = locatorFrom(expectedLocator);
  const scope = trustedPreReadinessWorkScopes.get(result);
  if (
    locator === null ||
    scope === undefined ||
    result.status !== 'SCOPE_BOUND' ||
    result.executionAuthorization !== 'NOT_GRANTED' ||
    result.signingAuthorization !== 'NOT_GRANTED' ||
    result.broadcastAuthorization !== 'NOT_GRANTED' ||
    !isExactEmptyArray(result.blockers) ||
    scope.candidateId !== locator.candidateId ||
    scope.approvalId !== locator.approvalId ||
    scope.projectWalletId !== locator.projectWalletId ||
    scope.tenantId !== locator.tenantId ||
    scope.runId !== locator.runId
  ) {
    return null;
  }
  const scopeDigest = digestCappedInitialLiquidityStage0PreReadinessScope(scope);
  if (scopeDigest === null || result.scopeDigest !== scopeDigest) return null;
  return Object.freeze({ scopeDigest });
}

async function selectExactPreReadinessWork(
  queryPort: CappedInitialLiquidityStage0PreReadinessWorkReadOnlyQueryPort,
  locator: CappedInitialLiquidityStage0PreReadinessWorkLocator,
): Promise<readonly unknown[]> {
  return queryPort.$queryRaw<unknown[]>`
    WITH clock AS MATERIALIZED (
      SELECT clock_timestamp()::timestamp(3) AS "now"
    )
    SELECT
      clock."now" AS "databaseNow",

      candidate."candidateId" AS "candidateId",
      candidate."schemaVersion" AS "candidateSchemaVersion",
      candidate."projectWalletId" AS "candidateProjectWalletId",
      candidate."approvedByTenantId" AS "candidateTenantId",
      candidate."reviewedInputDigest" AS "candidateReviewedInputDigest",
      candidate."reviewedInputJson" AS "candidateReviewedInputJson",
      candidate."runId" AS "candidateRunId",
      candidate."projectWalletAddress" AS "candidateProjectWalletAddress",
      candidate."reviewDigest" AS "candidateReviewDigest",
      candidate."messageSha256" AS "candidateMessageSha256",
      candidate."maxStage0DebitLamports" AS "candidateMaxStage0DebitLamports",
      candidate."expiresAt" AS "candidateExpiresAt",
      candidate."state" AS "candidateState",
      candidate."revision" AS "candidateRevision",
      candidate."createdAt" AS "candidateCreatedAt",
      candidate."stateChangedAt" AS "candidateStateChangedAt",
      candidate."issuanceAttemptId" AS "candidateIssuanceAttemptId",
      candidate."issuedApprovalId" AS "candidateIssuedApprovalId",
      candidate."failureCode" AS "candidateFailureCode",

      approval."approvalId" AS "approvalId",
      approval."schemaVersion" AS "approvalSchemaVersion",
      approval."projectWalletId" AS "approvalProjectWalletId",
      approval."approvedByTenantId" AS "approvalTenantId",
      approval."approvalDigest" AS "approvalDigest",
      approval."runId" AS "approvalRunId",
      approval."projectWalletAddress" AS "approvalProjectWalletAddress",
      approval."reviewDigest" AS "approvalReviewDigest",
      approval."messageSha256" AS "approvalMessageSha256",
      approval."maxStage0DebitLamports" AS "approvalMaxStage0DebitLamports",
      approval."expiresAt" AS "approvalExpiresAt",
      approval."state" AS "approvalState",
      approval."revision" AS "approvalRevision",
      approval."issuedAt" AS "approvalIssuedAt",
      approval."stateChangedAt" AS "approvalStateChangedAt",
      approval."consumptionId" AS "approvalConsumptionId",
      approval."failureCode" AS "approvalFailureCode",

      wallet."id" AS "walletId",
      wallet."tenantId" AS "walletTenantId",
      wallet."publicKey" AS "walletPublicAddress",
      tenant."id" AS "activeTenantId",
      tenant."status" AS "activeTenantStatus"
    FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
    INNER JOIN "CappedDevnetStage0Approval" AS approval
      ON approval."approvalId" = candidate."issuedApprovalId"
    INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = candidate."projectWalletId"
    INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
    CROSS JOIN clock
    WHERE candidate."candidateId" = ${locator.candidateId}
      AND candidate."projectWalletId" = ${locator.projectWalletId}
      AND candidate."approvedByTenantId" = ${locator.tenantId}
      AND candidate."runId" = ${locator.runId}
      AND candidate."schemaVersion" = 1
      AND candidate."state" = 'ISSUED'
      AND candidate."revision" = 2
      AND candidate."issuanceAttemptId" IS NOT NULL
      AND candidate."issuedApprovalId" = ${locator.approvalId}
      AND candidate."failureCode" IS NULL
      AND approval."approvalId" = ${locator.approvalId}
      AND approval."schemaVersion" = 1
      AND approval."projectWalletId" = candidate."projectWalletId"
      AND approval."approvedByTenantId" = candidate."approvedByTenantId"
      AND approval."runId" = candidate."runId"
      AND approval."projectWalletAddress" = candidate."projectWalletAddress"
      AND approval."reviewDigest" = candidate."reviewDigest"
      AND approval."messageSha256" = candidate."messageSha256"
      AND approval."maxStage0DebitLamports" = candidate."maxStage0DebitLamports"
      AND approval."state" = 'PENDING'
      AND approval."revision" = 0
      AND approval."stateChangedAt" = approval."issuedAt"
      AND approval."consumptionId" IS NULL
      AND approval."failureCode" IS NULL
      AND approval."expiresAt" > clock."now"
      AND wallet."tenantId" = candidate."approvedByTenantId"
      AND wallet."publicKey" = candidate."projectWalletAddress"
      AND tenant."id" = candidate."approvedByTenantId"
      AND tenant."status" = 'ACTIVE'
    LIMIT 2
  `;
}

/**
 * Create the private no-argument pre-readiness source.  It is intentionally
 * not connected to a bot or service facade; a future isolated composer must
 * re-read and lock the durable rows in its own short write transaction before
 * it can rely on this evidence for any state transition.
 */
export function createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource(
  locatorInput: CappedInitialLiquidityStage0PreReadinessWorkLocator | unknown,
  queryPortInput: CappedInitialLiquidityStage0PreReadinessWorkReadOnlyQueryPort | unknown,
): CappedInitialLiquidityStage0PreReadinessWorkSource {
  const locator = locatorFrom(locatorInput);
  const queryPort = isReadOnlyQueryPort(queryPortInput) ? queryPortInput : null;

  return Object.freeze({
    async loadTrustedStage0PreReadinessWork(): Promise<CappedInitialLiquidityStage0TrustedPreReadinessWorkResult> {
      if (locator === null || queryPort === null) {
        return blocked(
          'SOURCE_CONFIGURATION_INVALID',
          'Stage 0 pre-readiness requires one fixed locator and a read-only query port.',
        );
      }
      try {
        const rows = await selectExactPreReadinessWork(queryPort, locator);
        if (!Array.isArray(rows) || rows.length !== 1) {
          return blocked('DURABLE_RECORD_UNAVAILABLE', 'The exact durable Stage 0 tuple is unavailable.');
        }
        const row = databaseRowFrom(rows[0]);
        if (row === null) {
          return blocked('DURABLE_RECORD_INVALID', 'The durable Stage 0 tuple has an invalid row shape.');
        }
        const databaseNowUnixMs = unixMilliseconds(row.databaseNow);
        if (
          databaseNowUnixMs === null ||
          !rowMatchesActiveWallet(row, locator) ||
          !candidateApprovalScopesMatch(row, locator)
        ) {
          return blocked('DURABLE_RECORD_INVALID', 'The durable Stage 0 tuple failed ownership or scope checks.');
        }

        const candidate = await hydrateCandidate(row, locator, databaseNowUnixMs);
        if (candidate === null) {
          return blocked('DURABLE_RECORD_INVALID', 'The durable reviewed candidate could not be rehydrated.');
        }
        const approval = hydrateApproval(row, locator, candidate.scope, databaseNowUnixMs);
        if (approval === null) {
          return blocked('DURABLE_RECORD_INVALID', 'The durable pending approval could not be rehydrated.');
        }
        const bound = bindPreReadinessScope(row, candidate, approval);
        return bound === null
          ? blocked('PRE_READINESS_SCOPE_INVALID', 'The durable tuple could not bind a canonical pre-readiness scope.')
          : report([], bound);
      } catch {
        return blocked('DURABLE_RECORD_UNAVAILABLE', 'The exact durable Stage 0 tuple is unavailable.');
      }
    },
  });
}
