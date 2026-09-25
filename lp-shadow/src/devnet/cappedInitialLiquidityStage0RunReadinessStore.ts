/**
 * Server-only persistence boundary for the pure capped-Devnet Stage 0
 * run-readiness receipt. It derives issued/expiry timestamps and the durable
 * evidence digest from a database clock; callers cannot provide those fields.
 *
 * This module deliberately owns no transaction, signing, custody, RPC, or
 * network capability. Its only external effect is constrained ledger storage.
 */

import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { TransactionClient } from '../generated/prisma/internal/prismaNamespace.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_TTL_MS,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
  bindingForCappedInitialLiquidityStage0RunReadinessEvidence,
  expireCappedInitialLiquidityStage0RunReadiness,
  inspectCappedInitialLiquidityStage0RunReadiness,
  issueCappedInitialLiquidityStage0RunReadiness,
  persistenceForCappedInitialLiquidityStage0RunReadiness,
  revokeCappedInitialLiquidityStage0RunReadiness,
  type CappedInitialLiquidityStage0RunReadinessAtomicWrite,
  type CappedInitialLiquidityStage0RunReadinessBinding,
  type CappedInitialLiquidityStage0RunReadinessBlocker,
  type CappedInitialLiquidityStage0RunReadinessEvidence,
  type CappedInitialLiquidityStage0RunReadinessInspectionReport,
  type CappedInitialLiquidityStage0RunReadinessPersistenceRecord,
  type CappedInitialLiquidityStage0RunReadinessRecord,
  type CappedInitialLiquidityStage0RunReadinessRevocationCode,
  type CappedInitialLiquidityStage0RunReadinessState,
} from './cappedInitialLiquidityStage0RunReadiness.js';

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

type DatabaseClockRow = Readonly<{ now: Date }>;

type OwnedWalletRow = Readonly<{
  projectWalletId: string;
  tenantId: string;
  projectWalletAddress: string;
}>;

type RunReadinessDatabaseRow = Readonly<{
  readinessId: string;
  schemaVersion: number;
  projectWalletId: string;
  tenantId: string;
  assessmentDigest: string;
  evidenceCanonicalJson: string;
  evidenceDigest: string;
  runId: string;
  projectWalletAddress: string;
  assessedAt: Date;
  issuedAt: Date;
  expiresAt: Date;
  state: string;
  revision: bigint;
  stateChangedAt: Date;
  revocationCode: string | null;
}>;

type RunReadinessContext = Readonly<{
  projectWalletId: string;
  tenantId: string;
  runId: string;
}>;

type TrustedAssessment = RunReadinessContext & Readonly<{
  assessmentDigest: string;
  /** Timestamp from the server-owned assessment source, never a process clock generated here. */
  assessedAtUnixMs: bigint;
}>;

export type CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput = Readonly<{
  projectWalletId: string;
  tenantId: string;
  runId: string;
  assessmentDigest: string;
  assessedAtUnixMs: bigint;
}>;

export type CappedInitialLiquidityStage0RunReadinessLookupInput = Readonly<{
  projectWalletId: string;
  tenantId: string;
  runId: string;
}>;

export type CappedInitialLiquidityStage0RunReadinessRevocationInput =
  CappedInitialLiquidityStage0RunReadinessLookupInput & Readonly<{
    revocationCode: CappedInitialLiquidityStage0RunReadinessRevocationCode;
  }>;

export type CappedInitialLiquidityStage0RunReadinessStoreBlocker = Readonly<{
  code:
    | CappedInitialLiquidityStage0RunReadinessBlocker['code']
    | 'RUN_READINESS_CONTEXT_INVALID'
    | 'RUN_READINESS_ASSESSMENT_INVALID'
    | 'RUN_READINESS_NOT_FOUND_OR_NOT_ISSUABLE'
    | 'RUN_READINESS_RECORD_INVALID'
    | 'RUN_READINESS_TRANSITION_RACE_LOST'
    | 'RUN_READINESS_PERSISTENCE_FAILED';
  message: string;
}>;

