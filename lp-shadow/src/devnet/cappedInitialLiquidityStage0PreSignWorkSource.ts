/**
 * Private, read-only bridge from the durable Stage 0 ledgers to the pure
 * pre-sign readiness gate. This module is deliberately unwired: its factory
 * closes over one server-owned locator, and its sole runtime method accepts
 * no caller-controlled scope or identifier.
 *
 * It neither claims an approval nor returns, signs, or submits a transaction.
 * It may internally reconstruct an unsigned transaction only to recompute and
 * verify the approved scope. A later isolated worker must re-read and
 * atomically claim the approval before it can involve any signing capability.
 */

import type { PrismaClient } from '../generated/prisma/client.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  digestCappedInitialLiquidityStage0ApprovalPayload,
  issueCappedInitialLiquidityStage0Approval,
} from './cappedInitialLiquidityStage0ApprovalState.js';
import {
  approvalFromCappedInitialLiquidityStage0ReviewedScope,
  prepareCappedInitialLiquidityStage0Approval,
  type CappedInitialLiquidityStage0ApprovalPreparationInput,
  type CappedInitialLiquidityStage0ReviewedApprovalScope,
} from './cappedInitialLiquidityStage0ApprovalPreparation.js';
import {
  deserializeCappedInitialLiquidityStage0ReviewedCandidateInput,
  digestCappedInitialLiquidityStage0ReviewedCandidateInput,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from './cappedInitialLiquidityStage0ReviewedCandidatePayload.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
  bindingForCappedInitialLiquidityStage0RunReadinessEvidence,
  inspectCappedInitialLiquidityStage0RunReadiness,
  issueCappedInitialLiquidityStage0RunReadiness,
  persistenceForCappedInitialLiquidityStage0RunReadiness,
  type CappedInitialLiquidityStage0RunReadinessRecord,
} from './cappedInitialLiquidityStage0RunReadiness.js';
import type {
  CappedInitialLiquidityStage0IssuedCandidate,
  CappedInitialLiquidityStage0PendingApproval,
  CappedInitialLiquidityStage0PreSignDurableContext,
  CappedInitialLiquidityStage0TrustedPreSignWork,
  CappedInitialLiquidityStage0TrustedPreSignWorkSource,
} from './cappedInitialLiquidityStage0PreSignReadiness.js';

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const MAX_REVIEWED_INPUT_JSON_LENGTH = 262_144;
const MAX_REVIEWED_CANDIDATE_TTL_MS = 300_000n;

/**
 * This locator is supplied only by a server-internal coordinator. It is
 * copied and frozen by the factory, so later mutation of the caller's object
 * cannot alter the query scope.
 */
export type CappedInitialLiquidityStage0PreSignWorkLocator = Readonly<{
  candidateId: string;
  approvalId: string;
  projectWalletId: string;
  tenantId: string;
  runId: string;
}>;

/** The factory receives only Prisma's read-query method, never a full client. */
export type CappedInitialLiquidityStage0PreSignWorkReadOnlyQueryPort =
  Pick<PrismaClient, '$queryRaw'>;

type PreSignWorkDatabaseRow = Readonly<{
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

  readinessId: string;
  readinessSchemaVersion: number;
  readinessProjectWalletId: string;
  readinessTenantId: string;
  readinessAssessmentDigest: string;
  readinessEvidenceCanonicalJson: string;
  readinessEvidenceDigest: string;
  readinessRunId: string;
  readinessProjectWalletAddress: string;
  readinessAssessedAt: Date;
  readinessIssuedAt: Date;
  readinessExpiresAt: Date;
  readinessState: string;
  readinessRevision: bigint;
  readinessStateChangedAt: Date;
  readinessRevocationCode: string | null;

  walletId: string;
  walletTenantId: string;
  walletPublicAddress: string;
  activeTenantId: string;
  activeTenantStatus: string;
}>;

type HydratedCandidate = Readonly<{
  candidate: CappedInitialLiquidityStage0IssuedCandidate;
  input: CappedInitialLiquidityStage0ApprovalPreparationInput;
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope;
}>;

type HydratedApproval = Readonly<{
  approval: CappedInitialLiquidityStage0PendingApproval;
  expiresAtUnixMs: bigint;
}>;

type UnknownRecord = Record<string, unknown>;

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
  return typeof value === 'string' && RUN_ID_PATTERN.test(value);
}

function validDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_DIGEST_PATTERN.test(value);
}

function unixMilliseconds(value: unknown): bigint | null {
  if (!(value instanceof Date)) return null;
  const milliseconds = value.getTime();
  return Number.isSafeInteger(milliseconds) && milliseconds >= 0 ? BigInt(milliseconds) : null;
}

