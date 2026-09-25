/**
 * Read-only, advisory inspection of the complete durable Stage 0 evidence
 * ledger for one public tenant/wallet/run lookup.
 *
 * This module intentionally has one attenuated dependency: a tagged
 * `$queryRaw` reader. It owns no Prisma client, transaction handle, RPC
 * client, signer, custody path, execution path, readiness issuer, or write
 * capability. Every durable JSON payload is rehydrated through its existing
 * canonical domain before this service returns a compact summary. In
 * particular, no raw canonical JSON, token-account row, artifact reference,
 * reviewed-candidate input, approval payload, candidate ID, or approval ID
 * crosses this public boundary.
 *
 * A FOUND response means only that this one non-locking database snapshot was
 * internally consistent and current enough for advisory inspection. It is
 * never a readiness receipt or an authority to sign, broadcast, claim, issue,
 * append, or execute anything. A future private composer must re-read and
 * lock its exact records in its own short write transaction.
 */

import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  digestCappedInitialLiquidityStage0ApprovalPayload,
} from './cappedInitialLiquidityStage0ApprovalState.js';
import {
  approvalFromCappedInitialLiquidityStage0ReviewedScope,
  prepareCappedInitialLiquidityStage0Approval,
  type CappedInitialLiquidityStage0ReviewedApprovalScope,
} from './cappedInitialLiquidityStage0ApprovalPreparation.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
  prepareCappedInitialLiquidityStage0PreReadinessScope,
  type CappedInitialLiquidityStage0CanonicalPreReadinessScope,
} from './cappedInitialLiquidityStage0PreReadinessScope.js';
import {
  deserializeCappedInitialLiquidityStage0ReviewedCandidateInput,
  digestCappedInitialLiquidityStage0ReviewedCandidateInput,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from './cappedInitialLiquidityStage0ReviewedCandidatePayload.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence,
  digestCappedInitialLiquidityStage0RunArtifactEvidence,
  inspectCappedInitialLiquidityStage0RunArtifactEvidence,
  serializeCappedInitialLiquidityStage0RunArtifactEvidence,
  type CappedInitialLiquidityStage0RunArtifactEvidenceInspectionReport,
  type CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot,
  type CappedInitialLiquidityStage0RunArtifactType,
} from './cappedInitialLiquidityStage0RunArtifactEvidence.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
  bindingForCappedInitialLiquidityStage0RunStateSnapshot,
  canonicalizeCappedInitialLiquidityStage0RunStateSnapshot,
  digestCappedInitialLiquidityStage0RunStateSnapshot,
  inspectCappedInitialLiquidityStage0RunState,
  serializeCappedInitialLiquidityStage0RunStateSnapshot,
  transitionCappedInitialLiquidityStage0RunState,
  type CappedInitialLiquidityStage0RunState,
  type CappedInitialLiquidityStage0RunStateInspectionReport,
  type CappedInitialLiquidityStage0RunStateSnapshot,
} from './cappedInitialLiquidityStage0RunState.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
  assessCappedInitialLiquidityStage0WalletAssetInventory,
  canonicalizeCappedInitialLiquidityStage0WalletAssetInventory,
  digestCappedInitialLiquidityStage0WalletAssetInventory,
  serializeCappedInitialLiquidityStage0WalletAssetInventory,
  type CappedInitialLiquidityStage0WalletAssetInventoryAssessmentReport,
  type CappedInitialLiquidityStage0WalletAssetInventorySnapshot,
} from './cappedInitialLiquidityStage0WalletAssetInventory.js';

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const DECIMAL_BIGINT_PATTERN = /^(?:0|[1-9][0-9]*)$/;
const MAX_UNIX_MS = 253_402_300_799_999n;
const MAX_EVENT_CHAIN_LENGTH = 10_000;
const MAX_EVENT_CHAIN_JSON_LENGTH = 16 * 1024 * 1024;
const MAX_REVIEWED_INPUT_JSON_LENGTH = 262_144;
const MAX_REVIEWED_CANDIDATE_TTL_MS = 300_000n;
const MAX_APPROVAL_ISSUANCE_TTL_MS = 5n * 60n * 1_000n;

/** The public lookup is deliberately scoped only by tenant, wallet, and run. */
export type CappedInitialLiquidityStage0EvidenceLookupInput = Readonly<{
  tenantId: string;
  projectWalletId: string;
  runId: string;
}>;

/**
 * The service receives only this tagged read primitive. A normal database
 * client may be structurally compatible, but this module has no access to
 * any of that object's other methods.
 */
export type CappedInitialLiquidityStage0EvidenceReadOnlyQueryPort = Readonly<{
  $queryRaw<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T>;
}>;

export type CappedInitialLiquidityStage0EvidenceReadBlocker = Readonly<{
  code:
    | 'LOOKUP_INPUT_INVALID'
    | 'READ_PORT_INVALID'
    | 'EVIDENCE_NOT_FOUND'
    | 'EVIDENCE_AMBIGUOUS'
    | 'DURABLE_ROW_INVALID'
    | 'ACTIVE_SCOPE_INVALID'
    | 'DURABLE_SCOPE_INVALID'
    | 'APPROVAL_NOT_LIVE'
    | 'RUN_STATE_CHAIN_INVALID'
    | 'RUN_STATE_CURRENT_INVALID'
    | 'INVENTORY_CHAIN_INVALID'
    | 'INVENTORY_CURRENT_INVALID'
    | 'CURRENT_INVENTORY_MISMATCH'
    | 'ARTIFACT_CHAIN_INVALID'
    | 'EVIDENCE_READ_FAILED';
  message: string;
}>;

/** Sanitized latest run-state metadata. It contains no candidate or approval fields. */
export type CappedInitialLiquidityStage0EvidenceRunStateSummary = Readonly<{
  state: CappedInitialLiquidityStage0RunState | null;
  revision: bigint | null;
  snapshotDigest: string | null;
}>;

/** Sanitized latest inventory assessment; token-account rows never leave this module. */
export type CappedInitialLiquidityStage0EvidenceInventorySummary = Readonly<{
  status: 'CLEAN' | 'BLOCKED' | null;
  revision: bigint | null;
  inventoryDigest: string | null;
  observedAtUnixMs: bigint | null;
  observedSlot: bigint | null;
  legacySplTokenAccountCount: number | null;
  token2022TokenAccountCount: number | null;
}>;

/** Sanitized latest artifact diagnostic; references and nested scope are never returned. */
export type CappedInitialLiquidityStage0EvidenceArtifactSummary = Readonly<{
  status: 'DIAGNOSTIC_ONLY' | 'BLOCKED' | null;
  revision: bigint | null;
  evidenceDigest: string | null;
  noneArtifactTypes: readonly CappedInitialLiquidityStage0RunArtifactType[];
  expectedArtifactTypes: readonly CappedInitialLiquidityStage0RunArtifactType[];
  unexpectedArtifactTypes: readonly CappedInitialLiquidityStage0RunArtifactType[];
}>;

/**
 * FOUND is an advisory, non-locking evidence read, not a clean/run-ready
 * result. A valid dirty inventory or explicit unexpected artifact remains a
 * FOUND diagnostic with a BLOCKED child summary; it never becomes authority.
 */
export type CappedInitialLiquidityStage0EvidenceReadResult = Readonly<{
  status: 'FOUND' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  runState: CappedInitialLiquidityStage0EvidenceRunStateSummary;
  walletAssetInventory: CappedInitialLiquidityStage0EvidenceInventorySummary;
  runArtifactEvidence: CappedInitialLiquidityStage0EvidenceArtifactSummary;
  blockers: readonly CappedInitialLiquidityStage0EvidenceReadBlocker[];
}>;

/** The one exported capability remains advisory and read-only. */
export type CappedInitialLiquidityStage0EvidenceReadService = Readonly<{
  getEvidence(
    input: CappedInitialLiquidityStage0EvidenceLookupInput | unknown,
  ): Promise<CappedInitialLiquidityStage0EvidenceReadResult>;
}>;

type EvidenceLookupContext = CappedInitialLiquidityStage0EvidenceLookupInput;
type UnknownRecord = Record<string, unknown>;