/**
 * Every result remains data-only. `inspection` is a pure report whose READY
 * value explicitly carries no signing or broadcast authorization.
 */
export type CappedInitialLiquidityStage0RunReadinessStoreResult = Readonly<{
  status: 'ISSUED' | 'FOUND' | 'TERMINAL_RECORDED' | 'BLOCKED';
  record: CappedInitialLiquidityStage0RunReadinessRecord | null;
  inspection: CappedInitialLiquidityStage0RunReadinessInspectionReport | null;
  blockers: readonly CappedInitialLiquidityStage0RunReadinessStoreBlocker[];
}>;

/**
 * This capability is intentionally server-only and deliberately unwired. It
 * accepts trusted assessment facts, never a prebuilt receipt or caller-owned
 * issuance fields, and it offers no transaction-oriented method.
 */
export type CappedInitialLiquidityStage0RunReadinessService = Readonly<{
  issueTrustedRunReadiness(
    input: CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput | unknown,
  ): Promise<CappedInitialLiquidityStage0RunReadinessStoreResult>;
  getRunReadiness(
    input: CappedInitialLiquidityStage0RunReadinessLookupInput | unknown,
  ): Promise<CappedInitialLiquidityStage0RunReadinessStoreResult>;
  revokeRunReadiness(
    input: CappedInitialLiquidityStage0RunReadinessRevocationInput | unknown,
  ): Promise<CappedInitialLiquidityStage0RunReadinessStoreResult>;
  expireRunReadiness(
    input: CappedInitialLiquidityStage0RunReadinessLookupInput | unknown,
  ): Promise<CappedInitialLiquidityStage0RunReadinessStoreResult>;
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

function validNonNegativeBigint(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n;
}

function validRevocationCode(
  value: unknown,
): value is CappedInitialLiquidityStage0RunReadinessRevocationCode {
  return value === 'DURABLE_RUN_NO_LONGER_FRESH' ||
    value === 'DURABLE_RUN_NO_LONGER_CLEAN' ||
    value === 'PROJECT_WALLET_SCOPE_CHANGED' ||
    value === 'OPERATOR_REVOKED';
}

function frozenBlocker(
  code: CappedInitialLiquidityStage0RunReadinessStoreBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0RunReadinessStoreBlocker {
  return Object.freeze({ code, message });
}

function blocked(
  ...blockers: readonly CappedInitialLiquidityStage0RunReadinessStoreBlocker[]
): CappedInitialLiquidityStage0RunReadinessStoreResult {
  return Object.freeze({
    status: 'BLOCKED',
    record: null,
    inspection: null,
    blockers: Object.freeze([...blockers]),
  });
}

function succeeded(
  status: Exclude<CappedInitialLiquidityStage0RunReadinessStoreResult['status'], 'BLOCKED'>,
  record: CappedInitialLiquidityStage0RunReadinessRecord,
  inspection: CappedInitialLiquidityStage0RunReadinessInspectionReport,
  blockers: readonly CappedInitialLiquidityStage0RunReadinessStoreBlocker[] = [],
): CappedInitialLiquidityStage0RunReadinessStoreResult {
  return Object.freeze({
    status,
    record,
    inspection,
    blockers: Object.freeze([...blockers]),
  });
}

function contextFrom(value: unknown): RunReadinessContext | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, ['projectWalletId', 'tenantId', 'runId'])) return null;
  if (!validIdentifier(value.projectWalletId) || !validIdentifier(value.tenantId) || !validRunId(value.runId)) {
    return null;
  }
  return Object.freeze({
    projectWalletId: value.projectWalletId,
    tenantId: value.tenantId,
    runId: value.runId,
  });
}