function locatorFrom(value: unknown): CappedInitialLiquidityStage0PreSignWorkLocator | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'candidateId',
    'approvalId',
    'projectWalletId',
    'tenantId',
    'runId',
  ])) {
    return null;
  }
  if (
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

function isReadOnlyQueryPort(value: unknown): value is CappedInitialLiquidityStage0PreSignWorkReadOnlyQueryPort {
  return value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as Readonly<{ $queryRaw?: unknown }>).$queryRaw === 'function';
}

function candidateScopeMatchesRow(
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope,
  row: PreSignWorkDatabaseRow,
): boolean {
  return scope.runId === row.candidateRunId &&
    scope.projectWalletAddress === row.candidateProjectWalletAddress &&
    scope.reviewDigest === row.candidateReviewDigest &&
    scope.messageSha256 === row.candidateMessageSha256 &&
    scope.maxStage0DebitLamports === row.candidateMaxStage0DebitLamports;
}

async function hydrateCandidate(
  row: PreSignWorkDatabaseRow,
  locator: CappedInitialLiquidityStage0PreSignWorkLocator,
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
    const prepared = await prepareCappedInitialLiquidityStage0Approval(input);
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
      input,
      scope: prepared.scope,
    });
  } catch {
    return null;
  }
}

function hydrateApproval(
  row: PreSignWorkDatabaseRow,
  locator: CappedInitialLiquidityStage0PreSignWorkLocator,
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
    stateChangedAtUnixMs !== issuedAtUnixMs ||
    expiresAtUnixMs <= databaseNowUnixMs
  ) {
    return null;
  }

  const approvalPayload = approvalFromCappedInitialLiquidityStage0ReviewedScope(
    scope,
    row.approvalId,
    expiresAtUnixMs,
  );
  if (approvalPayload === null || digestCappedInitialLiquidityStage0ApprovalPayload(approvalPayload) !== row.approvalDigest) {
    return null;
  }
  const issued = issueCappedInitialLiquidityStage0Approval({
    approval: approvalPayload,
    nowUnixMs: issuedAtUnixMs,
  });
  if (
    issued.status !== 'ISSUED' ||
    issued.record === null ||
    issued.record.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND ||
    issued.record.approvalDigest !== row.approvalDigest ||
    issued.record.approval.approvalId !== row.approvalId ||
    issued.record.approval.expiresAtUnixMs !== expiresAtUnixMs
  ) {
    return null;
  }

  return Object.freeze({
    approval: Object.freeze({
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
      approval: issued.record.approval,
      approvalDigest: issued.record.approvalDigest,
      state: 'PENDING',
      revision: 0n,
      issuedAtUnixMs,
      stateChangedAtUnixMs,
      consumptionId: null,
      failureCode: null,
    }),
    expiresAtUnixMs,
  });
}

function readinessMatchesPersistence(
  row: PreSignWorkDatabaseRow,
  record: CappedInitialLiquidityStage0RunReadinessRecord,
): boolean {
  const persistence = persistenceForCappedInitialLiquidityStage0RunReadiness(record);
  return persistence !== null &&
    persistence.schemaVersion === row.readinessSchemaVersion &&
    persistence.readinessId === row.readinessId &&
    persistence.projectWalletId === row.readinessProjectWalletId &&
    persistence.tenantId === row.readinessTenantId &&
    persistence.assessmentDigest === row.readinessAssessmentDigest &&
    persistence.evidenceCanonicalJson === row.readinessEvidenceCanonicalJson &&
    persistence.evidenceDigest === row.readinessEvidenceDigest &&
    persistence.runId === row.readinessRunId &&
    persistence.projectWalletAddress === row.readinessProjectWalletAddress &&
    persistence.assessedAtUnixMs === unixMilliseconds(row.readinessAssessedAt) &&
    persistence.issuedAtUnixMs === unixMilliseconds(row.readinessIssuedAt) &&
    persistence.expiresAtUnixMs === unixMilliseconds(row.readinessExpiresAt) &&
    persistence.state === row.readinessState &&
    persistence.revision === row.readinessRevision &&
    persistence.stateChangedAtUnixMs === unixMilliseconds(row.readinessStateChangedAt) &&
    persistence.revocationCode === row.readinessRevocationCode;
}