type EvidenceDatabaseRow = Readonly<{
  databaseNowUnixMs: string;

  runStateId: string;
  headerSchemaVersion: number;
  headerProjectWalletId: string;
  headerTenantId: string;
  headerCandidateId: string;
  headerApprovalId: string;
  headerApprovalDigest: string;
  headerRunId: string;
  headerProjectWalletAddress: string;

  candidateSchemaVersion: number;
  candidateId: string;
  candidateProjectWalletId: string;
  candidateTenantId: string;
  candidateReviewedInputDigest: string;
  candidateReviewedInputJson: string;
  candidateRunId: string;
  candidateProjectWalletAddress: string;
  candidateReviewDigest: string;
  candidateMessageSha256: string;
  candidateMaxStage0DebitLamports: string;
  candidateState: string;
  candidateRevision: string;
  candidateCreatedAtUnixMs: string;
  candidateExpiresAtUnixMs: string;
  candidateStateChangedAtUnixMs: string;
  candidateIssuanceAttemptId: string | null;
  candidateIssuedApprovalId: string | null;
  candidateFailureCode: string | null;

  approvalSchemaVersion: number;
  approvalId: string;
  approvalProjectWalletId: string;
  approvalTenantId: string;
  approvalDigest: string;
  approvalRunId: string;
  approvalProjectWalletAddress: string;
  approvalReviewDigest: string;
  approvalMessageSha256: string;
  approvalMaxStage0DebitLamports: string;
  approvalExpiresAtUnixMs: string;
  approvalState: string;
  approvalRevision: string;
  approvalIssuedAtUnixMs: string;
  approvalStateChangedAtUnixMs: string;
  approvalConsumptionId: string | null;
  approvalFailureCode: string | null;

  walletId: string;
  walletTenantId: string;
  walletPublicAddress: string;
  activeTenantId: string;
  activeTenantStatus: string;

  snapshotEventsJson: string;
  inventoryEventsJson: string;
  artifactEventsJson: string;
}>;

type SnapshotEventDatabaseRow = Readonly<{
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
  revision: string;
  stateChangedAtUnixMs: string;
  assetInventoryObservationDigest: string;
  assetInventoryObservedAtUnixMs: string;
  approvedMessageRevalidationProofDigest: string | null;
  freshDynamicReviewDigest: string | null;
  durableCleanStateDigest: string | null;
  dirtyStateDigest: string | null;
  executionObservationDigest: string | null;
}>;

type InventoryEventDatabaseRow = Readonly<{
  walletAssetInventoryEvidenceEventId: string;
  schemaVersion: number;
  projectWalletId: string;
  tenantId: string;
  candidateId: string;
  approvalId: string;
  approvalDigest: string;
  runId: string;
  projectWalletAddress: string;
  inventoryKind: string;
  inventoryCanonicalJson: string;
  inventoryDigest: string;
  observedAtUnixMs: string;
  observedSlot: string;
  revision: string;
}>;

type ArtifactEventDatabaseRow = Readonly<{
  runArtifactEvidenceEventId: string;
  schemaVersion: number;
  projectWalletId: string;
  tenantId: string;
  candidateId: string;
  approvalId: string;
  approvalDigest: string;
  runId: string;
  projectWalletAddress: string;
  artifactEvidenceKind: string;
  artifactEvidenceCanonicalJson: string;
  artifactEvidenceDigest: string;
  preReadinessScopeDigest: string;
  observedAtUnixMs: string;
  observedSlot: string;
  revision: string;
}>;

type RehydratedRunStateChain = Readonly<{
  latest: CappedInitialLiquidityStage0RunStateSnapshot;
  latestDigest: string;
  inspection: CappedInitialLiquidityStage0RunStateInspectionReport;
}>;

type RehydratedInventoryChain = Readonly<{
  latest: CappedInitialLiquidityStage0WalletAssetInventorySnapshot;
  latestDigest: string;
  latestRevision: bigint;
  assessment: CappedInitialLiquidityStage0WalletAssetInventoryAssessmentReport;
}>;

type RehydratedArtifactChain = Readonly<{
  latestDigest: string;
  latestRevision: bigint;
  latestInspection: CappedInitialLiquidityStage0RunArtifactEvidenceInspectionReport;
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

function isExactArray(value: unknown): value is readonly unknown[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || !keys.includes('length')) return false;
  for (let index = 0; index < value.length; index += 1) {
    if (!Object.hasOwn(value, index)) return false;
  }
  return keys.every((key) => key === 'length' ||
    (typeof key === 'string' && /^(?:0|[1-9][0-9]*)$/.test(key) && Number(key) < value.length));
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

function validTimestamp(value: bigint | null): value is bigint {
  return value !== null && value >= 0n && value <= MAX_UNIX_MS;
}

function validNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function frozenBlocker(
  code: CappedInitialLiquidityStage0EvidenceReadBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0EvidenceReadBlocker {
  return Object.freeze({ code, message });
}

function emptyRunStateSummary(): CappedInitialLiquidityStage0EvidenceRunStateSummary {
  return Object.freeze({ state: null, revision: null, snapshotDigest: null });
}

function emptyInventorySummary(): CappedInitialLiquidityStage0EvidenceInventorySummary {
  return Object.freeze({
    status: null,
    revision: null,
    inventoryDigest: null,
    observedAtUnixMs: null,
    observedSlot: null,
    legacySplTokenAccountCount: null,
    token2022TokenAccountCount: null,
  });
}

function emptyArtifactSummary(): CappedInitialLiquidityStage0EvidenceArtifactSummary {
  return Object.freeze({
    status: null,
    revision: null,
    evidenceDigest: null,
    noneArtifactTypes: Object.freeze([]),
    expectedArtifactTypes: Object.freeze([]),
    unexpectedArtifactTypes: Object.freeze([]),
  });
}

function blocked(
  code: CappedInitialLiquidityStage0EvidenceReadBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0EvidenceReadResult {
  return Object.freeze({
    status: 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    runState: emptyRunStateSummary(),
    walletAssetInventory: emptyInventorySummary(),
    runArtifactEvidence: emptyArtifactSummary(),
    blockers: Object.freeze([frozenBlocker(code, message)]),
  });
}

function contextFrom(value: unknown): EvidenceLookupContext | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'tenantId',
    'projectWalletId',
    'runId',
  ]) ||
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validRunId(value.runId)
  ) {
    return null;
  }
  return Object.freeze({
    tenantId: value.tenantId,
    projectWalletId: value.projectWalletId,
    runId: value.runId,
  });
}

function isReadOnlyQueryPort(value: unknown): value is CappedInitialLiquidityStage0EvidenceReadOnlyQueryPort {
  return value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as Readonly<{ $queryRaw?: unknown }>).$queryRaw === 'function';
}

function valuesAreStrings(record: UnknownRecord, names: readonly string[]): boolean {
  return names.every((name) => typeof record[name] === 'string');
}

function valuesAreNumbers(record: UnknownRecord, names: readonly string[]): boolean {
  return names.every((name) => typeof record[name] === 'number' && Number.isSafeInteger(record[name]));
}

function valuesAreNullableStrings(record: UnknownRecord, names: readonly string[]): boolean {
  return names.every((name) => validNullableString(record[name]));
}

function databaseRowFrom(value: unknown): EvidenceDatabaseRow | null {
  const keys = [
    'databaseNowUnixMs',
    'runStateId', 'headerSchemaVersion', 'headerProjectWalletId', 'headerTenantId',
    'headerCandidateId', 'headerApprovalId', 'headerApprovalDigest', 'headerRunId',
    'headerProjectWalletAddress',
    'candidateSchemaVersion', 'candidateId', 'candidateProjectWalletId', 'candidateTenantId',
    'candidateReviewedInputDigest', 'candidateReviewedInputJson', 'candidateRunId',
    'candidateProjectWalletAddress', 'candidateReviewDigest', 'candidateMessageSha256',
    'candidateMaxStage0DebitLamports', 'candidateState', 'candidateRevision',
    'candidateCreatedAtUnixMs', 'candidateExpiresAtUnixMs', 'candidateStateChangedAtUnixMs',
    'candidateIssuanceAttemptId', 'candidateIssuedApprovalId', 'candidateFailureCode',
    'approvalSchemaVersion', 'approvalId', 'approvalProjectWalletId', 'approvalTenantId',
    'approvalDigest', 'approvalRunId', 'approvalProjectWalletAddress', 'approvalReviewDigest',
    'approvalMessageSha256', 'approvalMaxStage0DebitLamports', 'approvalExpiresAtUnixMs',
    'approvalState', 'approvalRevision', 'approvalIssuedAtUnixMs', 'approvalStateChangedAtUnixMs',
    'approvalConsumptionId', 'approvalFailureCode',
    'walletId', 'walletTenantId', 'walletPublicAddress', 'activeTenantId', 'activeTenantStatus',
    'snapshotEventsJson', 'inventoryEventsJson', 'artifactEventsJson',
  ] as const;
  const numberNames = ['headerSchemaVersion', 'candidateSchemaVersion', 'approvalSchemaVersion'] as const;
  const nullableNames = [
    'candidateIssuanceAttemptId', 'candidateIssuedApprovalId', 'candidateFailureCode',
    'approvalConsumptionId', 'approvalFailureCode',
  ] as const;
  if (!isPlainDataRecord(value) || !hasExactKeys(value, keys) ||
    !valuesAreNumbers(value, numberNames) || !valuesAreNullableStrings(value, nullableNames) ||
    !valuesAreStrings(value, keys.filter((key) => !numberNames.includes(
      key as (typeof numberNames)[number],
    ) && !nullableNames.includes(key as (typeof nullableNames)[number])))
  ) {
    return null;
  }
  return value as unknown as EvidenceDatabaseRow;
}

