/**
 * Server-only persistence boundary for append-only capped-Devnet Stage 0
 * run-state evidence. Its exported surface is deliberately read-only. The
 * immutable header supplies exact scope; current state is derived only from
 * the latest canonical snapshot event.
 *
 * The module-private CAS helper is reserved for a future branded snapshot
 * composer. No caller can submit an arbitrary CLEAN state. This module owns
 * no signer, custody, transaction, RPC, readiness-issuance, or broadcast
 * capability, and it never turns CLEAN evidence into authorization.
 */

import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { TransactionClient } from '../generated/prisma/internal/prismaNamespace.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
  bindingForCappedInitialLiquidityStage0RunStateSnapshot,
  canonicalizeCappedInitialLiquidityStage0RunStateSnapshot,
  digestCappedInitialLiquidityStage0RunStateSnapshot,
  inspectCappedInitialLiquidityStage0RunState,
  serializeCappedInitialLiquidityStage0RunStateSnapshot,
  transitionCappedInitialLiquidityStage0RunState,
  type CappedInitialLiquidityStage0RunStateBinding,
  type CappedInitialLiquidityStage0RunStateBlocker,
  type CappedInitialLiquidityStage0RunStateInspectionReport,
  type CappedInitialLiquidityStage0RunStateSnapshot,
} from './cappedInitialLiquidityStage0RunState.js';

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const DECIMAL_BIGINT_PATTERN = /^(?:0|[1-9][0-9]*)$/;

/** Header scope plus one immutable event row from the complete ordered ledger. */
type RunStateEventDatabaseRow = Readonly<{
  runStateId: string;
  headerSchemaVersion: number;
  headerProjectWalletId: string;
  headerTenantId: string;
  headerCandidateId: string;
  headerApprovalId: string;
  headerApprovalDigest: string;
  headerRunId: string;
  headerProjectWalletAddress: string;
  snapshotEventId: string;
  schemaVersion: number;
  projectWalletId: string;
  tenantId: string;
  candidateId: string;
  approvalId: string;
  approvalDigest: string;
  runId: string;
  projectWalletAddress: string;
  snapshotCanonicalJson: string;
  snapshotDigest: string;
  state: string;
  revision: bigint;
  stateChangedAt: Date;
  assetInventoryObservationDigest: string;
  assetInventoryObservedAt: Date;
  approvedMessageRevalidationProofDigest: string | null;
  freshDynamicReviewDigest: string | null;
  durableCleanStateDigest: string | null;
  dirtyStateDigest: string | null;
  executionObservationDigest: string | null;
  approvalState: string;
  approvalRevision: bigint;
  approvalConsumptionId: string | null;
  approvalFailureCode: string | null;
  approvalExpiresAt: Date;
  databaseNow: Date;
}>;

type RunStateContext = Readonly<{
  projectWalletId: string;
  tenantId: string;
  runId: string;
}>;

/** Read-only lookup context. It contains neither a snapshot nor write authority. */
export type CappedInitialLiquidityStage0RunStateLookupInput = Readonly<{
  projectWalletId: string;
  tenantId: string;
  runId: string;
}>;

export type CappedInitialLiquidityStage0RunStateStoreBlocker = Readonly<{
  code:
    | CappedInitialLiquidityStage0RunStateBlocker['code']
    | 'RUN_STATE_CONTEXT_INVALID'
    | 'RUN_STATE_NOT_FOUND'
    | 'RUN_STATE_RECORD_INVALID'
    | 'RUN_STATE_APPROVAL_NOT_LIVE'
    | 'RUN_STATE_PERSISTENCE_FAILED';
  message: string;
}>;

/** Every returned snapshot remains data-only and confers no authority. */
export type CappedInitialLiquidityStage0RunStateStoreResult = Readonly<{
  status: 'FOUND' | 'BLOCKED';
  inspection: CappedInitialLiquidityStage0RunStateInspectionReport | null;
  blockers: readonly CappedInitialLiquidityStage0RunStateStoreBlocker[];
}>;