function hydrateReadyReadiness(
  row: PreSignWorkDatabaseRow,
  locator: CappedInitialLiquidityStage0PreSignWorkLocator,
  approvalExpiresAtUnixMs: bigint,
  databaseNowUnixMs: bigint,
): CappedInitialLiquidityStage0RunReadinessRecord | null {
  const assessedAtUnixMs = unixMilliseconds(row.readinessAssessedAt);
  const issuedAtUnixMs = unixMilliseconds(row.readinessIssuedAt);
  const expiresAtUnixMs = unixMilliseconds(row.readinessExpiresAt);
  const stateChangedAtUnixMs = unixMilliseconds(row.readinessStateChangedAt);
  if (
    row.readinessSchemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION ||
    row.readinessProjectWalletId !== locator.projectWalletId ||
    row.readinessTenantId !== locator.tenantId ||
    row.readinessRunId !== locator.runId ||
    row.readinessState !== 'READY' ||
    row.readinessRevision !== 0n ||
    row.readinessRevocationCode !== null ||
    !validIdentifier(row.readinessId) ||
    !validIdentifier(row.readinessProjectWalletId) ||
    !validIdentifier(row.readinessTenantId) ||
    !validRunId(row.readinessRunId) ||
    !validDigest(row.readinessAssessmentDigest) ||
    !validDigest(row.readinessEvidenceDigest) ||
    typeof row.readinessEvidenceCanonicalJson !== 'string' ||
    row.readinessEvidenceCanonicalJson.length === 0 ||
    assessedAtUnixMs === null ||
    issuedAtUnixMs === null ||
    expiresAtUnixMs === null ||
    stateChangedAtUnixMs === null ||
    expiresAtUnixMs <= databaseNowUnixMs ||
    expiresAtUnixMs < approvalExpiresAtUnixMs
  ) {
    return null;
  }

  const issued = issueCappedInitialLiquidityStage0RunReadiness({
    evidence: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
      readinessId: row.readinessId,
      tenantId: row.readinessTenantId,
      projectWalletId: row.readinessProjectWalletId,
      projectWalletAddress: row.readinessProjectWalletAddress,
      runId: row.readinessRunId,
      freshAtAssessment: true,
      cleanAtAssessment: true,
      assessmentDigest: row.readinessAssessmentDigest,
      assessedAtUnixMs,
      issuedAtUnixMs,
      expiresAtUnixMs,
    },
    nowUnixMs: issuedAtUnixMs,
  });
  if (issued.status !== 'READY' || issued.record === null || !readinessMatchesPersistence(row, issued.record)) {
    return null;
  }
  const record: CappedInitialLiquidityStage0RunReadinessRecord = Object.freeze({
    ...issued.record,
    state: 'READY',
    revision: 0n,
    stateChangedAtUnixMs,
    revocationCode: null,
  });
  if (!readinessMatchesPersistence(row, record)) return null;
  const binding = bindingForCappedInitialLiquidityStage0RunReadinessEvidence(record.evidence);
  if (binding === null) return null;
  const inspection = inspectCappedInitialLiquidityStage0RunReadiness({
    record,
    expected: binding,
    nowUnixMs: databaseNowUnixMs,
  });
  return inspection.status === 'READY' &&
    inspection.signingAuthorization === 'NOT_GRANTED' &&
    inspection.broadcastAuthorization === 'NOT_GRANTED' &&
    inspection.atomicWrite === null &&
    inspection.record !== null
    ? record
    : null;
}

function rowMatchesActiveWallet(
  row: PreSignWorkDatabaseRow,
  locator: CappedInitialLiquidityStage0PreSignWorkLocator,
): boolean {
  return row.walletId === locator.projectWalletId &&
    row.walletTenantId === locator.tenantId &&
    row.walletPublicAddress === row.candidateProjectWalletAddress &&
    row.activeTenantId === locator.tenantId &&
    row.activeTenantStatus === 'ACTIVE';
}

function candidateApprovalAndReadinessScopesMatch(
  row: PreSignWorkDatabaseRow,
  locator: CappedInitialLiquidityStage0PreSignWorkLocator,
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
    row.approvalMaxStage0DebitLamports === row.candidateMaxStage0DebitLamports &&
    row.readinessProjectWalletId === row.candidateProjectWalletId &&
    row.readinessTenantId === row.candidateTenantId &&
    row.readinessRunId === row.candidateRunId &&
    row.readinessProjectWalletAddress === row.candidateProjectWalletAddress;
}

