/**
 * Prisma persistence boundary for the narrowly scoped capped-Devnet Stage 0
 * approval state machine. It deliberately imports no custody adapter, Solana
 * connection, signer, filesystem, transaction sender, or RPC capability.
 *
 * The exported issue/claim path rebuilds the reviewed unsigned message before
 * it can use an approval. Terminal cleanup instead derives every bound value
 * from the already claimed durable row, so changing facts cannot strand a
 * safely claimed approval. Callers can never supply a payload, digest, debit
 * cap, expiry, or consumption identifier.
 */

import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { TransactionClient } from '../generated/prisma/internal/prismaNamespace.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  claimCappedInitialLiquidityStage0Approval,
  consumeCappedInitialLiquidityStage0Approval,
  digestCappedInitialLiquidityStage0ApprovalPayload,
  failCappedInitialLiquidityStage0Approval,
  issueCappedInitialLiquidityStage0Approval,
  type CappedInitialLiquidityStage0ApprovalBlocker,
  type CappedInitialLiquidityStage0ApprovalFailureCode,
  type CappedInitialLiquidityStage0ApprovalRecord,
  type CappedInitialLiquidityStage0ApprovalState,
} from './cappedInitialLiquidityStage0ApprovalState.js';
import {
  approvalFromCappedInitialLiquidityStage0ReviewedScope,
  prepareCappedInitialLiquidityStage0Approval,
  type CappedInitialLiquidityStage0ApprovalPreparationInput,
  type CappedInitialLiquidityStage0ReviewedApprovalScope,
} from './cappedInitialLiquidityStage0ApprovalPreparation.js';

/** A fixed server policy; callers cannot extend an approval's lifetime. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_TTL_MS = 5n * 60n * 1_000n;

type ApprovalDatabaseRow = {
  approvalId: string;
  schemaVersion: number;
  projectWalletId: string;
  approvedByTenantId: string;
  approvalDigest: string;
  runId: string;
  projectWalletAddress: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
  expiresAt: Date;
  state: string;
  revision: bigint;
  issuedAt: Date;
  stateChangedAt: Date;
  consumptionId: string | null;
  failureCode: string | null;
};

type DatabaseClockRow = { now: Date };

export type CappedInitialLiquidityStage0ApprovalStoreBlocker = Readonly<{
  code:
    | CappedInitialLiquidityStage0ApprovalBlocker['code']
    | 'APPROVAL_CONTEXT_INVALID'
    | 'APPROVAL_RECORD_INVALID'
    | 'APPROVAL_NOT_FOUND_OR_NOT_ISSUABLE'
    | 'APPROVAL_CLAIM_RACE_LOST'
    | 'REVIEWED_APPROVAL_PREPARATION_BLOCKED'
    | 'REVIEWED_APPROVAL_SCOPE_MISMATCH'
    | 'APPROVAL_PERSISTENCE_FAILED';
  message: string;
}>;

export type CappedInitialLiquidityStage0ApprovalStoreResult = Readonly<{
  status: 'ISSUED' | 'CLAIMED' | 'TERMINAL_RECORDED' | 'BLOCKED';
  record: CappedInitialLiquidityStage0ApprovalRecord | null;
  blockers: readonly CappedInitialLiquidityStage0ApprovalStoreBlocker[];
}>;

/**
 * This is the only caller-provided data for an approval decision. The service
 * recomputes the review and exact unsigned message from it; it never accepts
 * a precomputed binding, approval payload, expiry, or debit cap.
 */
export type CappedInitialLiquidityStage0ReviewedApprovalInput = Readonly<{
  projectWalletId: string;
  approvedByTenantId: string;
} & CappedInitialLiquidityStage0ApprovalPreparationInput>;

export type CappedInitialLiquidityStage0ReviewedApprovalByIdInput =
  CappedInitialLiquidityStage0ReviewedApprovalInput & Readonly<{
    approvalId: string;
  }>;