function parseJsonArray(value: string): readonly unknown[] | null {
  if (value.length === 0 || value.length > MAX_EVENT_CHAIN_JSON_LENGTH) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isExactArray(parsed) && parsed.length <= MAX_EVENT_CHAIN_LENGTH ? parsed : null;
  } catch {
    return null;
  }
}

function snapshotEventRowFrom(value: unknown): SnapshotEventDatabaseRow | null {
  const keys = [
    'snapshotEventId', 'schemaVersion', 'projectWalletId', 'tenantId', 'candidateId', 'approvalId',
    'approvalDigest', 'runId', 'projectWalletAddress', 'snapshotCanonicalJson', 'snapshotDigest',
    'state', 'revision', 'stateChangedAtUnixMs', 'assetInventoryObservationDigest',
    'assetInventoryObservedAtUnixMs', 'approvedMessageRevalidationProofDigest',
    'freshDynamicReviewDigest', 'durableCleanStateDigest', 'dirtyStateDigest',
    'executionObservationDigest',
  ] as const;
  const nullableNames = [
    'approvedMessageRevalidationProofDigest', 'freshDynamicReviewDigest',
    'durableCleanStateDigest', 'dirtyStateDigest', 'executionObservationDigest',
  ] as const;
  if (!isPlainDataRecord(value) || !hasExactKeys(value, keys) ||
    typeof value.schemaVersion !== 'number' || !Number.isSafeInteger(value.schemaVersion) ||
    !valuesAreNullableStrings(value, nullableNames) ||
    !valuesAreStrings(value, keys.filter((key) => key !== 'schemaVersion' &&
      !nullableNames.includes(key as (typeof nullableNames)[number])))
  ) {
    return null;
  }
  return value as unknown as SnapshotEventDatabaseRow;
}

function inventoryEventRowFrom(value: unknown): InventoryEventDatabaseRow | null {
  const keys = [
    'walletAssetInventoryEvidenceEventId', 'schemaVersion', 'projectWalletId', 'tenantId',
    'candidateId', 'approvalId', 'approvalDigest', 'runId', 'projectWalletAddress',
    'inventoryKind', 'inventoryCanonicalJson', 'inventoryDigest', 'observedAtUnixMs',
    'observedSlot', 'revision',
  ] as const;
  if (!isPlainDataRecord(value) || !hasExactKeys(value, keys) ||
    typeof value.schemaVersion !== 'number' || !Number.isSafeInteger(value.schemaVersion) ||
    !valuesAreStrings(value, keys.filter((key) => key !== 'schemaVersion'))
  ) {
    return null;
  }
  return value as unknown as InventoryEventDatabaseRow;
}

function artifactEventRowFrom(value: unknown): ArtifactEventDatabaseRow | null {
  const keys = [
    'runArtifactEvidenceEventId', 'schemaVersion', 'projectWalletId', 'tenantId',
    'candidateId', 'approvalId', 'approvalDigest', 'runId', 'projectWalletAddress',
    'artifactEvidenceKind', 'artifactEvidenceCanonicalJson', 'artifactEvidenceDigest',
    'preReadinessScopeDigest', 'observedAtUnixMs', 'observedSlot', 'revision',
  ] as const;
  if (!isPlainDataRecord(value) || !hasExactKeys(value, keys) ||
    typeof value.schemaVersion !== 'number' || !Number.isSafeInteger(value.schemaVersion) ||
    !valuesAreStrings(value, keys.filter((key) => key !== 'schemaVersion'))
  ) {
    return null;
  }
  return value as unknown as ArtifactEventDatabaseRow;
}