async function selectExactPreSignWork(
  queryPort: CappedInitialLiquidityStage0PreSignWorkReadOnlyQueryPort,
  locator: CappedInitialLiquidityStage0PreSignWorkLocator,
): Promise<readonly PreSignWorkDatabaseRow[]> {
  return queryPort.$queryRaw<PreSignWorkDatabaseRow[]>`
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

      readiness."readinessId" AS "readinessId",
      readiness."schemaVersion" AS "readinessSchemaVersion",
      readiness."projectWalletId" AS "readinessProjectWalletId",
      readiness."tenantId" AS "readinessTenantId",
      readiness."assessmentDigest" AS "readinessAssessmentDigest",
      readiness."evidenceCanonicalJson" AS "readinessEvidenceCanonicalJson",
      readiness."evidenceDigest" AS "readinessEvidenceDigest",
      readiness."runId" AS "readinessRunId",
      readiness."projectWalletAddress" AS "readinessProjectWalletAddress",
      readiness."assessedAt" AS "readinessAssessedAt",
      readiness."issuedAt" AS "readinessIssuedAt",
      readiness."expiresAt" AS "readinessExpiresAt",
      readiness."state" AS "readinessState",
      readiness."revision" AS "readinessRevision",
      readiness."stateChangedAt" AS "readinessStateChangedAt",
      readiness."revocationCode" AS "readinessRevocationCode",

      wallet."id" AS "walletId",
      wallet."tenantId" AS "walletTenantId",
      wallet."publicKey" AS "walletPublicAddress",
      tenant."id" AS "activeTenantId",
      tenant."status" AS "activeTenantStatus"
    FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
    INNER JOIN "CappedDevnetStage0Approval" AS approval
      ON approval."approvalId" = candidate."issuedApprovalId"
    INNER JOIN "CappedDevnetStage0RunReadiness" AS readiness
      ON readiness."projectWalletId" = candidate."projectWalletId"
      AND readiness."tenantId" = candidate."approvedByTenantId"
      AND readiness."runId" = candidate."runId"
      AND readiness."projectWalletAddress" = candidate."projectWalletAddress"
    INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = candidate."projectWalletId"
    INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
    CROSS JOIN clock
    WHERE candidate."candidateId" = ${locator.candidateId}
      AND candidate."projectWalletId" = ${locator.projectWalletId}
      AND candidate."approvedByTenantId" = ${locator.tenantId}
      AND candidate."runId" = ${locator.runId}
      AND candidate."state" = 'ISSUED'
      AND candidate."revision" = 2
      AND candidate."issuanceAttemptId" IS NOT NULL
      AND candidate."issuedApprovalId" = ${locator.approvalId}
      AND candidate."failureCode" IS NULL
      AND approval."approvalId" = ${locator.approvalId}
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
      AND readiness."state" = 'READY'
      AND readiness."revision" = 0
      AND readiness."stateChangedAt" = readiness."issuedAt"
      AND readiness."revocationCode" IS NULL
      AND readiness."expiresAt" > clock."now"
      AND readiness."expiresAt" >= approval."expiresAt"
      AND wallet."tenantId" = candidate."approvedByTenantId"
      AND wallet."publicKey" = candidate."projectWalletAddress"
      AND tenant."id" = candidate."approvedByTenantId"
      AND tenant."status" = 'ACTIVE'
    LIMIT 2
  `;
}

/**
 * Create the private no-argument trusted-work source. The factory is not
 * wired to any bot or service facade; callers must retain the exact locator
 * in a server-only scope.
 */
export function createPrismaCappedInitialLiquidityStage0PreSignWorkSource(
  locatorInput: CappedInitialLiquidityStage0PreSignWorkLocator | unknown,
  queryPortInput: CappedInitialLiquidityStage0PreSignWorkReadOnlyQueryPort | unknown,
): CappedInitialLiquidityStage0TrustedPreSignWorkSource {
  const locator = locatorFrom(locatorInput);
  const queryPort = isReadOnlyQueryPort(queryPortInput) ? queryPortInput : null;

  return Object.freeze({
    async loadTrustedStage0PreSignWork(): Promise<CappedInitialLiquidityStage0TrustedPreSignWork | null> {
      if (locator === null || queryPort === null) return null;
      try {
        const rows = await selectExactPreSignWork(queryPort, locator);
        if (rows.length !== 1) return null;
        const row = rows[0];
        if (row === undefined) return null;
        const databaseNowUnixMs = unixMilliseconds(row.databaseNow);
        if (
          databaseNowUnixMs === null ||
          !rowMatchesActiveWallet(row, locator) ||
          !candidateApprovalAndReadinessScopesMatch(row, locator)
        ) {
          return null;
        }

        const candidate = await hydrateCandidate(row, locator);
        if (candidate === null) return null;
        const approval = hydrateApproval(row, locator, candidate.scope, databaseNowUnixMs);
        if (approval === null) return null;
        const readiness = hydrateReadyReadiness(
          row,
          locator,
          approval.expiresAtUnixMs,
          databaseNowUnixMs,
        );
        if (readiness === null) return null;

        const durable: CappedInitialLiquidityStage0PreSignDurableContext = Object.freeze({
          projectWalletId: locator.projectWalletId,
          tenantId: locator.tenantId,
          projectWalletAddress: readiness.evidence.projectWalletAddress,
          run: Object.freeze({ runId: locator.runId, isFresh: true, isClean: true }),
        });
        return Object.freeze({
          candidate: candidate.candidate,
          approval: approval.approval,
          plan: candidate.input.plan,
          observed: candidate.input.observed,
          priorReview: candidate.input.priorReview,
          durable,
        });
      } catch {
        return null;
      }
    },
  });
}