function trustedAssessmentFrom(value: unknown): TrustedAssessment | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'projectWalletId',
    'tenantId',
    'runId',
    'assessmentDigest',
    'assessedAtUnixMs',
  ])) {
    return null;
  }
  const context = contextFrom({
    projectWalletId: value.projectWalletId,
    tenantId: value.tenantId,
    runId: value.runId,
  });
  if (context === null || !validDigest(value.assessmentDigest) || !validNonNegativeBigint(value.assessedAtUnixMs)) {
    return null;
  }
  return Object.freeze({
    ...context,
    assessmentDigest: value.assessmentDigest,
    assessedAtUnixMs: value.assessedAtUnixMs,
  });
}

function revocationInputFrom(
  value: unknown,
): Readonly<{
  context: RunReadinessContext;
  revocationCode: CappedInitialLiquidityStage0RunReadinessRevocationCode;
}> | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'projectWalletId',
    'tenantId',
    'runId',
    'revocationCode',
  ])) {
    return null;
  }
  const context = contextFrom({
    projectWalletId: value.projectWalletId,
    tenantId: value.tenantId,
    runId: value.runId,
  });
  if (context === null || !validRevocationCode(value.revocationCode)) return null;
  return Object.freeze({ context, revocationCode: value.revocationCode });
}

function domainBlockers(
  blockers: readonly CappedInitialLiquidityStage0RunReadinessBlocker[],
): readonly CappedInitialLiquidityStage0RunReadinessStoreBlocker[] {
  return blockers.map((blocker) => frozenBlocker(blocker.code, blocker.message));
}

function unixMilliseconds(value: unknown): bigint | null {
  if (!(value instanceof Date)) return null;
  const milliseconds = value.getTime();
  return Number.isSafeInteger(milliseconds) && milliseconds >= 0 ? BigInt(milliseconds) : null;
}

function timestampFromUnixMilliseconds(value: bigint): Date | null {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const timestamp = new Date(Number(value));
  return Number.isNaN(timestamp.getTime()) ? null : timestamp;
}

function stateFromDatabase(value: unknown): CappedInitialLiquidityStage0RunReadinessState | null {
  return value === 'READY' || value === 'REVOKED' || value === 'EXPIRED' ? value : null;
}

function revocationCodeFromDatabase(
  value: unknown,
): CappedInitialLiquidityStage0RunReadinessRevocationCode | null | undefined {
  if (value === null) return null;
  return validRevocationCode(value) ? value : undefined;
}

function opaqueReadinessIdentifier(): string {
  return `stage0_readiness_${randomBytes(24).toString('base64url')}`;
}

async function databaseNow(transaction: TransactionClient): Promise<Date> {
  const rows = await transaction.$queryRaw<DatabaseClockRow[]>`
    SELECT clock_timestamp()::timestamp(3) AS "now"
  `;
  const now = rows[0]?.now;
  if (!(now instanceof Date) || !Number.isSafeInteger(now.getTime()) || now.getTime() < 0) {
    throw new Error('database did not return a safe millisecond timestamp');
  }
  return now;
}

async function selectOwnedActiveWallet(
  transaction: TransactionClient,
  context: Pick<RunReadinessContext, 'projectWalletId' | 'tenantId'>,
): Promise<OwnedWalletRow | null> {
  const rows = await transaction.$queryRaw<OwnedWalletRow[]>`
    SELECT
      wallet."id" AS "projectWalletId",
      wallet."tenantId" AS "tenantId",
      wallet."publicKey" AS "projectWalletAddress"
    FROM "ProjectWallet" AS wallet
    INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
    WHERE wallet."id" = ${context.projectWalletId}
      AND wallet."tenantId" = ${context.tenantId}
      AND tenant."status" = 'ACTIVE'
    FOR KEY SHARE OF wallet
  `;
  return rows.length === 1 ? rows[0] ?? null : null;
}