function parseCanonicalJson(value: unknown): UnknownRecord | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isPlainDataRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function decodeCanonicalRunStateSnapshotJson(
  value: unknown,
): CappedInitialLiquidityStage0RunStateSnapshot | null {
  const parsed = parseCanonicalJson(value);
  if (parsed === null || !hasExactKeys(parsed, [
    'approvalDigest', 'approvalId', 'artifactRefs', 'assetInventoryObservationDigest',
    'assetInventoryObservedAtUnixMs', 'candidateId', 'kind', 'projectWalletAddress',
    'projectWalletId', 'revision', 'runId', 'schemaVersion', 'state', 'stateChangedAtUnixMs',
    'tenantId',
  ]) || !isPlainDataRecord(parsed.artifactRefs) || !hasExactKeys(parsed.artifactRefs, [
    'approvedMessageRevalidationProofDigest', 'dirtyStateDigest', 'durableCleanStateDigest',
    'executionObservationDigest', 'freshDynamicReviewDigest',
  ]) || typeof parsed.schemaVersion !== 'number' || typeof parsed.kind !== 'string' ||
    typeof parsed.tenantId !== 'string' || typeof parsed.projectWalletId !== 'string' ||
    typeof parsed.projectWalletAddress !== 'string' || typeof parsed.runId !== 'string' ||
    typeof parsed.candidateId !== 'string' || typeof parsed.approvalId !== 'string' ||
    typeof parsed.approvalDigest !== 'string' || typeof parsed.state !== 'string' ||
    typeof parsed.assetInventoryObservationDigest !== 'string'
  ) {
    return null;
  }
  const revision = strictDecimalBigint(parsed.revision);
  const stateChangedAtUnixMs = strictDecimalBigint(parsed.stateChangedAtUnixMs);
  const assetInventoryObservedAtUnixMs = strictDecimalBigint(parsed.assetInventoryObservedAtUnixMs);
  const refs = parsed.artifactRefs;
  if (revision === null || stateChangedAtUnixMs === null || assetInventoryObservedAtUnixMs === null ||
    !validNullableString(refs.approvedMessageRevalidationProofDigest) ||
    !validNullableString(refs.freshDynamicReviewDigest) ||
    !validNullableString(refs.durableCleanStateDigest) ||
    !validNullableString(refs.dirtyStateDigest) ||
    !validNullableString(refs.executionObservationDigest)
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

function decodeCanonicalInventoryJson(
  value: unknown,
): CappedInitialLiquidityStage0WalletAssetInventorySnapshot | null {
  const parsed = parseCanonicalJson(value);
  if (parsed === null || !hasExactKeys(parsed, [
    'kind', 'observedAtUnixMs', 'observedSlot', 'programObservations', 'projectWalletAddress',
    'schemaVersion',
  ]) || typeof parsed.schemaVersion !== 'number' || typeof parsed.kind !== 'string' ||
    typeof parsed.projectWalletAddress !== 'string' || !isExactArray(parsed.programObservations) ||
    parsed.programObservations.length !== 2
  ) {
    return null;
  }
  const observedAtUnixMs = strictDecimalBigint(parsed.observedAtUnixMs);
  const observedSlot = strictDecimalBigint(parsed.observedSlot);
  if (observedAtUnixMs === null || observedSlot === null) return null;

  const programs = parsed.programObservations.map((rawProgram) => {
    if (!isPlainDataRecord(rawProgram) || !hasExactKeys(rawProgram, [
      'accounts', 'contextBlockTimeUnixMs', 'contextSlot', 'enumeratedAccountCount',
      'enumerationStatus', 'program', 'programId',
    ]) || !isExactArray(rawProgram.accounts) ||
      typeof rawProgram.program !== 'string' || typeof rawProgram.programId !== 'string' ||
      typeof rawProgram.enumerationStatus !== 'string' ||
      typeof rawProgram.enumeratedAccountCount !== 'number' ||
      !Number.isSafeInteger(rawProgram.enumeratedAccountCount)
    ) {
      return null;
    }
    const contextSlot = strictDecimalBigint(rawProgram.contextSlot);
    const contextBlockTimeUnixMs = strictDecimalBigint(rawProgram.contextBlockTimeUnixMs);
    if (contextSlot === null || contextBlockTimeUnixMs === null) return null;
    const accounts = rawProgram.accounts.map((rawAccount) => {
      if (!isPlainDataRecord(rawAccount) || !hasExactKeys(rawAccount, [
        'accountDataDigest', 'accountDataLengthBytes', 'address', 'amountBaseUnits',
        'closeAuthorityAddress', 'delegateAddress', 'delegatedAmountBaseUnits', 'isNative',
        'lamports', 'mintAddress', 'ownerAddress', 'state',
      ]) || typeof rawAccount.address !== 'string' || typeof rawAccount.mintAddress !== 'string' ||
        typeof rawAccount.ownerAddress !== 'string' || typeof rawAccount.state !== 'string' ||
        typeof rawAccount.lamports !== 'string' || typeof rawAccount.accountDataDigest !== 'string' ||
        typeof rawAccount.accountDataLengthBytes !== 'number' ||
        !Number.isSafeInteger(rawAccount.accountDataLengthBytes) ||
        !validNullableString(rawAccount.delegateAddress) ||
        !validNullableString(rawAccount.closeAuthorityAddress) ||
        typeof rawAccount.isNative !== 'boolean'
      ) {
        return null;
      }
      const amountBaseUnits = strictDecimalBigint(rawAccount.amountBaseUnits);
      const delegatedAmountBaseUnits = strictDecimalBigint(rawAccount.delegatedAmountBaseUnits);
      const lamports = strictDecimalBigint(rawAccount.lamports);
      if (amountBaseUnits === null || delegatedAmountBaseUnits === null || lamports === null) return null;
      return {
        address: rawAccount.address,
        mintAddress: rawAccount.mintAddress,
        ownerAddress: rawAccount.ownerAddress,
        amountBaseUnits,
        state: rawAccount.state,
        lamports,
        accountDataDigest: rawAccount.accountDataDigest,
        accountDataLengthBytes: rawAccount.accountDataLengthBytes,
        delegateAddress: rawAccount.delegateAddress,
        delegatedAmountBaseUnits,
        closeAuthorityAddress: rawAccount.closeAuthorityAddress,
        isNative: rawAccount.isNative,
      };
    });
    if (accounts.some((account) => account === null)) return null;
    return {
      program: rawProgram.program,
      programId: rawProgram.programId,
      enumerationStatus: rawProgram.enumerationStatus,
      contextSlot,
      contextBlockTimeUnixMs,
      enumeratedAccountCount: rawProgram.enumeratedAccountCount,
      accounts,
    };
  });
  if (programs.some((program) => program === null)) return null;
  const [legacy, token2022] = programs;
  if (legacy === undefined || token2022 === undefined || legacy === null || token2022 === null) return null;
  const snapshot = canonicalizeCappedInitialLiquidityStage0WalletAssetInventory({
    schemaVersion: parsed.schemaVersion,
    kind: parsed.kind,
    projectWalletAddress: parsed.projectWalletAddress,
    observedAtUnixMs,
    observedSlot,
    programObservations: [legacy, token2022],
  });
  const serialized = snapshot === null
    ? null
    : serializeCappedInitialLiquidityStage0WalletAssetInventory(snapshot);
  return snapshot === null || serialized !== value ? null : snapshot;
}

function decodeCanonicalArtifactJson(
  value: unknown,
): CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot | null {
  const parsed = parseCanonicalJson(value);
  if (parsed === null || !hasExactKeys(parsed, [
    'artifacts', 'kind', 'observedAtUnixMs', 'observedSlot', 'schemaVersion', 'scope', 'scopeDigest',
  ]) || typeof parsed.schemaVersion !== 'number' || typeof parsed.kind !== 'string' ||
    typeof parsed.scopeDigest !== 'string' || !isPlainDataRecord(parsed.scope) ||
    !hasExactKeys(parsed.scope, [
      'approvalDigest', 'approvalExpiresAtUnixMs', 'approvalId', 'approvalIssuedAtUnixMs',
      'candidateId', 'kind', 'maxStage0DebitLamports', 'originalMessageSha256',
      'originalReviewDigest', 'projectWalletAddress', 'projectWalletId', 'runId', 'schemaVersion',
      'tenantId',
    ]) || !isExactArray(parsed.artifacts)
  ) {
    return null;
  }
  const observedAtUnixMs = strictDecimalBigint(parsed.observedAtUnixMs);
  const observedSlot = strictDecimalBigint(parsed.observedSlot);
  const approvalIssuedAtUnixMs = strictDecimalBigint(parsed.scope.approvalIssuedAtUnixMs);
  const approvalExpiresAtUnixMs = strictDecimalBigint(parsed.scope.approvalExpiresAtUnixMs);
  const maxStage0DebitLamports = strictDecimalBigint(parsed.scope.maxStage0DebitLamports);
  if (observedAtUnixMs === null || observedSlot === null || approvalIssuedAtUnixMs === null ||
    approvalExpiresAtUnixMs === null || maxStage0DebitLamports === null ||
    typeof parsed.scope.schemaVersion !== 'number' || typeof parsed.scope.kind !== 'string' ||
    typeof parsed.scope.candidateId !== 'string' || typeof parsed.scope.approvalId !== 'string' ||
    typeof parsed.scope.approvalDigest !== 'string' || typeof parsed.scope.tenantId !== 'string' ||
    typeof parsed.scope.projectWalletId !== 'string' || typeof parsed.scope.projectWalletAddress !== 'string' ||
    typeof parsed.scope.runId !== 'string' || typeof parsed.scope.originalReviewDigest !== 'string' ||
    typeof parsed.scope.originalMessageSha256 !== 'string'
  ) {
    return null;
  }
  const artifacts = parsed.artifacts.map((rawArtifact) => {
    if (!isPlainDataRecord(rawArtifact) || !hasExactKeys(rawArtifact, [
      'artifactType', 'correlation', 'expectedArtifactReference', 'observedArtifactDigest',
      'observedArtifactReference',
    ]) || typeof rawArtifact.artifactType !== 'string' ||
      typeof rawArtifact.correlation !== 'string' ||
      !validNullableString(rawArtifact.observedArtifactDigest)
    ) {
      return null;
    }
    const reference = (rawReference: unknown) => {
      if (rawReference === null) return null;
      if (!isPlainDataRecord(rawReference) || !hasExactKeys(rawReference, ['kind', 'value']) ||
        typeof rawReference.kind !== 'string' || typeof rawReference.value !== 'string'
      ) {
        return undefined;
      }
      return { kind: rawReference.kind, value: rawReference.value };
    };
    const expectedArtifactReference = reference(rawArtifact.expectedArtifactReference);
    const observedArtifactReference = reference(rawArtifact.observedArtifactReference);
    if (expectedArtifactReference === undefined || observedArtifactReference === undefined) return null;
    return {
      artifactType: rawArtifact.artifactType,
      correlation: rawArtifact.correlation,
      expectedArtifactReference,
      observedArtifactReference,
      observedArtifactDigest: rawArtifact.observedArtifactDigest,
    };
  });
  if (artifacts.some((artifact) => artifact === null)) return null;
  const snapshot = canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence({
    schemaVersion: parsed.schemaVersion,
    kind: parsed.kind,
    scope: {
      schemaVersion: parsed.scope.schemaVersion,
      kind: parsed.scope.kind,
      candidateId: parsed.scope.candidateId,
      approvalId: parsed.scope.approvalId,
      approvalDigest: parsed.scope.approvalDigest,
      approvalIssuedAtUnixMs,
      approvalExpiresAtUnixMs,
      tenantId: parsed.scope.tenantId,
      projectWalletId: parsed.scope.projectWalletId,
      projectWalletAddress: parsed.scope.projectWalletAddress,
      runId: parsed.scope.runId,
      originalReviewDigest: parsed.scope.originalReviewDigest,
      originalMessageSha256: parsed.scope.originalMessageSha256,
      maxStage0DebitLamports,
    },
    scopeDigest: parsed.scopeDigest,
    observedAtUnixMs,
    observedSlot,
    artifacts,
  });
  const serialized = snapshot === null
    ? null
    : serializeCappedInitialLiquidityStage0RunArtifactEvidence(snapshot);
  return snapshot === null || serialized !== value ? null : snapshot;
}

function exactHeaderScopeMatches(
  row: EvidenceDatabaseRow,
  context: EvidenceLookupContext,
): boolean {
  return row.headerSchemaVersion === CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION &&
    validIdentifier(row.runStateId) &&
    validIdentifier(row.headerCandidateId) &&
    validIdentifier(row.headerApprovalId) &&
    validIdentifier(row.headerProjectWalletId) &&
    validIdentifier(row.headerTenantId) &&
    validRunId(row.headerRunId) &&
    row.headerProjectWalletId === context.projectWalletId &&
    row.headerTenantId === context.tenantId &&
    row.headerRunId === context.runId &&
    row.walletId === context.projectWalletId &&
    row.walletTenantId === context.tenantId &&
    row.walletPublicAddress === row.headerProjectWalletAddress &&
    row.activeTenantId === context.tenantId &&
    row.activeTenantStatus === 'ACTIVE';
}

type ScopeRehydration =
  | Readonly<{ status: 'READY'; scope: CappedInitialLiquidityStage0CanonicalPreReadinessScope }>
  | Readonly<{ status: 'APPROVAL_NOT_LIVE' | 'INVALID' }>;

function reviewedCandidateScopeMatchesRow(
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope,
  row: EvidenceDatabaseRow,
): boolean {
  return scope.runId === row.candidateRunId &&
    scope.projectWalletAddress === row.candidateProjectWalletAddress &&
    scope.reviewDigest === row.candidateReviewDigest &&
    scope.messageSha256 === row.candidateMessageSha256 &&
    scope.maxStage0DebitLamports === strictDecimalBigint(row.candidateMaxStage0DebitLamports);
}

async function rehydrateReviewedCandidateScope(
  row: EvidenceDatabaseRow,
  context: EvidenceLookupContext,
  databaseNowUnixMs: bigint,
): Promise<CappedInitialLiquidityStage0ReviewedApprovalScope | null> {
  const candidateMaxStage0DebitLamports = strictDecimalBigint(row.candidateMaxStage0DebitLamports);
  const candidateRevision = strictDecimalBigint(row.candidateRevision);
  const candidateCreatedAtUnixMs = strictDecimalBigint(row.candidateCreatedAtUnixMs);
  const candidateExpiresAtUnixMs = strictDecimalBigint(row.candidateExpiresAtUnixMs);
  const candidateStateChangedAtUnixMs = strictDecimalBigint(row.candidateStateChangedAtUnixMs);
  if (
    row.candidateSchemaVersion !== 1 ||
    row.candidateId !== row.headerCandidateId ||
    row.candidateProjectWalletId !== context.projectWalletId ||
    row.candidateTenantId !== context.tenantId ||
    row.candidateRunId !== context.runId ||
    row.candidateProjectWalletAddress !== row.headerProjectWalletAddress ||
    row.candidateState !== 'ISSUED' ||
    candidateRevision !== 2n ||
    !validIdentifier(row.candidateIssuanceAttemptId) ||
    row.candidateIssuedApprovalId !== row.headerApprovalId ||
    row.candidateFailureCode !== null ||
    candidateMaxStage0DebitLamports === null ||
    !validTimestamp(candidateCreatedAtUnixMs) ||
    !validTimestamp(candidateExpiresAtUnixMs) ||
    !validTimestamp(candidateStateChangedAtUnixMs) ||
    candidateCreatedAtUnixMs > databaseNowUnixMs ||
    candidateStateChangedAtUnixMs > databaseNowUnixMs ||
    candidateExpiresAtUnixMs <= candidateCreatedAtUnixMs ||
    candidateExpiresAtUnixMs - candidateCreatedAtUnixMs > MAX_REVIEWED_CANDIDATE_TTL_MS ||
    candidateStateChangedAtUnixMs < candidateCreatedAtUnixMs ||
    row.candidateReviewedInputJson.length === 0 ||
    row.candidateReviewedInputJson.length > MAX_REVIEWED_INPUT_JSON_LENGTH
  ) {
    return null;
  }
  const input = deserializeCappedInitialLiquidityStage0ReviewedCandidateInput(row.candidateReviewedInputJson);
  const canonicalInput = input === null
    ? null
    : serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  const inputDigest = input === null
    ? null
    : digestCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  if (input === null || canonicalInput !== row.candidateReviewedInputJson ||
    inputDigest !== row.candidateReviewedInputDigest
  ) {
    return null;
  }
  try {
    const prepared = await prepareCappedInitialLiquidityStage0Approval(input);
    return prepared.status !== 'READY' || prepared.scope === null ||
        !reviewedCandidateScopeMatchesRow(prepared.scope, row)
      ? null
      : prepared.scope;
  } catch {
    return null;
  }
}

async function rehydratePreReadinessScope(
  row: EvidenceDatabaseRow,
  context: EvidenceLookupContext,
  databaseNowUnixMs: bigint,
): Promise<ScopeRehydration> {
  const candidateScope = await rehydrateReviewedCandidateScope(row, context, databaseNowUnixMs);
  const approvalMaxStage0DebitLamports = strictDecimalBigint(row.approvalMaxStage0DebitLamports);
  const approvalExpiresAtUnixMs = strictDecimalBigint(row.approvalExpiresAtUnixMs);
  const approvalRevision = strictDecimalBigint(row.approvalRevision);
  const approvalIssuedAtUnixMs = strictDecimalBigint(row.approvalIssuedAtUnixMs);
  const approvalStateChangedAtUnixMs = strictDecimalBigint(row.approvalStateChangedAtUnixMs);
  if (
    candidateScope === null ||
    row.approvalSchemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION ||
    row.approvalId !== row.headerApprovalId ||
    row.approvalProjectWalletId !== context.projectWalletId ||
    row.approvalTenantId !== context.tenantId ||
    row.approvalRunId !== context.runId ||
    row.approvalProjectWalletAddress !== row.headerProjectWalletAddress ||
    row.approvalReviewDigest !== candidateScope.reviewDigest ||
    row.approvalMessageSha256 !== candidateScope.messageSha256 ||
    approvalMaxStage0DebitLamports !== candidateScope.maxStage0DebitLamports ||
    row.approvalDigest !== row.headerApprovalDigest ||
    !validTimestamp(approvalExpiresAtUnixMs) ||
    !validTimestamp(approvalIssuedAtUnixMs) ||
    !validTimestamp(approvalStateChangedAtUnixMs) ||
    approvalIssuedAtUnixMs > databaseNowUnixMs ||
    approvalStateChangedAtUnixMs !== approvalIssuedAtUnixMs ||
    approvalExpiresAtUnixMs <= approvalIssuedAtUnixMs ||
    approvalExpiresAtUnixMs - approvalIssuedAtUnixMs > MAX_APPROVAL_ISSUANCE_TTL_MS
  ) {
    return Object.freeze({ status: 'INVALID' });
  }
  if (
    row.approvalState !== 'PENDING' ||
    approvalRevision !== 0n ||
    row.approvalConsumptionId !== null ||
    row.approvalFailureCode !== null ||
    approvalExpiresAtUnixMs <= databaseNowUnixMs
  ) {
    return Object.freeze({ status: 'APPROVAL_NOT_LIVE' });
  }

  const approval = approvalFromCappedInitialLiquidityStage0ReviewedScope(
    candidateScope,
    row.approvalId,
    approvalExpiresAtUnixMs,
  );
  const approvalDigest = approval === null
    ? null
    : digestCappedInitialLiquidityStage0ApprovalPayload(approval);
  if (approval === null || approvalDigest === null || approvalDigest !== row.approvalDigest) {
    return Object.freeze({ status: 'INVALID' });
  }
  const prepared = prepareCappedInitialLiquidityStage0PreReadinessScope({
    candidate: {
      candidateId: row.candidateId,
      projectWalletId: row.candidateProjectWalletId,
      approvedByTenantId: row.candidateTenantId,
      state: 'ISSUED',
      runId: row.candidateRunId,
      projectWalletAddress: row.candidateProjectWalletAddress,
      reviewDigest: row.candidateReviewDigest,
      messageSha256: row.candidateMessageSha256,
      maxStage0DebitLamports: candidateScope.maxStage0DebitLamports,
      issuedApprovalId: row.candidateIssuedApprovalId,
      failureCode: null,
    },
    approval: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
      approval,
      approvalDigest,
      state: 'PENDING',
      revision: 0n,
      issuedAtUnixMs: approvalIssuedAtUnixMs,
      stateChangedAtUnixMs: approvalStateChangedAtUnixMs,
      consumptionId: null,
      failureCode: null,
    },
    activeScope: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
      tenantId: context.tenantId,
      projectWalletId: context.projectWalletId,
      projectWalletAddress: row.headerProjectWalletAddress,
      runId: context.runId,
      state: 'ACTIVE',
    },
  });
  return prepared.report.status !== 'SCOPE_BOUND' || prepared.scope === null ||
      prepared.scopeDigest === null || prepared.report.executionAuthorization !== 'NOT_GRANTED' ||
      prepared.report.signingAuthorization !== 'NOT_GRANTED' ||
      prepared.report.broadcastAuthorization !== 'NOT_GRANTED' || prepared.report.blockers.length !== 0
    ? Object.freeze({ status: 'INVALID' })
    : Object.freeze({ status: 'READY', scope: prepared.scope });
}