/**
 * The only exported capability is read-only. FOUND/CLEAN is an advisory,
 * sanitized status only; it cannot authorize a receipt or a state transition.
 * A future private composer must re-read and lock exact state/approval inside
 * its own short write transaction before relying on any evidence.
 */
export type CappedInitialLiquidityStage0RunStateReadService = Readonly<{
  getRunState(
    input: CappedInitialLiquidityStage0RunStateLookupInput | unknown,
  ): Promise<CappedInitialLiquidityStage0RunStateStoreResult>;
}>;

type UnknownRecord = Record<string, unknown>;

declare const trustedRunStateReadResultBrand: unique symbol;

/** Module-private, opaque result used only by a future lexical composer. */
type TrustedRunStateReadResult = CappedInitialLiquidityStage0RunStateStoreResult & Readonly<{
  readonly [trustedRunStateReadResultBrand]: true;
}>;

const trustedRunStateReadResults = new WeakSet<object>();
const trustedRunStateSnapshots = new WeakMap<object, CappedInitialLiquidityStage0RunStateSnapshot>();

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

function strictDecimalBigint(value: unknown): bigint | null {
  if (typeof value !== 'string' || !DECIMAL_BIGINT_PATTERN.test(value)) return null;
  try {
    return BigInt(value);
  } catch {
    return null;
  }
}

function frozenBlocker(
  code: CappedInitialLiquidityStage0RunStateStoreBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0RunStateStoreBlocker {
  return Object.freeze({ code, message });
}

function blocked(
  ...blockers: readonly CappedInitialLiquidityStage0RunStateStoreBlocker[]
): CappedInitialLiquidityStage0RunStateStoreResult {
  return Object.freeze({
    status: 'BLOCKED',
    inspection: null,
    blockers: Object.freeze([...blockers]),
  });
}

function found(
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot,
  inspection: CappedInitialLiquidityStage0RunStateInspectionReport,
): CappedInitialLiquidityStage0RunStateStoreResult {
  const result = Object.freeze({
    status: 'FOUND',
    inspection,
    blockers: Object.freeze([]),
  }) as unknown as TrustedRunStateReadResult;
  trustedRunStateReadResults.add(result);
  trustedRunStateSnapshots.set(result, snapshot);
  return result;
}

function contextFrom(value: unknown): RunStateContext | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, ['projectWalletId', 'tenantId', 'runId'])) {
    return null;
  }
  if (!validIdentifier(value.projectWalletId) || !validIdentifier(value.tenantId) || !validRunId(value.runId)) {
    return null;
  }
  return Object.freeze({
    projectWalletId: value.projectWalletId,
    tenantId: value.tenantId,
    runId: value.runId,
  });
}