async function selectRunReadiness(
  transaction: TransactionClient,
  context: RunReadinessContext,
): Promise<RunReadinessDatabaseRow | null> {
  const rows = await transaction.$queryRaw<RunReadinessDatabaseRow[]>`
    SELECT
      readiness."readinessId",
      readiness."schemaVersion",
      readiness."projectWalletId",
      readiness."tenantId",
      readiness."assessmentDigest",
      readiness."evidenceCanonicalJson",
      readiness."evidenceDigest",
      readiness."runId",
      readiness."projectWalletAddress",
      readiness."assessedAt",
      readiness."issuedAt",
      readiness."expiresAt",
      readiness."state",
      readiness."revision",
      readiness."stateChangedAt",
      readiness."revocationCode"
    FROM "CappedDevnetStage0RunReadiness" AS readiness
    INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = readiness."projectWalletId"
    INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
    WHERE readiness."projectWalletId" = ${context.projectWalletId}
      AND readiness."tenantId" = ${context.tenantId}
      AND readiness."runId" = ${context.runId}
      AND wallet."tenantId" = readiness."tenantId"
      AND wallet."publicKey" = readiness."projectWalletAddress"
      AND tenant."status" = 'ACTIVE'
  `;
  return rows.length === 1 ? rows[0] ?? null : null;
}

function persistenceMatchesDatabaseRow(
  persistence: CappedInitialLiquidityStage0RunReadinessPersistenceRecord,
  row: RunReadinessDatabaseRow,
): boolean {
  const assessedAtUnixMs = unixMilliseconds(row.assessedAt);
  const issuedAtUnixMs = unixMilliseconds(row.issuedAt);
  const expiresAtUnixMs = unixMilliseconds(row.expiresAt);
  const stateChangedAtUnixMs = unixMilliseconds(row.stateChangedAt);
  return row.schemaVersion === persistence.schemaVersion &&
    row.readinessId === persistence.readinessId &&
    row.projectWalletId === persistence.projectWalletId &&
    row.tenantId === persistence.tenantId &&
    row.assessmentDigest === persistence.assessmentDigest &&
    row.evidenceCanonicalJson === persistence.evidenceCanonicalJson &&
    row.evidenceDigest === persistence.evidenceDigest &&
    row.runId === persistence.runId &&
    row.projectWalletAddress === persistence.projectWalletAddress &&
    assessedAtUnixMs === persistence.assessedAtUnixMs &&
    issuedAtUnixMs === persistence.issuedAtUnixMs &&
    expiresAtUnixMs === persistence.expiresAtUnixMs &&
    row.state === persistence.state &&
    row.revision === persistence.revision &&
    stateChangedAtUnixMs === persistence.stateChangedAtUnixMs &&
    row.revocationCode === persistence.revocationCode;
}

/**
 * Recreate the pure receipt from all persisted scalar fields and verify the
 * canonical evidence JSON/digest before returning it to any server caller.
 */
function recordFromDatabaseRow(
  row: RunReadinessDatabaseRow,
): CappedInitialLiquidityStage0RunReadinessRecord | null {
  if (
    row.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION ||
    !validIdentifier(row.readinessId) ||
    !validIdentifier(row.projectWalletId) ||
    !validIdentifier(row.tenantId) ||
    !validDigest(row.assessmentDigest) ||
    typeof row.evidenceCanonicalJson !== 'string' ||
    !validDigest(row.evidenceDigest) ||
    !validRunId(row.runId) ||
    typeof row.projectWalletAddress !== 'string' ||
    typeof row.revision !== 'bigint'
  ) {
    return null;
  }
  const assessedAtUnixMs = unixMilliseconds(row.assessedAt);
  const issuedAtUnixMs = unixMilliseconds(row.issuedAt);
  const expiresAtUnixMs = unixMilliseconds(row.expiresAt);
  const stateChangedAtUnixMs = unixMilliseconds(row.stateChangedAt);
  const state = stateFromDatabase(row.state);
  const revocationCode = revocationCodeFromDatabase(row.revocationCode);
  if (
    assessedAtUnixMs === null ||
    issuedAtUnixMs === null ||
    expiresAtUnixMs === null ||
    stateChangedAtUnixMs === null ||
    state === null ||
    revocationCode === undefined
  ) {
    return null;
  }

  const evidence: CappedInitialLiquidityStage0RunReadinessEvidence = {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
    kind: 'CAPPED_DEVNET_STAGE0_DURABLE_RUN_READINESS',
    readinessId: row.readinessId,
    tenantId: row.tenantId,
    projectWalletId: row.projectWalletId,
    projectWalletAddress: row.projectWalletAddress,
    runId: row.runId,
    freshAtAssessment: true,
    cleanAtAssessment: true,
    assessmentDigest: row.assessmentDigest,
    assessedAtUnixMs,
    issuedAtUnixMs,
    expiresAtUnixMs,
  };
  const issued = issueCappedInitialLiquidityStage0RunReadiness({ evidence, nowUnixMs: issuedAtUnixMs });
  if (issued.status !== 'READY' || issued.record === null || issued.record.evidenceDigest !== row.evidenceDigest) {
    return null;
  }
  const record: CappedInitialLiquidityStage0RunReadinessRecord = Object.freeze({
    ...issued.record,
    state,
    revision: row.revision,
    stateChangedAtUnixMs,
    revocationCode,
  });
  const persistence = persistenceForCappedInitialLiquidityStage0RunReadiness(record);
  return persistence === null || !persistenceMatchesDatabaseRow(persistence, row) ? null : record;
}