function snapshotMatchesEventProjection(
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot,
  event: SnapshotEventDatabaseRow,
): boolean {
  const revision = strictDecimalBigint(event.revision);
  const stateChangedAtUnixMs = strictDecimalBigint(event.stateChangedAtUnixMs);
  const assetInventoryObservedAtUnixMs = strictDecimalBigint(event.assetInventoryObservedAtUnixMs);
  const digest = digestCappedInitialLiquidityStage0RunStateSnapshot(snapshot);
  return event.schemaVersion === CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION &&
    validIdentifier(event.snapshotEventId) && revision !== null && stateChangedAtUnixMs !== null &&
    assetInventoryObservedAtUnixMs !== null && digest !== null && event.snapshotDigest === digest &&
    snapshot.projectWalletId === event.projectWalletId && snapshot.tenantId === event.tenantId &&
    snapshot.candidateId === event.candidateId && snapshot.approvalId === event.approvalId &&
    snapshot.approvalDigest === event.approvalDigest && snapshot.runId === event.runId &&
    snapshot.projectWalletAddress === event.projectWalletAddress && snapshot.state === event.state &&
    snapshot.revision === revision && snapshot.stateChangedAtUnixMs === stateChangedAtUnixMs &&
    snapshot.assetInventoryObservationDigest === event.assetInventoryObservationDigest &&
    snapshot.assetInventoryObservedAtUnixMs === assetInventoryObservedAtUnixMs &&
    snapshot.artifactRefs.approvedMessageRevalidationProofDigest ===
      event.approvedMessageRevalidationProofDigest &&
    snapshot.artifactRefs.freshDynamicReviewDigest === event.freshDynamicReviewDigest &&
    snapshot.artifactRefs.durableCleanStateDigest === event.durableCleanStateDigest &&
    snapshot.artifactRefs.dirtyStateDigest === event.dirtyStateDigest &&
    snapshot.artifactRefs.executionObservationDigest === event.executionObservationDigest;
}