function domainBlockers(
  blockers: readonly CappedInitialLiquidityStage0RunStateBlocker[],
): readonly CappedInitialLiquidityStage0RunStateStoreBlocker[] {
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

/**
 * Read the complete ordered event chain by immutable header ID. Event scope is
 * intentionally not filtered here: a corrupt newest event must be decoded and
 * rejected locally, never hidden so an older CLEAN event appears current.
 */
async function selectLatestRunStateEvents(
  transaction: TransactionClient,
  context: RunStateContext,
): Promise<readonly RunStateEventDatabaseRow[]> {
  return transaction.$queryRaw<RunStateEventDatabaseRow[]>`
    WITH db_clock AS MATERIALIZED (
      SELECT clock_timestamp()::timestamp(3) AS "now"
    )
    SELECT
      header."runStateId",
      header."schemaVersion" AS "headerSchemaVersion",
      header."projectWalletId" AS "headerProjectWalletId",
      header."tenantId" AS "headerTenantId",
      header."candidateId" AS "headerCandidateId",
      header."approvalId" AS "headerApprovalId",
      header."approvalDigest" AS "headerApprovalDigest",
      header."runId" AS "headerRunId",
      header."projectWalletAddress" AS "headerProjectWalletAddress",
      event."snapshotEventId",
      event."schemaVersion",
      event."projectWalletId",
      event."tenantId",
      event."candidateId",
      event."approvalId",
      event."approvalDigest",
      event."runId",
      event."projectWalletAddress",
      event."snapshotCanonicalJson",
      event."snapshotDigest",
      event."state",
      event."revision",
      event."stateChangedAt",
      event."assetInventoryObservationDigest",
      event."assetInventoryObservedAt",
      event."approvedMessageRevalidationProofDigest",
      event."freshDynamicReviewDigest",
      event."durableCleanStateDigest",
      event."dirtyStateDigest",
      event."executionObservationDigest",
      approval."state" AS "approvalState",
      approval."revision" AS "approvalRevision",
      approval."consumptionId" AS "approvalConsumptionId",
      approval."failureCode" AS "approvalFailureCode",
      approval."expiresAt" AS "approvalExpiresAt",
      db_clock."now" AS "databaseNow"
    FROM "CappedDevnetStage0RunState" AS header
    INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = header."projectWalletId"
    INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
    INNER JOIN "CappedDevnetStage0ReviewedCandidate" AS candidate
      ON candidate."candidateId" = header."candidateId"
    INNER JOIN "CappedDevnetStage0Approval" AS approval
      ON approval."approvalId" = header."approvalId"
    INNER JOIN "CappedDevnetStage0RunStateSnapshotEvent" AS event
      ON event."runStateId" = header."runStateId"
    CROSS JOIN db_clock
    WHERE header."projectWalletId" = ${context.projectWalletId}
      AND header."tenantId" = ${context.tenantId}
      AND header."runId" = ${context.runId}
      AND header."schemaVersion" = ${CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION}
      AND wallet."tenantId" = header."tenantId"
      AND wallet."publicKey" = header."projectWalletAddress"
      AND tenant."status" = 'ACTIVE'
      AND candidate."projectWalletId" = header."projectWalletId"
      AND candidate."approvedByTenantId" = header."tenantId"
      AND candidate."runId" = header."runId"
      AND candidate."projectWalletAddress" = header."projectWalletAddress"
      AND candidate."state" = 'ISSUED'
      AND candidate."revision" = 2
      AND candidate."failureCode" IS NULL
      AND candidate."issuedApprovalId" = header."approvalId"
      AND approval."projectWalletId" = header."projectWalletId"
      AND approval."approvedByTenantId" = header."tenantId"
      AND approval."runId" = header."runId"
      AND approval."projectWalletAddress" = header."projectWalletAddress"
      AND approval."approvalDigest" = header."approvalDigest"
    ORDER BY event."revision" ASC
  `;
}

/**
 * Strictly decode JSON-safe bigint strings before handing data to the pure
 * domain. A loose JSON.parse result cannot become a snapshot: key set, bigint
 * spelling, nested artifact fields, canonical serialization, and digest are
 * all verified below.
 */
function decodeCanonicalSnapshotJson(value: unknown): CappedInitialLiquidityStage0RunStateSnapshot | null {
  if (typeof value !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!isPlainDataRecord(parsed) || !hasExactKeys(parsed, [
    'approvalDigest',
    'approvalId',
    'artifactRefs',
    'assetInventoryObservationDigest',
    'assetInventoryObservedAtUnixMs',
    'candidateId',
    'kind',
    'projectWalletAddress',
    'projectWalletId',
    'revision',
    'runId',
    'schemaVersion',
    'state',
    'stateChangedAtUnixMs',
    'tenantId',
  ]) ||
    !isPlainDataRecord(parsed.artifactRefs) ||
    !hasExactKeys(parsed.artifactRefs, [
      'approvedMessageRevalidationProofDigest',
      'dirtyStateDigest',
      'durableCleanStateDigest',
      'executionObservationDigest',
      'freshDynamicReviewDigest',
    ]) ||
    typeof parsed.schemaVersion !== 'number' ||
    typeof parsed.kind !== 'string' ||
    typeof parsed.tenantId !== 'string' ||
    typeof parsed.projectWalletId !== 'string' ||
    typeof parsed.projectWalletAddress !== 'string' ||
    typeof parsed.runId !== 'string' ||
    typeof parsed.candidateId !== 'string' ||
    typeof parsed.approvalId !== 'string' ||
    typeof parsed.approvalDigest !== 'string' ||
    typeof parsed.state !== 'string' ||
    typeof parsed.assetInventoryObservationDigest !== 'string'
  ) {
    return null;
  }
  const revision = strictDecimalBigint(parsed.revision);
  const stateChangedAtUnixMs = strictDecimalBigint(parsed.stateChangedAtUnixMs);
  const assetInventoryObservedAtUnixMs = strictDecimalBigint(parsed.assetInventoryObservedAtUnixMs);
  if (revision === null || stateChangedAtUnixMs === null || assetInventoryObservedAtUnixMs === null) {
    return null;
  }
  const refs = parsed.artifactRefs;
  const nullableDigest = (item: unknown): item is string | null =>
    item === null || typeof item === 'string';
  if (
    !nullableDigest(refs.approvedMessageRevalidationProofDigest) ||
    !nullableDigest(refs.freshDynamicReviewDigest) ||
    !nullableDigest(refs.durableCleanStateDigest) ||
    !nullableDigest(refs.dirtyStateDigest) ||
    !nullableDigest(refs.executionObservationDigest)
  ) {
    return null;
  }
  const snapshot = canonicalizeCappedInitialLiquidityStage0RunStateSnapshot({
    schemaVersion: parsed.schemaVersion,
    kind: parsed.kind,
    tenantId: parsed.tenantId,
    projectWalletId: parsed.projectWalletId,
    projectWalletAddress: parsed.projectWalletAddress,
    runId: parsed.runId,
    candidateId: parsed.candidateId,
    approvalId: parsed.approvalId,
    approvalDigest: parsed.approvalDigest,
    state: parsed.state,
    revision,
    stateChangedAtUnixMs,
    assetInventoryObservationDigest: parsed.assetInventoryObservationDigest,
    assetInventoryObservedAtUnixMs,
    artifactRefs: {
      approvedMessageRevalidationProofDigest: refs.approvedMessageRevalidationProofDigest,
      freshDynamicReviewDigest: refs.freshDynamicReviewDigest,
      durableCleanStateDigest: refs.durableCleanStateDigest,
      dirtyStateDigest: refs.dirtyStateDigest,
      executionObservationDigest: refs.executionObservationDigest,
    },
  });
  const serialized = snapshot === null
    ? null
    : serializeCappedInitialLiquidityStage0RunStateSnapshot(snapshot);
  return snapshot === null || serialized !== value ? null : snapshot;
}

function snapshotMatchesEventProjection(
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot,
  row: RunStateEventDatabaseRow,
): boolean {
  const stateChangedAtUnixMs = unixMilliseconds(row.stateChangedAt);
  const assetInventoryObservedAtUnixMs = unixMilliseconds(row.assetInventoryObservedAt);
  const digest = digestCappedInitialLiquidityStage0RunStateSnapshot(snapshot);
  return row.schemaVersion === CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION &&
    stateChangedAtUnixMs !== null &&
    assetInventoryObservedAtUnixMs !== null &&
    digest !== null &&
    row.snapshotDigest === digest &&
    snapshot.projectWalletId === row.projectWalletId &&
    snapshot.tenantId === row.tenantId &&
    snapshot.candidateId === row.candidateId &&
    snapshot.approvalId === row.approvalId &&
    snapshot.approvalDigest === row.approvalDigest &&
    snapshot.runId === row.runId &&
    snapshot.projectWalletAddress === row.projectWalletAddress &&
    snapshot.state === row.state &&
    snapshot.revision === row.revision &&
    snapshot.stateChangedAtUnixMs === stateChangedAtUnixMs &&
    snapshot.assetInventoryObservationDigest === row.assetInventoryObservationDigest &&
    snapshot.assetInventoryObservedAtUnixMs === assetInventoryObservedAtUnixMs &&
    snapshot.artifactRefs.approvedMessageRevalidationProofDigest ===
      row.approvedMessageRevalidationProofDigest &&
    snapshot.artifactRefs.freshDynamicReviewDigest === row.freshDynamicReviewDigest &&
    snapshot.artifactRefs.durableCleanStateDigest === row.durableCleanStateDigest &&
    snapshot.artifactRefs.dirtyStateDigest === row.dirtyStateDigest &&
    snapshot.artifactRefs.executionObservationDigest === row.executionObservationDigest;
}

function snapshotMatchesHeaderScope(
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot,
  row: RunStateEventDatabaseRow,
): boolean {
  return row.headerSchemaVersion === CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION &&
    validIdentifier(row.runStateId) &&
    validIdentifier(row.snapshotEventId) &&
    snapshot.projectWalletId === row.headerProjectWalletId &&
    snapshot.tenantId === row.headerTenantId &&
    snapshot.candidateId === row.headerCandidateId &&
    snapshot.approvalId === row.headerApprovalId &&
    snapshot.approvalDigest === row.headerApprovalDigest &&
    snapshot.runId === row.headerRunId &&
    snapshot.projectWalletAddress === row.headerProjectWalletAddress;
}

function snapshotFromEventRow(
  row: RunStateEventDatabaseRow,
): CappedInitialLiquidityStage0RunStateSnapshot | null {
  const snapshot = decodeCanonicalSnapshotJson(row.snapshotCanonicalJson);
  return snapshot === null ||
      !snapshotMatchesEventProjection(snapshot, row) ||
      !snapshotMatchesHeaderScope(snapshot, row)
    ? null
    : snapshot;
}

function currentSnapshotFromRows(
  rows: readonly RunStateEventDatabaseRow[],
  context: RunStateContext,
): CappedInitialLiquidityStage0RunStateSnapshot | null {
  if (rows.length === 0) return null;
  let current: CappedInitialLiquidityStage0RunStateSnapshot | null = null;
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row === undefined) return null;
    const next = snapshotFromEventRow(row);
    if (
      next === null ||
      next.revision !== BigInt(index) ||
      next.projectWalletId !== context.projectWalletId ||
      next.tenantId !== context.tenantId ||
      next.runId !== context.runId
    ) {
      return null;
    }
    if (current === null) {
      if (next.revision !== 0n || next.state !== 'UNASSESSED') return null;
      current = next;
      continue;
    }
    const expected = bindingForCappedInitialLiquidityStage0RunStateSnapshot(current);
    const transition = expected === null
      ? null
      : transitionCappedInitialLiquidityStage0RunState({
        current,
        expected,
        next,
        nowUnixMs: next.stateChangedAtUnixMs,
      });
    if (transition?.status !== 'TRANSITION_READY') return null;
    current = next;
  }
  return current;
}