function bindingForRecord(
  record: CappedInitialLiquidityStage0RunReadinessRecord,
): CappedInitialLiquidityStage0RunReadinessBinding | null {
  return bindingForCappedInitialLiquidityStage0RunReadinessEvidence(record.evidence);
}

async function compareAndSwapRunReadiness(
  transaction: TransactionClient,
  context: RunReadinessContext,
  atomicWrite: CappedInitialLiquidityStage0RunReadinessAtomicWrite,
  clockRequirement: 'UNEXPIRED' | 'EXPIRED',
): Promise<number> {
  const next = atomicWrite.nextRecord;
  const stateChangedAt = timestampFromUnixMilliseconds(next.stateChangedAtUnixMs);
  if (stateChangedAt === null) return 0;
  return transaction.$executeRaw`
    UPDATE "CappedDevnetStage0RunReadiness" AS readiness
    SET
      "state" = ${next.state},
      "revision" = ${next.revision},
      "stateChangedAt" = ${stateChangedAt},
      "revocationCode" = ${next.revocationCode}
    WHERE readiness."readinessId" = ${atomicWrite.readinessId}
      AND readiness."projectWalletId" = ${context.projectWalletId}
      AND readiness."tenantId" = ${context.tenantId}
      AND readiness."runId" = ${context.runId}
      AND readiness."state" = ${atomicWrite.expectedState}
      AND readiness."revision" = ${atomicWrite.expectedRevision}
      AND readiness."stateChangedAt" = readiness."issuedAt"
      AND readiness."evidenceDigest" = ${atomicWrite.evidenceDigest}
      AND readiness."projectWalletAddress" = ${next.evidence.projectWalletAddress}
      AND (${clockRequirement} <> 'UNEXPIRED' OR readiness."expiresAt" > clock_timestamp()::timestamp(3))
      AND (${clockRequirement} <> 'EXPIRED' OR readiness."expiresAt" <= clock_timestamp()::timestamp(3))
      AND EXISTS (
        SELECT 1
        FROM "ProjectWallet" AS wallet
        INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
        WHERE wallet."id" = readiness."projectWalletId"
          AND wallet."tenantId" = readiness."tenantId"
          AND wallet."publicKey" = readiness."projectWalletAddress"
          AND tenant."status" = 'ACTIVE'
      )
  `;
}

class PrismaCappedInitialLiquidityStage0RunReadinessStore {
  constructor(private readonly prisma: PrismaClient) {}