function snapshotMatchesHeader(
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot,
  row: EvidenceDatabaseRow,
): boolean {
  return snapshot.projectWalletId === row.headerProjectWalletId &&
    snapshot.tenantId === row.headerTenantId && snapshot.candidateId === row.headerCandidateId &&
    snapshot.approvalId === row.headerApprovalId && snapshot.approvalDigest === row.headerApprovalDigest &&
    snapshot.runId === row.headerRunId && snapshot.projectWalletAddress === row.headerProjectWalletAddress;
}

function rehydrateRunStateChain(
  rawEvents: readonly unknown[],
  row: EvidenceDatabaseRow,
  context: EvidenceLookupContext,
  databaseNowUnixMs: bigint,
): RehydratedRunStateChain | null {
  if (rawEvents.length === 0) return null;
  let current: CappedInitialLiquidityStage0RunStateSnapshot | null = null;
  let latestDigest: string | null = null;
  for (let index = 0; index < rawEvents.length; index += 1) {
    const event = snapshotEventRowFrom(rawEvents[index]);
    if (event === null) return null;
    const snapshot = decodeCanonicalRunStateSnapshotJson(event.snapshotCanonicalJson);
    const revision = strictDecimalBigint(event.revision);
    if (snapshot === null || revision === null || revision !== BigInt(index) ||
      !snapshotMatchesEventProjection(snapshot, event) || !snapshotMatchesHeader(snapshot, row) ||
      snapshot.projectWalletId !== context.projectWalletId || snapshot.tenantId !== context.tenantId ||
      snapshot.runId !== context.runId
    ) {
      return null;
    }
    const digest = digestCappedInitialLiquidityStage0RunStateSnapshot(snapshot);
    if (digest === null) return null;
    if (current === null) {
      if (snapshot.revision !== 0n || snapshot.state !== 'UNASSESSED') return null;
      current = snapshot;
      latestDigest = digest;
      continue;
    }
    const expected = bindingForCappedInitialLiquidityStage0RunStateSnapshot(current);
    const transition = expected === null
      ? null
      : transitionCappedInitialLiquidityStage0RunState({
        current,
        expected,
        next: snapshot,
        nowUnixMs: snapshot.stateChangedAtUnixMs,
      });
    if (transition?.status !== 'TRANSITION_READY') return null;
    current = snapshot;
    latestDigest = digest;
  }
  if (current === null || latestDigest === null) return null;
  const expected = bindingForCappedInitialLiquidityStage0RunStateSnapshot(current);
  const inspection = expected === null
    ? null
    : inspectCappedInitialLiquidityStage0RunState({
      snapshot: current,
      expected,
      nowUnixMs: databaseNowUnixMs,
    });
  return inspection === null || inspection.status === 'BLOCKED'
    ? null
    : Object.freeze({ latest: current, latestDigest, inspection });
}

function inventoryEventMatchesHeader(
  event: InventoryEventDatabaseRow,
  row: EvidenceDatabaseRow,
): boolean {
  return event.schemaVersion === CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION &&
    validIdentifier(event.walletAssetInventoryEvidenceEventId) &&
    event.projectWalletId === row.headerProjectWalletId && event.tenantId === row.headerTenantId &&
    event.candidateId === row.headerCandidateId && event.approvalId === row.headerApprovalId &&
    event.approvalDigest === row.headerApprovalDigest && event.runId === row.headerRunId &&
    event.projectWalletAddress === row.headerProjectWalletAddress &&
    event.inventoryKind === CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND;
}

function inventoryAssessmentIsCurrent(
  assessment: CappedInitialLiquidityStage0WalletAssetInventoryAssessmentReport,
): boolean {
  return assessment.blockers.every((item) => item.code === 'TOKEN_ACCOUNTS_OBSERVED');
}

function rehydrateInventoryChain(
  rawEvents: readonly unknown[],
  row: EvidenceDatabaseRow,
  databaseNowUnixMs: bigint,
): RehydratedInventoryChain | null {
  if (rawEvents.length === 0) return null;
  let latest: CappedInitialLiquidityStage0WalletAssetInventorySnapshot | null = null;
  let latestDigest: string | null = null;
  let latestRevision: bigint | null = null;
  for (let index = 0; index < rawEvents.length; index += 1) {
    const event = inventoryEventRowFrom(rawEvents[index]);
    if (event === null || !inventoryEventMatchesHeader(event, row)) return null;
    const revision = strictDecimalBigint(event.revision);
    const observedAtUnixMs = strictDecimalBigint(event.observedAtUnixMs);
    const observedSlot = strictDecimalBigint(event.observedSlot);
    const inventory = decodeCanonicalInventoryJson(event.inventoryCanonicalJson);
    const digest = inventory === null
      ? null
      : digestCappedInitialLiquidityStage0WalletAssetInventory(inventory);
    if (revision === null || observedAtUnixMs === null || observedSlot === null || inventory === null ||
      digest === null || revision !== BigInt(index) || event.inventoryDigest !== digest ||
      inventory.projectWalletAddress !== row.headerProjectWalletAddress ||
      inventory.observedAtUnixMs !== observedAtUnixMs || inventory.observedSlot !== observedSlot
    ) {
      return null;
    }
    latest = inventory;
    latestDigest = digest;
    latestRevision = revision;
  }
  if (latest === null || latestDigest === null || latestRevision === null) return null;
  const assessment = assessCappedInitialLiquidityStage0WalletAssetInventory({
    inventory: latest,
    trustedNowUnixMs: databaseNowUnixMs,
  });
  return !inventoryAssessmentIsCurrent(assessment)
    ? null
    : Object.freeze({ latest, latestDigest, latestRevision, assessment });
}

function artifactEventMatchesHeader(
  event: ArtifactEventDatabaseRow,
  row: EvidenceDatabaseRow,
): boolean {
  return event.schemaVersion === CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION &&
    validIdentifier(event.runArtifactEvidenceEventId) &&
    event.projectWalletId === row.headerProjectWalletId && event.tenantId === row.headerTenantId &&
    event.candidateId === row.headerCandidateId && event.approvalId === row.headerApprovalId &&
    event.approvalDigest === row.headerApprovalDigest && event.runId === row.headerRunId &&
    event.projectWalletAddress === row.headerProjectWalletAddress &&
    event.artifactEvidenceKind === CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND;
}

function artifactInspectionIsExpectedDiagnostic(
  inspection: CappedInitialLiquidityStage0RunArtifactEvidenceInspectionReport,
): boolean {
  return inspection.status === 'DIAGNOSTIC_ONLY' ||
    (inspection.status === 'BLOCKED' && inspection.blockers.length > 0 &&
      inspection.blockers.every((item) => item.code === 'UNEXPECTED_ARTIFACT_OBSERVED'));
}