/** Only actor context and an existing approval ID are accepted for cleanup. */
export type CappedInitialLiquidityStage0ClaimedApprovalInput = Readonly<{
  projectWalletId: string;
  approvedByTenantId: string;
  approvalId: string;
}>;

export type CappedInitialLiquidityStage0ClaimedApprovalFailureInput =
  CappedInitialLiquidityStage0ClaimedApprovalInput & Readonly<{
    failureCode: CappedInitialLiquidityStage0ApprovalFailureCode;
  }>;

/**
 * A deliberately narrow capability. There is no public raw issue/claim API:
 * issue/claim derives the exact reviewed scope itself. Terminal cleanup uses
 * only the immutable scope and store-owned consumption ID recovered from the
 * claimed row, and this module has no method that can sign, construct an
 * execution request, or submit anything.
 */
export type CappedInitialLiquidityStage0ApprovalService = Readonly<{
  issueReviewed(
    input: CappedInitialLiquidityStage0ReviewedApprovalInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ApprovalStoreResult>;
  claimReviewed(
    input: CappedInitialLiquidityStage0ReviewedApprovalByIdInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ApprovalStoreResult>;
  consumeClaimed(
    input: CappedInitialLiquidityStage0ClaimedApprovalInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ApprovalStoreResult>;
  failClaimed(
    input: CappedInitialLiquidityStage0ClaimedApprovalFailureInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ApprovalStoreResult>;
}>;

type ApprovalActorContext = {
  approvalId: string;
  projectWalletId: string;
  approvedByTenantId: string;
};

type ReviewedContext = {
  projectWalletId: string;
  approvedByTenantId: string;
};

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;

function frozenBlocker(
  code: CappedInitialLiquidityStage0ApprovalStoreBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0ApprovalStoreBlocker {
  return Object.freeze({ code, message });
}

function blocked(
  ...blockers: readonly CappedInitialLiquidityStage0ApprovalStoreBlocker[]
): CappedInitialLiquidityStage0ApprovalStoreResult {
  return Object.freeze({ status: 'BLOCKED', record: null, blockers: Object.freeze([...blockers]) });
}

function succeeded(
  status: Exclude<CappedInitialLiquidityStage0ApprovalStoreResult['status'], 'BLOCKED'>,
  record: CappedInitialLiquidityStage0ApprovalRecord,
  blockers: readonly CappedInitialLiquidityStage0ApprovalStoreBlocker[] = [],
): CappedInitialLiquidityStage0ApprovalStoreResult {
  return Object.freeze({ status, record, blockers: Object.freeze([...blockers]) });
}

function contextFrom(value: unknown): ReviewedContext | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.projectWalletId !== 'string' ||
    candidate.projectWalletId.trim().length === 0 ||
    typeof candidate.approvedByTenantId !== 'string' ||
    candidate.approvedByTenantId.trim().length === 0
  ) {
    return null;
  }
  return {
    projectWalletId: candidate.projectWalletId,
    approvedByTenantId: candidate.approvedByTenantId,
  };
}

function validApprovalId(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER_PATTERN.test(value);
}

function approvalIdFrom(value: unknown): string | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const approvalId = (value as Record<string, unknown>).approvalId;
  return validApprovalId(approvalId) ? approvalId : null;
}

function actorContextFrom(value: unknown): ApprovalActorContext | null {
  const context = contextFrom(value);
  const approvalId = approvalIdFrom(value);
  return context === null || approvalId === null
    ? null
    : { ...context, approvalId };
}

function failureCodeFromInput(value: unknown): CappedInitialLiquidityStage0ApprovalFailureCode | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const failureCode = (value as Record<string, unknown>).failureCode;
  return failureCode === 'SIGNER_UNAVAILABLE' ||
    failureCode === 'SIGNER_REJECTED' ||
    failureCode === 'SIGNATURE_REJECTED' ||
    failureCode === 'APPROVAL_EXPIRED' ||
    failureCode === 'WORKER_ABORTED_OR_UNKNOWN'
    ? failureCode
    : null;
}

function unixMilliseconds(date: unknown): bigint | null {
  if (!(date instanceof Date)) return null;
  const milliseconds = date.getTime();
  return Number.isSafeInteger(milliseconds) && milliseconds >= 0 ? BigInt(milliseconds) : null;
}

function timestampFromUnixMilliseconds(value: bigint): Date | null {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const timestamp = new Date(Number(value));
  return Number.isNaN(timestamp.getTime()) ? null : timestamp;
}

function stateFromDatabase(value: string): CappedInitialLiquidityStage0ApprovalState | null {
  return value === 'PENDING' || value === 'CONSUMING' || value === 'CONSUMED' || value === 'FAILED'
    ? value
    : null;
}

function failureCodeFromDatabase(
  value: string | null,
): CappedInitialLiquidityStage0ApprovalFailureCode | null | undefined {
  if (value === null) return null;
  return value === 'SIGNER_UNAVAILABLE' ||
    value === 'SIGNER_REJECTED' ||
    value === 'SIGNATURE_REJECTED' ||
    value === 'APPROVAL_EXPIRED' ||
    value === 'WORKER_ABORTED_OR_UNKNOWN'
    ? value
    : undefined;
}

/**
 * Rehydrate the persisted scalar columns into the pure domain representation.
 * The pure domain functions parse this value again before every transition;
 * this helper only creates a candidate and refuses malformed database data.
 */
function recordFromDatabaseRow(row: ApprovalDatabaseRow): CappedInitialLiquidityStage0ApprovalRecord | null {
  if (
    row.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION ||
    typeof row.approvalId !== 'string' ||
    typeof row.projectWalletId !== 'string' ||
    typeof row.approvedByTenantId !== 'string' ||
    typeof row.approvalDigest !== 'string' ||
    typeof row.runId !== 'string' ||
    typeof row.projectWalletAddress !== 'string' ||
    typeof row.reviewDigest !== 'string' ||
    typeof row.messageSha256 !== 'string' ||
    typeof row.maxStage0DebitLamports !== 'bigint' ||
    typeof row.revision !== 'bigint' ||
    (row.consumptionId !== null && typeof row.consumptionId !== 'string') ||
    (row.failureCode !== null && typeof row.failureCode !== 'string')
  ) {
    return null;
  }
  const expiresAtUnixMs = unixMilliseconds(row.expiresAt);
  const issuedAtUnixMs = unixMilliseconds(row.issuedAt);
  const stateChangedAtUnixMs = unixMilliseconds(row.stateChangedAt);
  const state = stateFromDatabase(row.state);
  const failureCode = failureCodeFromDatabase(row.failureCode);
  if (
    expiresAtUnixMs === null ||
    issuedAtUnixMs === null ||
    stateChangedAtUnixMs === null ||
    state === null ||
    failureCode === undefined
  ) {
    return null;
  }

  const approval = approvalFromCappedInitialLiquidityStage0ReviewedScope(
    {
      runId: row.runId,
      projectWalletAddress: row.projectWalletAddress,
      reviewDigest: row.reviewDigest,
      messageSha256: row.messageSha256,
      maxStage0DebitLamports: row.maxStage0DebitLamports,
    },
    row.approvalId,
    expiresAtUnixMs,
  );
  if (approval === null || digestCappedInitialLiquidityStage0ApprovalPayload(approval) !== row.approvalDigest) {
    return null;
  }

  const issued = issueCappedInitialLiquidityStage0Approval({ approval, nowUnixMs: issuedAtUnixMs });
  if (issued.status !== 'ISSUED' || issued.record === null) return null;
  return {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: issued.record.kind,
    approval,
    approvalDigest: row.approvalDigest,
    state,
    revision: row.revision,
    issuedAtUnixMs,
    stateChangedAtUnixMs,
    consumptionId: row.consumptionId,
    failureCode,
  };
}

function scopeMatchesRecord(
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope,
  record: CappedInitialLiquidityStage0ApprovalRecord,
): boolean {
  return record.approval.runId === scope.runId &&
    record.approval.projectWalletAddress === scope.projectWalletAddress &&
    record.approval.reviewDigest === scope.reviewDigest &&
    record.approval.messageSha256 === scope.messageSha256 &&
    record.approval.maxStage0DebitLamports === scope.maxStage0DebitLamports;
}

function expectedFromRecord(record: CappedInitialLiquidityStage0ApprovalRecord) {
  return Object.freeze({
    approvalId: record.approval.approvalId,
    runId: record.approval.runId,
    projectWalletAddress: record.approval.projectWalletAddress,
    reviewDigest: record.approval.reviewDigest,
    messageSha256: record.approval.messageSha256,
    maxStage0DebitLamports: record.approval.maxStage0DebitLamports,
    expiresAtUnixMs: record.approval.expiresAtUnixMs,
  });
}

function opaqueIdentifier(prefix: 'approval' | 'consumption'): string {
  // Node's cryptographic random source, never a caller-provided identifier.
  return `${prefix}_${randomBytes(24).toString('base64url')}`;
}

async function databaseNow(transaction: TransactionClient): Promise<Date> {
  const rows = await transaction.$queryRaw<DatabaseClockRow[]>`
    SELECT CURRENT_TIMESTAMP AS "now"
  `;
  const value = rows[0]?.now;
  if (!(value instanceof Date) || !Number.isSafeInteger(value.getTime()) || value.getTime() < 0) {
    throw new Error('database did not return a safe UTC timestamp');
  }
  return value;
}

async function selectApproval(
  transaction: TransactionClient,
  context: ApprovalActorContext,
  requireActiveTenant: boolean,
): Promise<ApprovalDatabaseRow | null> {
  const rows = await transaction.$queryRaw<ApprovalDatabaseRow[]>`
    SELECT
      approval."approvalId",
      approval."schemaVersion",
      approval."projectWalletId",
      approval."approvedByTenantId",
      approval."approvalDigest",
      approval."runId",
      approval."projectWalletAddress",
      approval."reviewDigest",
      approval."messageSha256",
      approval."maxStage0DebitLamports",
      approval."expiresAt",
      approval."state",
      approval."revision",
      approval."issuedAt",
      approval."stateChangedAt",
      approval."consumptionId",
      approval."failureCode"
    FROM "CappedDevnetStage0Approval" AS approval
    INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = approval."projectWalletId"
    INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
    WHERE approval."approvalId" = ${context.approvalId}
      AND approval."projectWalletId" = ${context.projectWalletId}
      AND approval."approvedByTenantId" = ${context.approvedByTenantId}
      AND wallet."tenantId" = approval."approvedByTenantId"
      AND wallet."publicKey" = approval."projectWalletAddress"
      AND (${requireActiveTenant} = FALSE OR tenant."status" = 'ACTIVE')
  `;
  return rows.length === 1 ? rows[0] ?? null : null;
}

async function compareAndSwapApproval(
  transaction: TransactionClient,
  context: ApprovalActorContext,
  record: CappedInitialLiquidityStage0ApprovalRecord,
  expectedState: CappedInitialLiquidityStage0ApprovalState,
  expectedRevision: bigint,
  requireUnexpired: boolean,
  requireActiveTenant: boolean,
): Promise<number> {
  const scope = record.approval;
  const nextStateChangedAt = timestampFromUnixMilliseconds(record.stateChangedAtUnixMs);
  if (nextStateChangedAt === null) return 0;
  return transaction.$executeRaw`
    UPDATE "CappedDevnetStage0Approval" AS approval
    SET
      "state" = ${record.state},
      "revision" = ${record.revision},
      "stateChangedAt" = ${nextStateChangedAt},
      "consumptionId" = ${record.consumptionId},
      "failureCode" = ${record.failureCode}
    WHERE approval."approvalId" = ${context.approvalId}
      AND approval."projectWalletId" = ${context.projectWalletId}
      AND approval."approvedByTenantId" = ${context.approvedByTenantId}
      AND approval."state" = ${expectedState}
      AND approval."revision" = ${expectedRevision}
      -- The durable SQL predicate mirrors the pure domain's PENDING invariant.
      AND (${expectedState} <> 'PENDING' OR approval."stateChangedAt" = approval."issuedAt")
      AND approval."runId" = ${scope.runId}
      AND approval."projectWalletAddress" = ${scope.projectWalletAddress}
      AND approval."reviewDigest" = ${scope.reviewDigest}
      AND approval."messageSha256" = ${scope.messageSha256}
      AND approval."maxStage0DebitLamports" = ${scope.maxStage0DebitLamports}
      AND approval."approvalDigest" = ${record.approvalDigest}
      AND (${requireUnexpired} = FALSE OR approval."expiresAt" > CURRENT_TIMESTAMP)
      AND EXISTS (
        SELECT 1
        FROM "ProjectWallet" AS wallet
        INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
        WHERE wallet."id" = approval."projectWalletId"
          AND wallet."tenantId" = approval."approvedByTenantId"
          AND wallet."publicKey" = approval."projectWalletAddress"
          AND (${requireActiveTenant} = FALSE OR tenant."status" = 'ACTIVE')
      )
  `;
}

function domainBlockers(
  blockers: readonly CappedInitialLiquidityStage0ApprovalBlocker[],
): readonly CappedInitialLiquidityStage0ApprovalStoreBlocker[] {
  return blockers.map((blocker) => frozenBlocker(blocker.code, blocker.message));
}

/**
 * Internal raw persistence operations. This class is intentionally not
 * exported: production callers only receive the reviewed service below.
 */
class PrismaCappedInitialLiquidityStage0ApprovalStore {
  constructor(private readonly prisma: PrismaClient) {}

  async issueScope(
    context: ReviewedContext,
    scope: CappedInitialLiquidityStage0ReviewedApprovalScope,
  ): Promise<CappedInitialLiquidityStage0ApprovalStoreResult> {
    return this.prisma.$transaction(async (transaction) => {
      const now = await databaseNow(transaction);
      const nowUnixMs = unixMilliseconds(now);
      if (nowUnixMs === null) throw new Error('database returned an invalid approval clock');
      const expiresAtUnixMs = nowUnixMs + CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_TTL_MS;
      const approval = approvalFromCappedInitialLiquidityStage0ReviewedScope(
        scope,
        opaqueIdentifier('approval'),
        expiresAtUnixMs,
      );
      if (approval === null) {
        return blocked(frozenBlocker('APPROVAL_RECORD_INVALID', 'The reviewed Stage 0 scope could not form a canonical approval.'));
      }
      const issued = issueCappedInitialLiquidityStage0Approval({ approval, nowUnixMs });
      if (issued.status !== 'ISSUED' || issued.record === null || issued.approvalDigest === null) {
        return blocked(...domainBlockers(issued.blockers));
      }
      const expiresAt = timestampFromUnixMilliseconds(expiresAtUnixMs);
      if (expiresAt === null) {
        return blocked(frozenBlocker('APPROVAL_RECORD_INVALID', 'The server-issued approval expiry could not be persisted.'));
      }

      const rows = await transaction.$queryRaw<ApprovalDatabaseRow[]>`
        INSERT INTO "CappedDevnetStage0Approval" (
          "approvalId", "schemaVersion", "projectWalletId", "approvedByTenantId", "approvalDigest",
          "runId", "projectWalletAddress", "reviewDigest", "messageSha256", "maxStage0DebitLamports",
          "expiresAt", "state", "revision", "issuedAt", "stateChangedAt", "consumptionId", "failureCode"
        )
        SELECT
          ${approval.approvalId},
          ${CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION},
          wallet."id",
          ${context.approvedByTenantId},
          ${issued.approvalDigest},
          ${approval.runId},
          ${approval.projectWalletAddress},
          ${approval.reviewDigest},
          ${approval.messageSha256},
          ${approval.maxStage0DebitLamports},
          ${expiresAt},
          'PENDING',
          0,
          CURRENT_TIMESTAMP,
          CURRENT_TIMESTAMP,
          NULL,
          NULL
        FROM "ProjectWallet" AS wallet
        INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
        WHERE wallet."id" = ${context.projectWalletId}
          AND wallet."tenantId" = ${context.approvedByTenantId}
          AND wallet."publicKey" = ${approval.projectWalletAddress}
          AND tenant."status" = 'ACTIVE'
          AND ${expiresAt} > CURRENT_TIMESTAMP
        ON CONFLICT DO NOTHING
        RETURNING
          "approvalId", "schemaVersion", "projectWalletId", "approvedByTenantId", "approvalDigest",
          "runId", "projectWalletAddress", "reviewDigest", "messageSha256", "maxStage0DebitLamports",
          "expiresAt", "state", "revision", "issuedAt", "stateChangedAt", "consumptionId", "failureCode"
      `;
      const record = rows.length === 1 && rows[0] !== undefined ? recordFromDatabaseRow(rows[0]) : null;
      return record === null
        ? blocked(frozenBlocker(
          'APPROVAL_NOT_FOUND_OR_NOT_ISSUABLE',
          'The active tenant-owned wallet rejected this reviewed approval or the run was already approved.',
        ))
        : succeeded('ISSUED', record);
    });
  }

  async claimScope(
    context: ApprovalActorContext,
    scope: CappedInitialLiquidityStage0ReviewedApprovalScope,
  ): Promise<CappedInitialLiquidityStage0ApprovalStoreResult> {
    return this.prisma.$transaction(async (transaction) => {
      const now = await databaseNow(transaction);
      const nowUnixMs = unixMilliseconds(now);
      if (nowUnixMs === null) throw new Error('database returned an invalid approval clock');
      const row = await selectApproval(transaction, context, true);
      const record = row === null ? null : recordFromDatabaseRow(row);
      if (record === null) {
        return blocked(frozenBlocker('APPROVAL_RECORD_INVALID', 'No valid active-tenant Stage 0 approval record was available to claim.'));
      }
      if (!scopeMatchesRecord(scope, record)) {
        return blocked(frozenBlocker(
          'REVIEWED_APPROVAL_SCOPE_MISMATCH',
          'The freshly reviewed Stage 0 message or budget does not exactly match the stored approval.',
        ));
      }
      const transition = claimCappedInitialLiquidityStage0Approval({
        record,
        expected: expectedFromRecord(record),
        consumptionId: opaqueIdentifier('consumption'),
        nowUnixMs,
      });
      if (transition.status !== 'TRANSITION_READY' || transition.atomicWrite === null) {
        return blocked(...domainBlockers(transition.blockers));
      }
      const next = transition.atomicWrite.nextRecord;
      const changed = await compareAndSwapApproval(
        transaction,
        context,
        next,
        transition.atomicWrite.expectedState,
        transition.atomicWrite.expectedRevision,
        true,
        true,
      );
      if (changed !== 1) {
        return blocked(frozenBlocker('APPROVAL_CLAIM_RACE_LOST', 'The approval was changed, expired, or revoked before this claim could be recorded.'));
      }
      const claimedAt = timestampFromUnixMilliseconds(next.stateChangedAtUnixMs);
      if (claimedAt === null || next.consumptionId === null) {
        throw new Error('the pure Stage 0 claim transition did not produce a durable consumption identifier');
      }
      const inserted = await transaction.$executeRaw`
        INSERT INTO "CappedDevnetStage0ApprovalConsumption" (
          "approvalId", "consumptionId", "state", "claimedAt", "completedAt", "failureCode"
        ) VALUES (
          ${next.approval.approvalId}, ${next.consumptionId}, 'CONSUMING', ${claimedAt}, NULL, NULL
        )
        ON CONFLICT DO NOTHING
      `;
      if (inserted !== 1) {
        throw new Error('Stage 0 approval consumption row already exists; claim was rolled back');
      }
      return succeeded('CLAIMED', next);
    });
  }

  /**
   * Finish a claim using only the immutable values persisted at claim time.
   * It deliberately does not re-evaluate plan/facts: those facts may change
   * after a one-use claim and must not prevent fail-closed terminal recovery.
   * Tenant ownership/wallet identity remain mandatory, but ACTIVE is not: a
   * suspended tenant must still be able to consume its already-spent claim.
   */
  async terminalClaimed(
    context: ApprovalActorContext,
    failureCode: CappedInitialLiquidityStage0ApprovalFailureCode | null,
  ): Promise<CappedInitialLiquidityStage0ApprovalStoreResult> {
    return this.prisma.$transaction(async (transaction) => {
      const now = await databaseNow(transaction);
      const nowUnixMs = unixMilliseconds(now);
      if (nowUnixMs === null) throw new Error('database returned an invalid approval clock');
      const row = await selectApproval(transaction, context, false);
      const record = row === null ? null : recordFromDatabaseRow(row);
      if (record === null) {
        return blocked(frozenBlocker('APPROVAL_RECORD_INVALID', 'No valid tenant-owned Stage 0 approval record was available to finish.'));
      }
      const consumptionId = record.consumptionId;
      if (consumptionId === null) {
        return blocked(frozenBlocker('APPROVAL_RECORD_INVALID', 'A terminal Stage 0 result requires the store-owned claim identifier.'));
      }
      const expected = expectedFromRecord(record);
      const transition = failureCode === null
        ? consumeCappedInitialLiquidityStage0Approval({ record, expected, consumptionId, nowUnixMs })
        : failCappedInitialLiquidityStage0Approval({
          record,
          expected,
          consumptionId,
          nowUnixMs,
          failureCode,
        });
      if (transition.status !== 'TRANSITION_READY' || transition.atomicWrite === null) {
        return blocked(...domainBlockers(transition.blockers));
      }
      const next = transition.atomicWrite.nextRecord;
      const changed = await compareAndSwapApproval(
        transaction,
        context,
        next,
        transition.atomicWrite.expectedState,
        transition.atomicWrite.expectedRevision,
        false,
        false,
      );
      if (changed !== 1) {
        return blocked(frozenBlocker('APPROVAL_CLAIM_RACE_LOST', 'The claimed approval changed before its terminal result could be recorded.'));
      }
      const completedAt = timestampFromUnixMilliseconds(next.stateChangedAtUnixMs);
      if (completedAt === null || next.consumptionId === null) {
        throw new Error('the pure Stage 0 terminal transition did not retain its consumption identifier');
      }
      const updated = await transaction.$executeRaw`
        UPDATE "CappedDevnetStage0ApprovalConsumption"
        SET
          "state" = ${next.state},
          "completedAt" = ${completedAt},
          "failureCode" = ${next.failureCode}
        WHERE "approvalId" = ${next.approval.approvalId}
          AND "consumptionId" = ${next.consumptionId}
          AND "state" = 'CONSUMING'
      `;
      if (updated !== 1) {
        throw new Error('Stage 0 approval consumption row was absent or already terminal; terminal update was rolled back');
      }
      return succeeded('TERMINAL_RECORDED', next, domainBlockers(transition.blockers));
    });
  }
}

type PreparedReviewedScope = Readonly<{
  context: ReviewedContext;
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope;
}>;

async function prepareReviewedScope(
  input: CappedInitialLiquidityStage0ReviewedApprovalInput | unknown,
): Promise<PreparedReviewedScope | CappedInitialLiquidityStage0ApprovalStoreResult> {
  const context = contextFrom(input);
  if (context === null) {
    return blocked(frozenBlocker(
      'APPROVAL_CONTEXT_INVALID',
      'A non-empty project wallet and approving tenant are required.',
    ));
  }
  const raw = input as Record<string, unknown>;
  try {
    const prepared = await prepareCappedInitialLiquidityStage0Approval({
      plan: raw.plan,
      observed: raw.observed,
      priorReview: raw.priorReview,
    } as CappedInitialLiquidityStage0ApprovalPreparationInput);
    if (prepared.status !== 'READY' || prepared.scope === null) {
      return blocked(frozenBlocker(
        'REVIEWED_APPROVAL_PREPARATION_BLOCKED',
        prepared.blockers.length > 0
          ? `The fresh Stage 0 reviewed transaction was blocked (${prepared.blockers.map((item) => item.code).join(', ')}).`
          : 'The fresh Stage 0 reviewed transaction was blocked.',
      ));
    }
    return Object.freeze({ context, scope: prepared.scope });
  } catch {
    return blocked(frozenBlocker(
      'REVIEWED_APPROVAL_PREPARATION_BLOCKED',
      'The fresh Stage 0 reviewed transaction could not be prepared.',
    ));
  }
}

function isStoreResult(
  value: PreparedReviewedScope | CappedInitialLiquidityStage0ApprovalStoreResult,
): value is CappedInitialLiquidityStage0ApprovalStoreResult {
  return 'status' in value;
}

function persistenceFailure(): CappedInitialLiquidityStage0ApprovalStoreResult {
  return blocked(frozenBlocker(
    'APPROVAL_PERSISTENCE_FAILED',
    'The durable approval operation failed closed; no Stage 0 approval may be used.',
  ));
}

/**
 * Create the only production-facing approval capability. Issue and claim
 * re-derive the reviewed message; terminal cleanup uses only the claimed row.
 * Every state advance occurs in a short Prisma transaction with DB time and
 * conditional SQL.
 */
export function createPrismaCappedInitialLiquidityStage0ApprovalService(
  prisma: PrismaClient,
): CappedInitialLiquidityStage0ApprovalService {
  const store = new PrismaCappedInitialLiquidityStage0ApprovalStore(prisma);

  return Object.freeze({
    async issueReviewed(input) {
      const prepared = await prepareReviewedScope(input);
      if (isStoreResult(prepared)) return prepared;
      try {
        return await store.issueScope(prepared.context, prepared.scope);
      } catch {
        return persistenceFailure();
      }
    },

    async claimReviewed(input) {
      const approvalId = approvalIdFrom(input);
      if (approvalId === null) {
        return blocked(frozenBlocker('APPROVAL_CONTEXT_INVALID', 'A canonical Stage 0 approval identifier is required.'));
      }
      const prepared = await prepareReviewedScope(input);
      if (isStoreResult(prepared)) return prepared;
      try {
        return await store.claimScope({
          approvalId,
          projectWalletId: prepared.context.projectWalletId,
          approvedByTenantId: prepared.context.approvedByTenantId,
        }, prepared.scope);
      } catch {
        return persistenceFailure();
      }
    },

    async consumeClaimed(input) {
      const context = actorContextFrom(input);
      if (context === null) {
        return blocked(frozenBlocker('APPROVAL_CONTEXT_INVALID', 'A canonical Stage 0 approval and tenant-owned wallet context are required.'));
      }
      try {
        return await store.terminalClaimed(context, null);
      } catch {
        return persistenceFailure();
      }
    },

    async failClaimed(input) {
      const context = actorContextFrom(input);
      const failureCode = failureCodeFromInput(input);
      if (context === null || failureCode === null) {
        return blocked(frozenBlocker('APPROVAL_CONTEXT_INVALID', 'A canonical Stage 0 approval, tenant-owned wallet context, and failure code are required.'));
      }
      try {
        return await store.terminalClaimed(context, failureCode);
      } catch {
        return persistenceFailure();
      }
    },
  });
}