  async issueTrusted(
    assessment: TrustedAssessment,
  ): Promise<CappedInitialLiquidityStage0RunReadinessStoreResult> {
    return this.prisma.$transaction(async (transaction) => {
      const wallet = await selectOwnedActiveWallet(transaction, assessment);
      if (wallet === null) {
        return blocked(frozenBlocker(
          'RUN_READINESS_NOT_FOUND_OR_NOT_ISSUABLE',
          'No active tenant-owned project wallet is available for this run-readiness receipt.',
        ));
      }
      // Sample actual database wall time only after the ownership lock. A
      // blocked lock acquisition cannot make an old assessment appear fresh.
      const now = await databaseNow(transaction);
      const nowUnixMs = unixMilliseconds(now);
      if (nowUnixMs === null) throw new Error('database returned an invalid run-readiness clock');
      const expiresAtUnixMs = nowUnixMs + CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_TTL_MS;
      const evidence: CappedInitialLiquidityStage0RunReadinessEvidence = {
        schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
        kind: 'CAPPED_DEVNET_STAGE0_DURABLE_RUN_READINESS',
        readinessId: opaqueReadinessIdentifier(),
        tenantId: assessment.tenantId,
        projectWalletId: assessment.projectWalletId,
        projectWalletAddress: wallet.projectWalletAddress,
        runId: assessment.runId,
        freshAtAssessment: true,
        cleanAtAssessment: true,
        assessmentDigest: assessment.assessmentDigest,
        assessedAtUnixMs: assessment.assessedAtUnixMs,
        issuedAtUnixMs: nowUnixMs,
        expiresAtUnixMs,
      };
      const issued = issueCappedInitialLiquidityStage0RunReadiness({ evidence, nowUnixMs });
      if (issued.status !== 'READY' || issued.record === null) {
        return blocked(...domainBlockers(issued.blockers));
      }
      const persistence = persistenceForCappedInitialLiquidityStage0RunReadiness(issued.record);
      const issuedAt = timestampFromUnixMilliseconds(nowUnixMs);
      const expiresAt = timestampFromUnixMilliseconds(expiresAtUnixMs);
      const assessedAt = timestampFromUnixMilliseconds(assessment.assessedAtUnixMs);
      if (persistence === null || issuedAt === null || expiresAt === null || assessedAt === null) {
        return blocked(frozenBlocker(
          'RUN_READINESS_RECORD_INVALID',
          'The server-owned run-readiness receipt could not form a persistable canonical record.',
        ));
      }

      const rows = await transaction.$queryRaw<RunReadinessDatabaseRow[]>`
        INSERT INTO "CappedDevnetStage0RunReadiness" (
          "readinessId", "schemaVersion", "projectWalletId", "tenantId", "assessmentDigest",
          "evidenceCanonicalJson", "evidenceDigest", "runId", "projectWalletAddress",
          "assessedAt", "issuedAt", "expiresAt", "state", "revision", "stateChangedAt", "revocationCode"
        )
        SELECT
          ${persistence.readinessId},
          ${persistence.schemaVersion},
          wallet."id",
          ${persistence.tenantId},
          ${persistence.assessmentDigest},
          ${persistence.evidenceCanonicalJson},
          ${persistence.evidenceDigest},
          ${persistence.runId},
          ${persistence.projectWalletAddress},
          ${assessedAt},
          ${issuedAt},
          ${expiresAt},
          'READY',
          0,
          ${issuedAt},
          NULL
        FROM "ProjectWallet" AS wallet
        INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
        WHERE wallet."id" = ${assessment.projectWalletId}
          AND wallet."tenantId" = ${assessment.tenantId}
          AND wallet."publicKey" = ${persistence.projectWalletAddress}
          AND tenant."status" = 'ACTIVE'
          AND ${issuedAt} >= clock_timestamp()::timestamp(3) - INTERVAL '1 second'
          AND ${issuedAt} <= clock_timestamp()::timestamp(3) + INTERVAL '1 second'
          AND ${expiresAt} > clock_timestamp()::timestamp(3)
        ON CONFLICT DO NOTHING
        RETURNING
          "readinessId", "schemaVersion", "projectWalletId", "tenantId", "assessmentDigest",
          "evidenceCanonicalJson", "evidenceDigest", "runId", "projectWalletAddress",
          "assessedAt", "issuedAt", "expiresAt", "state", "revision", "stateChangedAt", "revocationCode"
      `;
      const record = rows.length === 1 && rows[0] !== undefined ? recordFromDatabaseRow(rows[0]) : null;
      if (record === null) {
        return blocked(frozenBlocker(
          'RUN_READINESS_NOT_FOUND_OR_NOT_ISSUABLE',
          'The database rejected this receipt, its assessment was not fresh, or this wallet/run already has durable evidence.',
        ));
      }
      const binding = bindingForRecord(record);
      const inspection = binding === null
        ? null
        : inspectCappedInitialLiquidityStage0RunReadiness({ record, expected: binding, nowUnixMs });
      return inspection === null
        ? blocked(frozenBlocker('RUN_READINESS_RECORD_INVALID', 'The issued receipt could not form an exact immutable binding.'))
        : succeeded('ISSUED', record, inspection);
    });
  }