function approvalIsLiveForClean(
  row: RunStateEventDatabaseRow,
  nowUnixMs: bigint,
): boolean {
  const expiresAtUnixMs = unixMilliseconds(row.approvalExpiresAt);
  return row.approvalState === 'PENDING' &&
    row.approvalRevision === 0n &&
    row.approvalConsumptionId === null &&
    row.approvalFailureCode === null &&
    expiresAtUnixMs !== null &&
    expiresAtUnixMs > nowUnixMs;
}

function databaseNowFromRows(rows: readonly RunStateEventDatabaseRow[]): bigint | null {
  const first = rows[0];
  const nowUnixMs = first === undefined ? null : unixMilliseconds(first.databaseNow);
  if (nowUnixMs === null) return null;
  return rows.every((row) => unixMilliseconds(row.databaseNow) === nowUnixMs) ? nowUnixMs : null;
}

function opaqueSnapshotEventIdentifier(): string {
  return `stage0_run_state_event_${randomBytes(24).toString('base64url')}`;
}

/**
 * Module-private append CAS. Nothing exported by this module can call it.
 * Its future lexical composer must first prove a branded next snapshot. The
 * INSERT predicate binds the exact predecessor digest/revision/state/time;
 * the database trigger then locks and validates the immutable scope and state
 * transition before accepting the append-only event.
 */