function rehydrateArtifactChain(
  rawEvents: readonly unknown[],
  row: EvidenceDatabaseRow,
  expectedScope: CappedInitialLiquidityStage0CanonicalPreReadinessScope,
  databaseNowUnixMs: bigint,
): RehydratedArtifactChain | null {
  if (rawEvents.length === 0) return null;
  let latestDigest: string | null = null;
  let latestRevision: bigint | null = null;
  let latestInspection: CappedInitialLiquidityStage0RunArtifactEvidenceInspectionReport | null = null;
  for (let index = 0; index < rawEvents.length; index += 1) {
    const event = artifactEventRowFrom(rawEvents[index]);
    if (event === null || !artifactEventMatchesHeader(event, row)) return null;
    const revision = strictDecimalBigint(event.revision);
    const observedAtUnixMs = strictDecimalBigint(event.observedAtUnixMs);
    const observedSlot = strictDecimalBigint(event.observedSlot);
    const artifact = decodeCanonicalArtifactJson(event.artifactEvidenceCanonicalJson);
    const digest = artifact === null
      ? null
      : digestCappedInitialLiquidityStage0RunArtifactEvidence(artifact);
    if (revision === null || observedAtUnixMs === null || observedSlot === null || artifact === null ||
      digest === null || revision !== BigInt(index) || event.artifactEvidenceDigest !== digest ||
      artifact.scopeDigest !== event.preReadinessScopeDigest || artifact.observedAtUnixMs !== observedAtUnixMs ||
      artifact.observedSlot !== observedSlot || artifact.observedAtUnixMs > databaseNowUnixMs
    ) {
      return null;
    }
    const inspection = inspectCappedInitialLiquidityStage0RunArtifactEvidence({
      evidence: artifact,
      expectedScope,
    });
    if (!artifactInspectionIsExpectedDiagnostic(inspection)) return null;
    latestDigest = digest;
    latestRevision = revision;
    latestInspection = inspection;
  }
  return latestDigest === null || latestRevision === null || latestInspection === null
    ? null
    : Object.freeze({ latestDigest, latestRevision, latestInspection });
}

function runStateSummary(
  state: RehydratedRunStateChain,
): CappedInitialLiquidityStage0EvidenceRunStateSummary {
  return Object.freeze({
    state: state.latest.state,
    revision: state.latest.revision,
    snapshotDigest: state.latestDigest,
  });
}

function inventorySummary(
  inventory: RehydratedInventoryChain,
): CappedInitialLiquidityStage0EvidenceInventorySummary {
  return Object.freeze({
    status: inventory.assessment.status,
    revision: inventory.latestRevision,
    inventoryDigest: inventory.latestDigest,
    observedAtUnixMs: inventory.latest.observedAtUnixMs,
    observedSlot: inventory.latest.observedSlot,
    legacySplTokenAccountCount: inventory.assessment.legacySplTokenAccountCount,
    token2022TokenAccountCount: inventory.assessment.token2022TokenAccountCount,
  });
}

function artifactSummary(
  artifact: RehydratedArtifactChain,
): CappedInitialLiquidityStage0EvidenceArtifactSummary {
  const inspection = artifact.latestInspection;
  return Object.freeze({
    status: inspection.status,
    revision: artifact.latestRevision,
    evidenceDigest: artifact.latestDigest,
    noneArtifactTypes: Object.freeze([...inspection.noneArtifactTypes]),
    expectedArtifactTypes: Object.freeze([...inspection.expectedArtifactTypes]),
    unexpectedArtifactTypes: Object.freeze([...inspection.unexpectedArtifactTypes]),
  });
}

async function selectExactEvidence(
  queryPort: CappedInitialLiquidityStage0EvidenceReadOnlyQueryPort,
  context: EvidenceLookupContext,
): Promise<readonly unknown[]> {
  return queryPort.$queryRaw<unknown[]>`
    WITH db_clock AS MATERIALIZED (
      SELECT clock_timestamp()::timestamp(3) AS "now"
    ),
    header_rows AS MATERIALIZED (
      SELECT
        (EXTRACT(EPOCH FROM db_clock."now") * 1000)::BIGINT::TEXT AS "databaseNowUnixMs",

        header."runStateId" AS "runStateId",
        header."schemaVersion" AS "headerSchemaVersion",
        header."projectWalletId" AS "headerProjectWalletId",
        header."tenantId" AS "headerTenantId",
        header."candidateId" AS "headerCandidateId",
        header."approvalId" AS "headerApprovalId",
        header."approvalDigest" AS "headerApprovalDigest",
        header."runId" AS "headerRunId",
        header."projectWalletAddress" AS "headerProjectWalletAddress",

        candidate."schemaVersion" AS "candidateSchemaVersion",
        candidate."candidateId" AS "candidateId",
        candidate."projectWalletId" AS "candidateProjectWalletId",
        candidate."approvedByTenantId" AS "candidateTenantId",
        candidate."reviewedInputDigest" AS "candidateReviewedInputDigest",
        candidate."reviewedInputJson" AS "candidateReviewedInputJson",
        candidate."runId" AS "candidateRunId",
        candidate."projectWalletAddress" AS "candidateProjectWalletAddress",
        candidate."reviewDigest" AS "candidateReviewDigest",
        candidate."messageSha256" AS "candidateMessageSha256",
        candidate."maxStage0DebitLamports"::TEXT AS "candidateMaxStage0DebitLamports",
        candidate."state" AS "candidateState",
        candidate."revision"::TEXT AS "candidateRevision",
        (EXTRACT(EPOCH FROM candidate."createdAt") * 1000)::BIGINT::TEXT AS "candidateCreatedAtUnixMs",
        (EXTRACT(EPOCH FROM candidate."expiresAt") * 1000)::BIGINT::TEXT AS "candidateExpiresAtUnixMs",
        (EXTRACT(EPOCH FROM candidate."stateChangedAt") * 1000)::BIGINT::TEXT AS "candidateStateChangedAtUnixMs",
        candidate."issuanceAttemptId" AS "candidateIssuanceAttemptId",
        candidate."issuedApprovalId" AS "candidateIssuedApprovalId",
        candidate."failureCode" AS "candidateFailureCode",

        approval."schemaVersion" AS "approvalSchemaVersion",
        approval."approvalId" AS "approvalId",
        approval."projectWalletId" AS "approvalProjectWalletId",
        approval."approvedByTenantId" AS "approvalTenantId",
        approval."approvalDigest" AS "approvalDigest",
        approval."runId" AS "approvalRunId",
        approval."projectWalletAddress" AS "approvalProjectWalletAddress",
        approval."reviewDigest" AS "approvalReviewDigest",
        approval."messageSha256" AS "approvalMessageSha256",
        approval."maxStage0DebitLamports"::TEXT AS "approvalMaxStage0DebitLamports",
        (EXTRACT(EPOCH FROM approval."expiresAt") * 1000)::BIGINT::TEXT AS "approvalExpiresAtUnixMs",
        approval."state" AS "approvalState",
        approval."revision"::TEXT AS "approvalRevision",
        (EXTRACT(EPOCH FROM approval."issuedAt") * 1000)::BIGINT::TEXT AS "approvalIssuedAtUnixMs",
        (EXTRACT(EPOCH FROM approval."stateChangedAt") * 1000)::BIGINT::TEXT AS "approvalStateChangedAtUnixMs",
        approval."consumptionId" AS "approvalConsumptionId",
        approval."failureCode" AS "approvalFailureCode",

        wallet."id" AS "walletId",
        wallet."tenantId" AS "walletTenantId",
        wallet."publicKey" AS "walletPublicAddress",
        tenant."id" AS "activeTenantId",
        tenant."status" AS "activeTenantStatus"
      FROM "CappedDevnetStage0RunState" AS header
      INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = header."projectWalletId"
      INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
      INNER JOIN "CappedDevnetStage0ReviewedCandidate" AS candidate
        ON candidate."candidateId" = header."candidateId"
      INNER JOIN "CappedDevnetStage0Approval" AS approval
        ON approval."approvalId" = header."approvalId"
      CROSS JOIN db_clock
      WHERE header."projectWalletId" = ${context.projectWalletId}
        AND header."tenantId" = ${context.tenantId}
        AND header."runId" = ${context.runId}
      LIMIT 2
    )
    SELECT
      header_rows.*,
      (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'snapshotEventId', event."snapshotEventId",
          'schemaVersion', event."schemaVersion",
          'projectWalletId', event."projectWalletId",
          'tenantId', event."tenantId",
          'candidateId', event."candidateId",
          'approvalId', event."approvalId",
          'approvalDigest', event."approvalDigest",
          'runId', event."runId",
          'projectWalletAddress', event."projectWalletAddress",
          'snapshotCanonicalJson', event."snapshotCanonicalJson",
          'snapshotDigest', event."snapshotDigest",
          'state', event."state",
          'revision', event."revision"::TEXT,
          'stateChangedAtUnixMs', (EXTRACT(EPOCH FROM event."stateChangedAt") * 1000)::BIGINT::TEXT,
          'assetInventoryObservationDigest', event."assetInventoryObservationDigest",
          'assetInventoryObservedAtUnixMs',
            (EXTRACT(EPOCH FROM event."assetInventoryObservedAt") * 1000)::BIGINT::TEXT,
          'approvedMessageRevalidationProofDigest', event."approvedMessageRevalidationProofDigest",
          'freshDynamicReviewDigest', event."freshDynamicReviewDigest",
          'durableCleanStateDigest', event."durableCleanStateDigest",
          'dirtyStateDigest', event."dirtyStateDigest",
          'executionObservationDigest', event."executionObservationDigest"
        ) ORDER BY event."revision" ASC), '[]'::jsonb)::TEXT
        FROM "CappedDevnetStage0RunStateSnapshotEvent" AS event
        WHERE event."runStateId" = header_rows."runStateId"
      ) AS "snapshotEventsJson",
      (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'walletAssetInventoryEvidenceEventId', event."walletAssetInventoryEvidenceEventId",
          'schemaVersion', event."schemaVersion",
          'projectWalletId', event."projectWalletId",
          'tenantId', event."tenantId",
          'candidateId', event."candidateId",
          'approvalId', event."approvalId",
          'approvalDigest', event."approvalDigest",
          'runId', event."runId",
          'projectWalletAddress', event."projectWalletAddress",
          'inventoryKind', event."inventoryKind",
          'inventoryCanonicalJson', event."inventoryCanonicalJson",
          'inventoryDigest', event."inventoryDigest",
          'observedAtUnixMs', (EXTRACT(EPOCH FROM event."observedAt") * 1000)::BIGINT::TEXT,
          'observedSlot', event."observedSlot",
          'revision', event."revision"::TEXT
        ) ORDER BY event."revision" ASC), '[]'::jsonb)::TEXT
        FROM "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent" AS event
        WHERE event."runStateId" = header_rows."runStateId"
      ) AS "inventoryEventsJson",
      (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'runArtifactEvidenceEventId', event."runArtifactEvidenceEventId",
          'schemaVersion', event."schemaVersion",
          'projectWalletId', event."projectWalletId",
          'tenantId', event."tenantId",
          'candidateId', event."candidateId",
          'approvalId', event."approvalId",
          'approvalDigest', event."approvalDigest",
          'runId', event."runId",
          'projectWalletAddress', event."projectWalletAddress",
          'artifactEvidenceKind', event."artifactEvidenceKind",
          'artifactEvidenceCanonicalJson', event."artifactEvidenceCanonicalJson",
          'artifactEvidenceDigest', event."artifactEvidenceDigest",
          'preReadinessScopeDigest', event."preReadinessScopeDigest",
          'observedAtUnixMs', (EXTRACT(EPOCH FROM event."observedAt") * 1000)::BIGINT::TEXT,
          'observedSlot', event."observedSlot",
          'revision', event."revision"::TEXT
        ) ORDER BY event."revision" ASC), '[]'::jsonb)::TEXT
        FROM "CappedDevnetStage0RunStateRunArtifactEvidenceEvent" AS event
        WHERE event."runStateId" = header_rows."runStateId"
      ) AS "artifactEventsJson"
    FROM header_rows
  `;
}