  async get(
    context: RunReadinessContext,
  ): Promise<CappedInitialLiquidityStage0RunReadinessStoreResult> {
    return this.prisma.$transaction(async (transaction) => {
      const row = await selectRunReadiness(transaction, context);
      const record = row === null ? null : recordFromDatabaseRow(row);
      const binding = record === null ? null : bindingForRecord(record);
      if (record === null || binding === null) {
        return blocked(frozenBlocker(
          row === null ? 'RUN_READINESS_NOT_FOUND_OR_NOT_ISSUABLE' : 'RUN_READINESS_RECORD_INVALID',
          row === null
            ? 'No tenant-owned Stage 0 run-readiness receipt exists for this wallet and run.'
            : 'The durable Stage 0 run-readiness receipt failed immutable integrity verification.',
        ));
      }
      const now = await databaseNow(transaction);
      const nowUnixMs = unixMilliseconds(now);
      if (nowUnixMs === null) throw new Error('database returned an invalid run-readiness clock');
      const inspection = inspectCappedInitialLiquidityStage0RunReadiness({
        record,
        expected: binding,
        nowUnixMs,
      });
      return inspection.status === 'BLOCKED'
        ? blocked(...domainBlockers(inspection.blockers))
        : succeeded('FOUND', record, inspection);
    });
  }

  async transition(
    context: RunReadinessContext,
    kind: 'REVOKE' | 'EXPIRE',
    revocationCode: CappedInitialLiquidityStage0RunReadinessRevocationCode | null,
  ): Promise<CappedInitialLiquidityStage0RunReadinessStoreResult> {
    return this.prisma.$transaction(async (transaction) => {
      const row = await selectRunReadiness(transaction, context);
      const record = row === null ? null : recordFromDatabaseRow(row);
      const binding = record === null ? null : bindingForRecord(record);
      if (record === null || binding === null) {
        return blocked(frozenBlocker(
          row === null ? 'RUN_READINESS_NOT_FOUND_OR_NOT_ISSUABLE' : 'RUN_READINESS_RECORD_INVALID',
          row === null
            ? 'No tenant-owned Stage 0 run-readiness receipt exists for this wallet and run.'
            : 'The durable Stage 0 run-readiness receipt failed immutable integrity verification.',
        ));
      }
      const now = await databaseNow(transaction);
      const nowUnixMs = unixMilliseconds(now);
      if (nowUnixMs === null) throw new Error('database returned an invalid run-readiness clock');
      const transition = kind === 'REVOKE'
        ? revokeCappedInitialLiquidityStage0RunReadiness({
          record,
          expected: binding,
          nowUnixMs,
          revocationCode: revocationCode ?? 'OPERATOR_REVOKED',
        })
        : expireCappedInitialLiquidityStage0RunReadiness({ record, expected: binding, nowUnixMs });
      if (transition.status === 'BLOCKED') {
        return blocked(...domainBlockers(transition.blockers));
      }
      if (transition.status === 'ALREADY_TERMINAL') {
        const inspection = inspectCappedInitialLiquidityStage0RunReadiness({
          record,
          expected: binding,
          nowUnixMs,
        });
        return inspection.status === 'BLOCKED'
          ? blocked(...domainBlockers(inspection.blockers))
          : succeeded('TERMINAL_RECORDED', record, inspection);
      }
      if (transition.atomicWrite === null || transition.outcome === null) {
        return blocked(frozenBlocker(
          'RUN_READINESS_RECORD_INVALID',
          'The pure run-readiness transition did not produce a durable terminal write.',
        ));
      }
      const changed = await compareAndSwapRunReadiness(
        transaction,
        context,
        transition.atomicWrite,
        transition.outcome === 'EXPIRED' ? 'EXPIRED' : 'UNEXPIRED',
      );
      if (changed !== 1) {
        return blocked(frozenBlocker(
          'RUN_READINESS_TRANSITION_RACE_LOST',
          'The run-readiness receipt changed or crossed its database-clock expiry before terminalization.',
        ));
      }
      const next = transition.atomicWrite.nextRecord;
      const nextBinding = bindingForRecord(next);
      // The next record is terminal. Construct its report through the same
      // pure gate instead of inventing a terminal response in the store.
      const terminalInspection = nextBinding === null
        ? null
        : inspectCappedInitialLiquidityStage0RunReadiness({
          record: next,
          expected: nextBinding,
          nowUnixMs,
        });
      return terminalInspection === null || terminalInspection.status === 'BLOCKED'
        ? blocked(frozenBlocker('RUN_READINESS_RECORD_INVALID', 'The terminal receipt could not form a verified pure inspection.'))
        : succeeded('TERMINAL_RECORDED', next, terminalInspection);
    });
  }
}