async function _appendTrustedRunStateEvent(
  transaction: TransactionClient,
  runStateId: string,
  current: CappedInitialLiquidityStage0RunStateSnapshot,
  expected: CappedInitialLiquidityStage0RunStateBinding,
  next: CappedInitialLiquidityStage0RunStateSnapshot,
  nowUnixMs: bigint,
): Promise<number> {
  if (!validIdentifier(runStateId)) return 0;
  const transition = transitionCappedInitialLiquidityStage0RunState({
    current,
    expected,
    next,
    nowUnixMs,
  });
  if (transition.status !== 'TRANSITION_READY') return 0;
  const nextCanonicalJson = serializeCappedInitialLiquidityStage0RunStateSnapshot(next);
  const nextDigest = digestCappedInitialLiquidityStage0RunStateSnapshot(next);
  const currentStateChangedAt = timestampFromUnixMilliseconds(current.stateChangedAtUnixMs);
  const nextStateChangedAt = timestampFromUnixMilliseconds(next.stateChangedAtUnixMs);
  const nextInventoryObservedAt = timestampFromUnixMilliseconds(next.assetInventoryObservedAtUnixMs);
  if (
    nextCanonicalJson === null ||
    nextDigest === null ||
    currentStateChangedAt === null ||
    nextStateChangedAt === null ||
    nextInventoryObservedAt === null
  ) {
    return 0;
  }
  const snapshotEventId = opaqueSnapshotEventIdentifier();
  return transaction.$executeRaw`
    INSERT INTO "CappedDevnetStage0RunStateSnapshotEvent" (
      "snapshotEventId", "runStateId", "schemaVersion", "projectWalletId", "tenantId",
      "candidateId", "approvalId", "approvalDigest", "runId", "projectWalletAddress",
      "snapshotCanonicalJson", "snapshotDigest", "state", "revision", "stateChangedAt",
      "assetInventoryObservationDigest", "assetInventoryObservedAt",
      "approvedMessageRevalidationProofDigest", "freshDynamicReviewDigest", "durableCleanStateDigest",
      "dirtyStateDigest", "executionObservationDigest"
    )
    SELECT
      ${snapshotEventId}, header."runStateId", ${CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION},
      header."projectWalletId", header."tenantId", header."candidateId", header."approvalId",
      header."approvalDigest", header."runId", header."projectWalletAddress",
      ${nextCanonicalJson}, ${nextDigest}, ${next.state}, ${next.revision}, ${nextStateChangedAt},
      ${next.assetInventoryObservationDigest}, ${nextInventoryObservedAt},
      ${next.artifactRefs.approvedMessageRevalidationProofDigest},
      ${next.artifactRefs.freshDynamicReviewDigest},
      ${next.artifactRefs.durableCleanStateDigest},
      ${next.artifactRefs.dirtyStateDigest},
      ${next.artifactRefs.executionObservationDigest}
    FROM "CappedDevnetStage0RunState" AS header
    INNER JOIN "CappedDevnetStage0RunStateSnapshotEvent" AS previous
      ON previous."runStateId" = header."runStateId"
    WHERE header."runStateId" = ${runStateId}
      AND header."projectWalletId" = ${expected.projectWalletId}
      AND header."tenantId" = ${expected.tenantId}
      AND header."runId" = ${expected.runId}
      AND header."candidateId" = ${expected.candidateId}
      AND header."approvalId" = ${expected.approvalId}
      AND header."approvalDigest" = ${expected.approvalDigest}
      AND previous."revision" = ${current.revision}
      AND previous."snapshotDigest" = ${expected.snapshotDigest}
      AND previous."state" = ${current.state}
      AND previous."stateChangedAt" = ${currentStateChangedAt}
    ON CONFLICT ("runStateId", "revision") DO NOTHING
  `;
}