function found(
  runState: RehydratedRunStateChain,
  inventory: RehydratedInventoryChain,
  artifact: RehydratedArtifactChain,
): CappedInitialLiquidityStage0EvidenceReadResult {
  return Object.freeze({
    status: 'FOUND',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    runState: runStateSummary(runState),
    walletAssetInventory: inventorySummary(inventory),
    runArtifactEvidence: artifactSummary(artifact),
    blockers: Object.freeze([]),
  });
}

/**
 * Create the isolated advisory reader. The returned service retains only the
 * one tagged SELECT reader and accepts no candidate ID, approval ID, JSON,
 * artifact reference, timestamp, or write operation from a caller.
 */
export function createCappedInitialLiquidityStage0EvidenceReadService(
  queryPortInput: CappedInitialLiquidityStage0EvidenceReadOnlyQueryPort | unknown,
): CappedInitialLiquidityStage0EvidenceReadService {
  const queryPort = isReadOnlyQueryPort(queryPortInput) ? queryPortInput : null;
  return Object.freeze({
    async getEvidence(input): Promise<CappedInitialLiquidityStage0EvidenceReadResult> {
      const context = contextFrom(input);
      if (context === null) {
        return blocked(
          'LOOKUP_INPUT_INVALID',
          'Stage 0 evidence lookup requires exactly a canonical tenant, project wallet, and non-current run.',
        );
      }
      if (queryPort === null) {
        return blocked('READ_PORT_INVALID', 'Stage 0 evidence lookup requires a tagged read-only query port.');
      }
      try {
        const rows = await selectExactEvidence(queryPort, context);
        if (!Array.isArray(rows)) {
          return blocked('DURABLE_ROW_INVALID', 'The durable Stage 0 evidence query returned an invalid result.');
        }
        if (rows.length === 0) {
          return blocked('EVIDENCE_NOT_FOUND', 'No durable Stage 0 evidence ledger exists for this wallet and run.');
        }
        if (rows.length !== 1) {
          return blocked('EVIDENCE_AMBIGUOUS', 'The Stage 0 evidence lookup was not uniquely scoped.');
        }
        const row = databaseRowFrom(rows[0]);
        const databaseNowUnixMs = row === null ? null : strictDecimalBigint(row.databaseNowUnixMs);
        if (row === null || !validTimestamp(databaseNowUnixMs)) {
          return blocked('DURABLE_ROW_INVALID', 'The durable Stage 0 evidence row is malformed.');
        }
        if (!exactHeaderScopeMatches(row, context)) {
          return blocked('ACTIVE_SCOPE_INVALID', 'The durable Stage 0 header is not an active exact wallet scope.');
        }
        const scope = await rehydratePreReadinessScope(row, context, databaseNowUnixMs);
        if (scope.status === 'APPROVAL_NOT_LIVE') {
          return blocked('APPROVAL_NOT_LIVE', 'The durable Stage 0 approval is no longer pending and live.');
        }
        if (scope.status !== 'READY') {
          return blocked('DURABLE_SCOPE_INVALID', 'The durable Stage 0 candidate and approval do not form an exact scope.');
        }
        const snapshotEvents = parseJsonArray(row.snapshotEventsJson);
        const inventoryEvents = parseJsonArray(row.inventoryEventsJson);
        const artifactEvents = parseJsonArray(row.artifactEventsJson);
        if (snapshotEvents === null || inventoryEvents === null || artifactEvents === null) {
          return blocked('DURABLE_ROW_INVALID', 'The durable Stage 0 evidence chains are malformed.');
        }
        const runState = rehydrateRunStateChain(snapshotEvents, row, context, databaseNowUnixMs);
        if (runState === null) {
          return blocked(
            'RUN_STATE_CHAIN_INVALID',
            'The complete Stage 0 run-state chain failed canonical or predecessor verification.',
          );
        }
        const inventory = rehydrateInventoryChain(inventoryEvents, row, databaseNowUnixMs);
        if (inventory === null) {
          return blocked(
            'INVENTORY_CURRENT_INVALID',
            'The latest Stage 0 wallet inventory is malformed, future, stale, or internally inconsistent.',
          );
        }
        if (
          inventory.latestDigest !== runState.latest.assetInventoryObservationDigest ||
          inventory.latest.observedAtUnixMs !== runState.latest.assetInventoryObservedAtUnixMs
        ) {
          return blocked(
            'CURRENT_INVENTORY_MISMATCH',
            'The latest wallet inventory does not match the latest Stage 0 run-state record.',
          );
        }
        if (runState.latest.state === 'CLEAN' && inventory.assessment.status !== 'CLEAN') {
          return blocked(
            'RUN_STATE_CURRENT_INVALID',
            'A CLEAN Stage 0 run-state record is not supported by the latest wallet inventory assessment.',
          );
        }
        const artifact = rehydrateArtifactChain(
          artifactEvents,
          row,
          scope.scope,
          databaseNowUnixMs,
        );
        if (artifact === null) {
          return blocked(
            'ARTIFACT_CHAIN_INVALID',
            'The complete Stage 0 artifact diagnostic chain failed canonical scope verification.',
          );
        }
        return found(runState, inventory, artifact);
      } catch {
        return blocked(
          'EVIDENCE_READ_FAILED',
          'The durable Stage 0 evidence read failed closed; no evidence may be relied upon.',
        );
      }
    },
  });
}