function persistenceFailure(): CappedInitialLiquidityStage0RunReadinessStoreResult {
  return blocked(frozenBlocker(
    'RUN_READINESS_PERSISTENCE_FAILED',
    'The durable run-readiness operation failed closed; no receipt may be relied upon.',
  ));
}

/**
 * Create the isolated server-only persistence capability. It is intentionally
 * not exported through a service or bot facade, and none of its methods can
 * sign, construct, or submit a transaction.
 */
export function createPrismaCappedInitialLiquidityStage0RunReadinessService(
  prisma: PrismaClient,
): CappedInitialLiquidityStage0RunReadinessService {
  const store = new PrismaCappedInitialLiquidityStage0RunReadinessStore(prisma);
  return Object.freeze({
    async issueTrustedRunReadiness(input) {
      const assessment = trustedAssessmentFrom(input);
      if (assessment === null) {
        return blocked(frozenBlocker(
          'RUN_READINESS_ASSESSMENT_INVALID',
          'Trusted issuance requires only a canonical tenant, wallet, run, assessment digest, and assessment timestamp.',
        ));
      }
      try {
        return await store.issueTrusted(assessment);
      } catch {
        return persistenceFailure();
      }
    },
    async getRunReadiness(input) {
      const context = contextFrom(input);
      if (context === null) {
        return blocked(frozenBlocker(
          'RUN_READINESS_CONTEXT_INVALID',
          'Run-readiness lookup requires exactly a canonical tenant, project wallet, and run.',
        ));
      }
      try {
        return await store.get(context);
      } catch {
        return persistenceFailure();
      }
    },
    async revokeRunReadiness(input) {
      const parsed = revocationInputFrom(input);
      if (parsed === null) {
        return blocked(frozenBlocker(
          'RUN_READINESS_CONTEXT_INVALID',
          'Run-readiness revocation requires exactly a canonical tenant, project wallet, run, and fixed revocation code.',
        ));
      }
      try {
        return await store.transition(parsed.context, 'REVOKE', parsed.revocationCode);
      } catch {
        return persistenceFailure();
      }
    },
    async expireRunReadiness(input) {
      const context = contextFrom(input);
      if (context === null) {
        return blocked(frozenBlocker(
          'RUN_READINESS_CONTEXT_INVALID',
          'Run-readiness expiry requires exactly a canonical tenant, project wallet, and run.',
        ));
      }
      try {
        return await store.transition(context, 'EXPIRE', null);
      } catch {
        return persistenceFailure();
      }
    },
  });
}