class PrismaCappedInitialLiquidityStage0RunStateReadStore {
  constructor(private readonly prisma: PrismaClient) {}

  async get(context: RunStateContext): Promise<CappedInitialLiquidityStage0RunStateStoreResult> {
    return this.prisma.$transaction(async (transaction) => {
      const rows = await selectLatestRunStateEvents(transaction, context);
      if (rows.length === 0) {
        return blocked(frozenBlocker(
          'RUN_STATE_NOT_FOUND',
          'No active tenant-owned Stage 0 run-state event exists for this wallet and run.',
        ));
      }
      const snapshot = currentSnapshotFromRows(rows, context);
      if (snapshot === null) {
        return blocked(frozenBlocker(
          'RUN_STATE_RECORD_INVALID',
          'The durable Stage 0 run-state event failed strict canonical or predecessor verification.',
        ));
      }
      const expected = bindingForCappedInitialLiquidityStage0RunStateSnapshot(snapshot);
      if (expected === null) {
        return blocked(frozenBlocker(
          'RUN_STATE_RECORD_INVALID',
          'The durable Stage 0 run-state event could not form an exact immutable binding.',
        ));
      }
      const nowUnixMs = databaseNowFromRows(rows);
      if (nowUnixMs === null) {
        return blocked(frozenBlocker(
          'RUN_STATE_RECORD_INVALID',
          'The run-state read did not carry one safe database clock snapshot.',
        ));
      }
      const latestRow = rows.at(-1);
      if (snapshot.state === 'CLEAN' && (latestRow === undefined || !approvalIsLiveForClean(latestRow, nowUnixMs))) {
        return blocked(frozenBlocker(
          'RUN_STATE_APPROVAL_NOT_LIVE',
          'A CLEAN Stage 0 run-state event cannot be relied upon after its approval is claimed, failed, or expired.',
        ));
      }
      const inspection = inspectCappedInitialLiquidityStage0RunState({
        snapshot,
        expected,
        nowUnixMs,
      });
      return inspection.status === 'BLOCKED'
        ? blocked(...domainBlockers(inspection.blockers))
        : found(snapshot, inspection);
    });
  }
}

function persistenceFailure(): CappedInitialLiquidityStage0RunStateStoreResult {
  return blocked(frozenBlocker(
    'RUN_STATE_PERSISTENCE_FAILED',
    'The durable run-state read failed closed; no snapshot may be relied upon.',
  ));
}

/**
 * Create the isolated server-only, read-only run-state capability. No method
 * accepts a snapshot, artifact reference, timestamp, or transition request.
 * Its one-query DB-clock status is advisory; it is not an issuance preflight.
 */
export function createPrismaCappedInitialLiquidityStage0RunStateReadService(
  prisma: PrismaClient,
): CappedInitialLiquidityStage0RunStateReadService {
  const store = new PrismaCappedInitialLiquidityStage0RunStateReadStore(prisma);
  return Object.freeze({
    async getRunState(input) {
      const context = contextFrom(input);
      if (context === null) {
        return blocked(frozenBlocker(
          'RUN_STATE_CONTEXT_INVALID',
          'Run-state lookup requires exactly a canonical tenant, project wallet, and non-current run.',
        ));
      }
      try {
        return await store.get(context);
      } catch {
        return persistenceFailure();
      }
    },
  });
}
