/**
 * Pure, no-I/O durable run-readiness domain contract for capped Devnet Stage
 * 0. A trusted server can issue a short-lived receipt only after it has
 * assessed one exact tenant, project wallet, public address, and run as both
 * fresh and clean. The receipt is data only: it is never an authority to sign
 * or broadcast anything.
 *
 * A future persistence boundary can store the returned record and apply the
 * compare-and-swap instructions exactly. Terminal states never return to
 * READY. Expiry is fail-closed immediately, even before its terminal state is
 * durably written.
 */

import { createHash } from 'node:crypto';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND =
  'CAPPED_DEVNET_STAGE0_DURABLE_RUN_READINESS' as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_RECORD_KIND =
  'CAPPED_DEVNET_STAGE0_DURABLE_RUN_READINESS_RECORD' as const;

/** Receipts are deliberately short lived, even when their source facts match. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_TTL_MS = 300_000n;
/** A freshness assessment cannot have been taken arbitrarily long before issue. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS = 60_000n;

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAX_UNIX_MS = 253_402_300_799_999n;

export type CappedInitialLiquidityStage0RunReadinessEvidence = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND;
  readinessId: string;
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  /** These are literals so an incomplete assessment cannot be represented as READY. */
  freshAtAssessment: true;
  cleanAtAssessment: true;
  /** Digest of the server-owned assessment input, not caller-supplied prose. */
  assessmentDigest: string;
  assessedAtUnixMs: bigint;
  issuedAtUnixMs: bigint;
  expiresAtUnixMs: bigint;
}>;

/**
 * Exact immutable scope a later boundary must match before relying on a
 * receipt. The digest binds the timestamps and both assessment assertions.
 */
export type CappedInitialLiquidityStage0RunReadinessBinding = Readonly<{
  readinessId: string;
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  evidenceDigest: string;
}>;

export type CappedInitialLiquidityStage0RunReadinessState = 'READY' | 'REVOKED' | 'EXPIRED';

export type CappedInitialLiquidityStage0RunReadinessRevocationCode =
  | 'DURABLE_RUN_NO_LONGER_FRESH'
  | 'DURABLE_RUN_NO_LONGER_CLEAN'
  | 'PROJECT_WALLET_SCOPE_CHANGED'
  | 'OPERATOR_REVOKED';

/**
 * This has only primitives and nulls, so a future persistence adapter can map
 * it to columns without accepting a capability or a mutable source object.
 */
export type CappedInitialLiquidityStage0RunReadinessPersistenceRecord = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_RECORD_KIND;
  readinessId: string;
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  assessmentDigest: string;
  evidenceCanonicalJson: string;
  evidenceDigest: string;
  assessedAtUnixMs: bigint;
  issuedAtUnixMs: bigint;
  expiresAtUnixMs: bigint;
  state: CappedInitialLiquidityStage0RunReadinessState;
  revision: bigint;
  stateChangedAtUnixMs: bigint;
  revocationCode: CappedInitialLiquidityStage0RunReadinessRevocationCode | null;
}>;

export type CappedInitialLiquidityStage0RunReadinessRecord = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_RECORD_KIND;
  evidence: CappedInitialLiquidityStage0RunReadinessEvidence;
  /** SHA-256 of the exact canonical evidence serialization. */
  evidenceDigest: string;
  state: CappedInitialLiquidityStage0RunReadinessState;
  /** Incremented exactly once when a READY receipt reaches a terminal state. */
  revision: bigint;
  issuedAtUnixMs: bigint;
  expiresAtUnixMs: bigint;
  stateChangedAtUnixMs: bigint;
  revocationCode: CappedInitialLiquidityStage0RunReadinessRevocationCode | null;
}>;

export type CappedInitialLiquidityStage0RunReadinessBlockerCode =
  | 'INPUT_INVALID'
  | 'EVIDENCE_SCHEMA_INVALID'
  | 'READINESS_ID_INVALID'
  | 'TENANT_ID_INVALID'
  | 'PROJECT_WALLET_ID_INVALID'
  | 'PROJECT_WALLET_ADDRESS_INVALID'
  | 'RUN_ID_INVALID'
  | 'ASSESSMENT_FLAGS_INVALID'
  | 'ASSESSMENT_DIGEST_INVALID'
  | 'ASSESSMENT_TIME_INVALID'
  | 'ISSUED_TIME_INVALID'
  | 'EXPIRY_INVALID'
  | 'ISSUED_TIME_MISMATCH'
  | 'RECORD_SCHEMA_INVALID'
  | 'RECORD_INTEGRITY_MISMATCH'
  | 'RECORD_STATE_INVALID'
  | 'EXPECTED_BINDING_INVALID'
  | 'EXPECTED_BINDING_MISMATCH'
  | 'CURRENT_TIME_INVALID'
  | 'REVOCATION_CODE_INVALID'
  | 'NOT_YET_EXPIRED';

export type CappedInitialLiquidityStage0RunReadinessBlocker = Readonly<{
  code: CappedInitialLiquidityStage0RunReadinessBlockerCode;
  message: string;
}>;

export type CappedInitialLiquidityStage0RunReadinessAtomicWrite = Readonly<{
  readinessId: string;
  evidenceDigest: string;
  expectedState: 'READY';
  expectedRevision: 0n;
  nextRecord: CappedInitialLiquidityStage0RunReadinessRecord;
}>;

export type CappedInitialLiquidityStage0RunReadinessIssueInput = Readonly<{
  evidence: CappedInitialLiquidityStage0RunReadinessEvidence;
  nowUnixMs: bigint;
}>;

export type CappedInitialLiquidityStage0RunReadinessIssueReport = Readonly<{
  status: 'READY' | 'BLOCKED';
  evidence: CappedInitialLiquidityStage0RunReadinessEvidence | null;
  binding: CappedInitialLiquidityStage0RunReadinessBinding | null;
  record: CappedInitialLiquidityStage0RunReadinessRecord | null;
  blockers: readonly CappedInitialLiquidityStage0RunReadinessBlocker[];
}>;

export type CappedInitialLiquidityStage0RunReadinessInspectInput = Readonly<{
  record: CappedInitialLiquidityStage0RunReadinessRecord;
  expected: CappedInitialLiquidityStage0RunReadinessBinding;
  nowUnixMs: bigint;
}>;

/**
 * This report deliberately carries no authorization. READY only means that a
 * future isolated boundary may continue its own checks; it cannot be used as
 * a signing or broadcast request.
 */
export type CappedInitialLiquidityStage0RunReadinessInspectionReport = Readonly<{
  status: CappedInitialLiquidityStage0RunReadinessState | 'BLOCKED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  record: CappedInitialLiquidityStage0RunReadinessRecord | null;
  /** Present only when a READY record has elapsed and must be terminalized. */
  atomicWrite: CappedInitialLiquidityStage0RunReadinessAtomicWrite | null;
  blockers: readonly CappedInitialLiquidityStage0RunReadinessBlocker[];
}>;

export type CappedInitialLiquidityStage0RunReadinessRevokeInput =
  CappedInitialLiquidityStage0RunReadinessInspectInput & Readonly<{
    revocationCode: CappedInitialLiquidityStage0RunReadinessRevocationCode;
  }>;

export type CappedInitialLiquidityStage0RunReadinessExpireInput =
  CappedInitialLiquidityStage0RunReadinessInspectInput;

export type CappedInitialLiquidityStage0RunReadinessTransitionReport = Readonly<{
  status: 'TRANSITION_READY' | 'ALREADY_TERMINAL' | 'BLOCKED';
  outcome: CappedInitialLiquidityStage0RunReadinessState | null;
  atomicWrite: CappedInitialLiquidityStage0RunReadinessAtomicWrite | null;
  blockers: readonly CappedInitialLiquidityStage0RunReadinessBlocker[];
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

function validTimestamp(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n && value <= MAX_UNIX_MS;
}

/** Validate a canonical base58 encoding of exactly 32 public-key bytes. */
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

function freezeBlockers(
  blockers: readonly CappedInitialLiquidityStage0RunReadinessBlocker[],
): readonly CappedInitialLiquidityStage0RunReadinessBlocker[] {
  return Object.freeze(blockers.map((blocker) => Object.freeze({ ...blocker })));
}

function block(
  blockers: CappedInitialLiquidityStage0RunReadinessBlocker[],
  code: CappedInitialLiquidityStage0RunReadinessBlockerCode,
  message: string,
): void {
  blockers.push(Object.freeze({ code, message }));
}

function freezeEvidence(
  evidence: Omit<CappedInitialLiquidityStage0RunReadinessEvidence, never>,
): CappedInitialLiquidityStage0RunReadinessEvidence {
  return Object.freeze({ ...evidence });
}

function freezeBinding(
  binding: Omit<CappedInitialLiquidityStage0RunReadinessBinding, never>,
): CappedInitialLiquidityStage0RunReadinessBinding {
  return Object.freeze({ ...binding });
}

function freezeRecord(
  record: Omit<CappedInitialLiquidityStage0RunReadinessRecord, never>,
): CappedInitialLiquidityStage0RunReadinessRecord {
  return Object.freeze({
    ...record,
    evidence: freezeEvidence(record.evidence),
  });
}

function parseEvidence(
  value: unknown,
  blockers: CappedInitialLiquidityStage0RunReadinessBlocker[],
): CappedInitialLiquidityStage0RunReadinessEvidence | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'readinessId',
    'tenantId',
    'projectWalletId',
    'projectWalletAddress',
    'runId',
    'freshAtAssessment',
    'cleanAtAssessment',
    'assessmentDigest',
    'assessedAtUnixMs',
    'issuedAtUnixMs',
    'expiresAtUnixMs',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND
  ) {
    block(blockers, 'EVIDENCE_SCHEMA_INVALID', 'The run-readiness evidence must use the exact Stage 0 schema.');
    return null;
  }
  if (!validIdentifier(value.readinessId)) {
    block(blockers, 'READINESS_ID_INVALID', 'readinessId must be a canonical durable identifier.');
  }
  if (!validIdentifier(value.tenantId)) {
    block(blockers, 'TENANT_ID_INVALID', 'tenantId must be a canonical durable identifier.');
  }
  if (!validIdentifier(value.projectWalletId)) {
    block(blockers, 'PROJECT_WALLET_ID_INVALID', 'projectWalletId must be a canonical durable identifier.');
  }
  if (!validPublicAddress(value.projectWalletAddress)) {
    block(blockers, 'PROJECT_WALLET_ADDRESS_INVALID', 'projectWalletAddress must be a canonical 32-byte base58 public address.');
  }
  if (!validRunId(value.runId)) {
    block(blockers, 'RUN_ID_INVALID', 'runId must be the canonical Stage 0 run identifier.');
  }
  if (value.freshAtAssessment !== true || value.cleanAtAssessment !== true) {
    block(blockers, 'ASSESSMENT_FLAGS_INVALID', 'A READY receipt requires both freshAtAssessment and cleanAtAssessment to be true.');
  }
  if (!validDigest(value.assessmentDigest)) {
    block(blockers, 'ASSESSMENT_DIGEST_INVALID', 'assessmentDigest must be a lowercase sha256 digest.');
  }
  if (!validTimestamp(value.assessedAtUnixMs)) {
    block(blockers, 'ASSESSMENT_TIME_INVALID', 'assessedAtUnixMs must be a bounded non-negative bigint timestamp.');
  }
  if (!validTimestamp(value.issuedAtUnixMs)) {
    block(blockers, 'ISSUED_TIME_INVALID', 'issuedAtUnixMs must be a bounded non-negative bigint timestamp.');
  }
  if (!validTimestamp(value.expiresAtUnixMs)) {
    block(blockers, 'EXPIRY_INVALID', 'expiresAtUnixMs must be a bounded non-negative bigint timestamp.');
  }

  if (
    validTimestamp(value.assessedAtUnixMs) &&
    validTimestamp(value.issuedAtUnixMs) &&
    (value.assessedAtUnixMs > value.issuedAtUnixMs ||
      value.issuedAtUnixMs - value.assessedAtUnixMs > CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS)
  ) {
    block(blockers, 'ASSESSMENT_TIME_INVALID', 'The assessment must be recent and cannot occur after issuance.');
  }
  if (
    validTimestamp(value.issuedAtUnixMs) &&
    validTimestamp(value.expiresAtUnixMs) &&
    (value.expiresAtUnixMs <= value.issuedAtUnixMs ||
      value.expiresAtUnixMs - value.issuedAtUnixMs > CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_TTL_MS)
  ) {
    block(blockers, 'EXPIRY_INVALID', 'The receipt expiry must be after issuance and within the fixed short lifetime.');
  }
  if (blockers.length > 0) return null;

  return freezeEvidence({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
    readinessId: value.readinessId as string,
    tenantId: value.tenantId as string,
    projectWalletId: value.projectWalletId as string,
    projectWalletAddress: value.projectWalletAddress as string,
    runId: value.runId as string,
    freshAtAssessment: true,
    cleanAtAssessment: true,
    assessmentDigest: value.assessmentDigest as string,
    assessedAtUnixMs: value.assessedAtUnixMs as bigint,
    issuedAtUnixMs: value.issuedAtUnixMs as bigint,
    expiresAtUnixMs: value.expiresAtUnixMs as bigint,
  });
}

function serializeEvidence(evidence: CappedInitialLiquidityStage0RunReadinessEvidence): string {
  return JSON.stringify({
    assessedAtUnixMs: evidence.assessedAtUnixMs.toString(10),
    assessmentDigest: evidence.assessmentDigest,
    cleanAtAssessment: true,
    expiresAtUnixMs: evidence.expiresAtUnixMs.toString(10),
    freshAtAssessment: true,
    issuedAtUnixMs: evidence.issuedAtUnixMs.toString(10),
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
    projectWalletAddress: evidence.projectWalletAddress,
    projectWalletId: evidence.projectWalletId,
    readinessId: evidence.readinessId,
    runId: evidence.runId,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
    tenantId: evidence.tenantId,
  });
}

function evidenceDigest(evidence: CappedInitialLiquidityStage0RunReadinessEvidence): string {
  return `sha256:${createHash('sha256').update(serializeEvidence(evidence)).digest('hex')}`;
}

function bindingFrom(
  evidence: CappedInitialLiquidityStage0RunReadinessEvidence,
  digest: string,
): CappedInitialLiquidityStage0RunReadinessBinding {
  return freezeBinding({
    readinessId: evidence.readinessId,
    tenantId: evidence.tenantId,
    projectWalletId: evidence.projectWalletId,
    projectWalletAddress: evidence.projectWalletAddress,
    runId: evidence.runId,
    evidenceDigest: digest,
  });
}

function isState(value: unknown): value is CappedInitialLiquidityStage0RunReadinessState {
  return value === 'READY' || value === 'REVOKED' || value === 'EXPIRED';
}

function isRevocationCode(
  value: unknown,
): value is CappedInitialLiquidityStage0RunReadinessRevocationCode {
  return value === 'DURABLE_RUN_NO_LONGER_FRESH' ||
    value === 'DURABLE_RUN_NO_LONGER_CLEAN' ||
    value === 'PROJECT_WALLET_SCOPE_CHANGED' ||
    value === 'OPERATOR_REVOKED';
}

function parseRecord(
  value: unknown,
  blockers: CappedInitialLiquidityStage0RunReadinessBlocker[],
): CappedInitialLiquidityStage0RunReadinessRecord | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'evidence',
    'evidenceDigest',
    'state',
    'revision',
    'issuedAtUnixMs',
    'expiresAtUnixMs',
    'stateChangedAtUnixMs',
    'revocationCode',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_RECORD_KIND
  ) {
    block(blockers, 'RECORD_SCHEMA_INVALID', 'The durable run-readiness record must use the exact record schema.');
    return null;
  }

  const evidenceBlockers: CappedInitialLiquidityStage0RunReadinessBlocker[] = [];
  const parsedEvidence = parseEvidence(value.evidence, evidenceBlockers);
  if (parsedEvidence === null) {
    block(blockers, 'RECORD_SCHEMA_INVALID', 'The durable record contains invalid immutable evidence.');
    return null;
  }
  const expectedDigest = evidenceDigest(parsedEvidence);
  if (typeof value.evidenceDigest !== 'string' || value.evidenceDigest !== expectedDigest) {
    block(blockers, 'RECORD_INTEGRITY_MISMATCH', 'The evidence digest does not match the exact canonical evidence.');
    return null;
  }
  if (
    !isState(value.state) ||
    typeof value.revision !== 'bigint' ||
    value.revision < 0n ||
    !validTimestamp(value.issuedAtUnixMs) ||
    !validTimestamp(value.expiresAtUnixMs) ||
    !validTimestamp(value.stateChangedAtUnixMs) ||
    value.issuedAtUnixMs !== parsedEvidence.issuedAtUnixMs ||
    value.expiresAtUnixMs !== parsedEvidence.expiresAtUnixMs ||
    value.stateChangedAtUnixMs < value.issuedAtUnixMs
  ) {
    block(blockers, 'RECORD_STATE_INVALID', 'The durable record contains an invalid timestamp, revision, or immutable scope.');
    return null;
  }

  const validStateShape =
    (value.state === 'READY' &&
      value.revision === 0n &&
      value.stateChangedAtUnixMs === value.issuedAtUnixMs &&
      value.revocationCode === null) ||
    (value.state === 'REVOKED' &&
      value.revision === 1n &&
      value.stateChangedAtUnixMs < value.expiresAtUnixMs &&
      isRevocationCode(value.revocationCode)) ||
    (value.state === 'EXPIRED' &&
      value.revision === 1n &&
      value.stateChangedAtUnixMs >= value.expiresAtUnixMs &&
      value.revocationCode === null);
  if (!validStateShape) {
    block(blockers, 'RECORD_STATE_INVALID', 'The durable record attempts an invalid or non-monotonic terminal state.');
    return null;
  }
  const revocationCode = value.state === 'REVOKED'
    ? value.revocationCode as CappedInitialLiquidityStage0RunReadinessRevocationCode
    : null;

  return freezeRecord({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_RECORD_KIND,
    evidence: parsedEvidence,
    evidenceDigest: expectedDigest,
    state: value.state,
    revision: value.revision,
    issuedAtUnixMs: value.issuedAtUnixMs,
    expiresAtUnixMs: value.expiresAtUnixMs,
    stateChangedAtUnixMs: value.stateChangedAtUnixMs,
    revocationCode,
  });
}

function parseBinding(
  value: unknown,
  blockers: CappedInitialLiquidityStage0RunReadinessBlocker[],
): CappedInitialLiquidityStage0RunReadinessBinding | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'readinessId',
    'tenantId',
    'projectWalletId',
    'projectWalletAddress',
    'runId',
    'evidenceDigest',
  ])) {
    block(blockers, 'EXPECTED_BINDING_INVALID', 'The expected readiness binding must have exactly its immutable fields.');
    return null;
  }
  if (
    !validIdentifier(value.readinessId) ||
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validRunId(value.runId) ||
    !validDigest(value.evidenceDigest)
  ) {
    block(blockers, 'EXPECTED_BINDING_INVALID', 'The expected readiness binding contains an invalid immutable value.');
    return null;
  }
  return freezeBinding({
    readinessId: value.readinessId,
    tenantId: value.tenantId,
    projectWalletId: value.projectWalletId,
    projectWalletAddress: value.projectWalletAddress,
    runId: value.runId,
    evidenceDigest: value.evidenceDigest,
  });
}

function bindingMatches(
  record: CappedInitialLiquidityStage0RunReadinessRecord,
  expected: CappedInitialLiquidityStage0RunReadinessBinding,
): boolean {
  const actual = bindingFrom(record.evidence, record.evidenceDigest);
  return actual.readinessId === expected.readinessId &&
    actual.tenantId === expected.tenantId &&
    actual.projectWalletId === expected.projectWalletId &&
    actual.projectWalletAddress === expected.projectWalletAddress &&
    actual.runId === expected.runId &&
    actual.evidenceDigest === expected.evidenceDigest;
}

function atomicWriteFor(
  record: CappedInitialLiquidityStage0RunReadinessRecord,
  nextRecord: CappedInitialLiquidityStage0RunReadinessRecord,
): CappedInitialLiquidityStage0RunReadinessAtomicWrite {
  return Object.freeze({
    readinessId: record.evidence.readinessId,
    evidenceDigest: record.evidenceDigest,
    expectedState: 'READY',
    expectedRevision: 0n,
    nextRecord,
  });
}

function expiredRecord(
  record: CappedInitialLiquidityStage0RunReadinessRecord,
  nowUnixMs: bigint,
): CappedInitialLiquidityStage0RunReadinessRecord {
  return freezeRecord({
    ...record,
    state: 'EXPIRED',
    revision: 1n,
    stateChangedAtUnixMs: nowUnixMs,
    revocationCode: null,
  });
}

function revokedRecord(
  record: CappedInitialLiquidityStage0RunReadinessRecord,
  nowUnixMs: bigint,
  revocationCode: CappedInitialLiquidityStage0RunReadinessRevocationCode,
): CappedInitialLiquidityStage0RunReadinessRecord {
  return freezeRecord({
    ...record,
    state: 'REVOKED',
    revision: 1n,
    stateChangedAtUnixMs: nowUnixMs,
    revocationCode,
  });
}

function blockIssue(
  blockers: readonly CappedInitialLiquidityStage0RunReadinessBlocker[],
): CappedInitialLiquidityStage0RunReadinessIssueReport {
  return Object.freeze({
    status: 'BLOCKED',
    evidence: null,
    binding: null,
    record: null,
    blockers: freezeBlockers(blockers),
  });
}

function blockInspection(
  blockers: readonly CappedInitialLiquidityStage0RunReadinessBlocker[],
): CappedInitialLiquidityStage0RunReadinessInspectionReport {
  return Object.freeze({
    status: 'BLOCKED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    record: null,
    atomicWrite: null,
    blockers: freezeBlockers(blockers),
  });
}

function blockTransition(
  blockers: readonly CappedInitialLiquidityStage0RunReadinessBlocker[],
): CappedInitialLiquidityStage0RunReadinessTransitionReport {
  return Object.freeze({
    status: 'BLOCKED',
    outcome: null,
    atomicWrite: null,
    blockers: freezeBlockers(blockers),
  });
}

function parseInspectionInput(
  value: unknown,
): Readonly<{
  record: CappedInitialLiquidityStage0RunReadinessRecord;
  expected: CappedInitialLiquidityStage0RunReadinessBinding;
  nowUnixMs: bigint;
}> | CappedInitialLiquidityStage0RunReadinessBlocker[] {
  const blockers: CappedInitialLiquidityStage0RunReadinessBlocker[] = [];
  if (!isPlainDataRecord(value) || !hasExactKeys(value, ['record', 'expected', 'nowUnixMs'])) {
    block(blockers, 'INPUT_INVALID', 'The run-readiness operation must use exactly record, expected, and nowUnixMs.');
    return blockers;
  }
  const record = parseRecord(value.record, blockers);
  const expected = parseBinding(value.expected, blockers);
  const nowUnixMs = value.nowUnixMs;
  if (!validTimestamp(nowUnixMs)) {
    block(blockers, 'CURRENT_TIME_INVALID', 'nowUnixMs must be a bounded non-negative bigint timestamp.');
    return blockers;
  }
  if (record === null || expected === null || blockers.length > 0) return blockers;
  if (nowUnixMs < record.issuedAtUnixMs) {
    block(blockers, 'CURRENT_TIME_INVALID', 'nowUnixMs cannot precede this receipt\'s database-issued timestamp.');
    return blockers;
  }
  if (!bindingMatches(record, expected)) {
    block(blockers, 'EXPECTED_BINDING_MISMATCH', 'The exact tenant, wallet, public address, run, or evidence digest does not match.');
    return blockers;
  }
  return Object.freeze({ record, expected, nowUnixMs });
}

function isBlockerList(
  value:
    | Readonly<{
      record: CappedInitialLiquidityStage0RunReadinessRecord;
      expected: CappedInitialLiquidityStage0RunReadinessBinding;
      nowUnixMs: bigint;
    }>
    | CappedInitialLiquidityStage0RunReadinessBlocker[],
): value is CappedInitialLiquidityStage0RunReadinessBlocker[] {
  return Array.isArray(value);
}

/** Parse, copy, and freeze exact evidence. Invalid values return null. */
export function canonicalizeCappedInitialLiquidityStage0RunReadinessEvidence(
  value: unknown,
): CappedInitialLiquidityStage0RunReadinessEvidence | null {
  const blockers: CappedInitialLiquidityStage0RunReadinessBlocker[] = [];
  return parseEvidence(value, blockers);
}

/** Stable JSON with alphabetically ordered keys and decimal-string bigint fields. */
export function serializeCappedInitialLiquidityStage0RunReadinessEvidence(value: unknown): string | null {
  const evidence = canonicalizeCappedInitialLiquidityStage0RunReadinessEvidence(value);
  return evidence === null ? null : serializeEvidence(evidence);
}

/** SHA-256 of the exact canonical evidence serialization. */
export function digestCappedInitialLiquidityStage0RunReadinessEvidence(value: unknown): string | null {
  const serialized = serializeCappedInitialLiquidityStage0RunReadinessEvidence(value);
  return serialized === null
    ? null
    : `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

/** Return the immutable binding a later boundary must match exactly. */
export function bindingForCappedInitialLiquidityStage0RunReadinessEvidence(
  value: unknown,
): CappedInitialLiquidityStage0RunReadinessBinding | null {
  const evidence = canonicalizeCappedInitialLiquidityStage0RunReadinessEvidence(value);
  return evidence === null ? null : bindingFrom(evidence, evidenceDigest(evidence));
}

/**
 * Issue a READY record only when the trusted issuer's injected clock exactly
 * matches the evidence issuance timestamp. This function creates no external
 * side effect; a later persistence boundary must insert the returned record.
 */
export function issueCappedInitialLiquidityStage0RunReadiness(
  input: CappedInitialLiquidityStage0RunReadinessIssueInput | unknown,
): CappedInitialLiquidityStage0RunReadinessIssueReport {
  const blockers: CappedInitialLiquidityStage0RunReadinessBlocker[] = [];
  if (!isPlainDataRecord(input) || !hasExactKeys(input, ['evidence', 'nowUnixMs'])) {
    block(blockers, 'INPUT_INVALID', 'Run-readiness issuance must use exactly evidence and nowUnixMs.');
    return blockIssue(blockers);
  }
  const evidence = parseEvidence(input.evidence, blockers);
  if (!validTimestamp(input.nowUnixMs)) {
    block(blockers, 'CURRENT_TIME_INVALID', 'nowUnixMs must be a bounded non-negative bigint timestamp.');
  }
  if (evidence === null || blockers.length > 0) return blockIssue(blockers);
  if (evidence.issuedAtUnixMs !== input.nowUnixMs) {
    block(blockers, 'ISSUED_TIME_MISMATCH', 'The trusted issuer clock must exactly match issuedAtUnixMs.');
    return blockIssue(blockers);
  }

  const digest = evidenceDigest(evidence);
  const record = freezeRecord({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_RECORD_KIND,
    evidence,
    evidenceDigest: digest,
    state: 'READY',
    revision: 0n,
    issuedAtUnixMs: evidence.issuedAtUnixMs,
    expiresAtUnixMs: evidence.expiresAtUnixMs,
    stateChangedAtUnixMs: evidence.issuedAtUnixMs,
    revocationCode: null,
  });
  return Object.freeze({
    status: 'READY',
    evidence,
    binding: bindingFrom(evidence, digest),
    record,
    blockers: freezeBlockers([]),
  });
}

/**
 * Evaluate one persisted receipt without granting an authority. If a READY
 * record is at or past expiry, this reports EXPIRED immediately and supplies
 * the one allowed atomic terminalization write.
 */
export function inspectCappedInitialLiquidityStage0RunReadiness(
  input: CappedInitialLiquidityStage0RunReadinessInspectInput | unknown,
): CappedInitialLiquidityStage0RunReadinessInspectionReport {
  const parsed = parseInspectionInput(input);
  if (isBlockerList(parsed)) return blockInspection(parsed);
  const { record, nowUnixMs } = parsed;
  if (record.state === 'REVOKED' || record.state === 'EXPIRED') {
    return Object.freeze({
      status: record.state,
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      record,
      atomicWrite: null,
      blockers: freezeBlockers([]),
    });
  }
  if (nowUnixMs >= record.expiresAtUnixMs) {
    const nextRecord = expiredRecord(record, nowUnixMs);
    return Object.freeze({
      status: 'EXPIRED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      record,
      atomicWrite: atomicWriteFor(record, nextRecord),
      blockers: freezeBlockers([]),
    });
  }
  return Object.freeze({
    status: 'READY',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    record,
    atomicWrite: null,
    blockers: freezeBlockers([]),
  });
}

/**
 * Make a still-current READY receipt terminally REVOKED. At or past expiry,
 * expiry wins and the supplied write terminalizes it as EXPIRED instead.
 */
export function revokeCappedInitialLiquidityStage0RunReadiness(
  input: CappedInitialLiquidityStage0RunReadinessRevokeInput | unknown,
): CappedInitialLiquidityStage0RunReadinessTransitionReport {
  if (!isPlainDataRecord(input) || !hasExactKeys(input, ['record', 'expected', 'nowUnixMs', 'revocationCode'])) {
    return blockTransition([Object.freeze({
      code: 'INPUT_INVALID',
      message: 'Run-readiness revocation must use exactly record, expected, nowUnixMs, and revocationCode.',
    })]);
  }
  const parsed = parseInspectionInput({
    record: input.record,
    expected: input.expected,
    nowUnixMs: input.nowUnixMs,
  });
  if (isBlockerList(parsed)) return blockTransition(parsed);
  if (!isRevocationCode(input.revocationCode)) {
    return blockTransition([Object.freeze({
      code: 'REVOCATION_CODE_INVALID',
      message: 'revocationCode must be one of the fixed terminal revocation reasons.',
    })]);
  }
  if (parsed.record.state !== 'READY') {
    return Object.freeze({
      status: 'ALREADY_TERMINAL',
      outcome: parsed.record.state,
      atomicWrite: null,
      blockers: freezeBlockers([]),
    });
  }
  if (parsed.nowUnixMs >= parsed.record.expiresAtUnixMs) {
    return Object.freeze({
      status: 'TRANSITION_READY',
      outcome: 'EXPIRED',
      atomicWrite: atomicWriteFor(parsed.record, expiredRecord(parsed.record, parsed.nowUnixMs)),
      blockers: freezeBlockers([]),
    });
  }
  return Object.freeze({
    status: 'TRANSITION_READY',
    outcome: 'REVOKED',
    atomicWrite: atomicWriteFor(
      parsed.record,
      revokedRecord(parsed.record, parsed.nowUnixMs, input.revocationCode),
    ),
    blockers: freezeBlockers([]),
  });
}

/** Terminalize an elapsed READY receipt. Calling before expiry fails closed. */
export function expireCappedInitialLiquidityStage0RunReadiness(
  input: CappedInitialLiquidityStage0RunReadinessExpireInput | unknown,
): CappedInitialLiquidityStage0RunReadinessTransitionReport {
  const parsed = parseInspectionInput(input);
  if (isBlockerList(parsed)) return blockTransition(parsed);
  if (parsed.record.state !== 'READY') {
    return Object.freeze({
      status: 'ALREADY_TERMINAL',
      outcome: parsed.record.state,
      atomicWrite: null,
      blockers: freezeBlockers([]),
    });
  }
  if (parsed.nowUnixMs < parsed.record.expiresAtUnixMs) {
    return blockTransition([Object.freeze({
      code: 'NOT_YET_EXPIRED',
      message: 'A READY receipt may become EXPIRED only at or after expiresAtUnixMs.',
    })]);
  }
  return Object.freeze({
    status: 'TRANSITION_READY',
    outcome: 'EXPIRED',
    atomicWrite: atomicWriteFor(parsed.record, expiredRecord(parsed.record, parsed.nowUnixMs)),
    blockers: freezeBlockers([]),
  });
}

/**
 * Convert a verified durable record into a primitive-only persistence shape.
 * Invalid or altered records return null instead of leaking mutable input.
 */
export function persistenceForCappedInitialLiquidityStage0RunReadiness(
  value: unknown,
): CappedInitialLiquidityStage0RunReadinessPersistenceRecord | null {
  const blockers: CappedInitialLiquidityStage0RunReadinessBlocker[] = [];
  const record = parseRecord(value, blockers);
  if (record === null) return null;
  return Object.freeze({
    schemaVersion: record.schemaVersion,
    kind: record.kind,
    readinessId: record.evidence.readinessId,
    tenantId: record.evidence.tenantId,
    projectWalletId: record.evidence.projectWalletId,
    projectWalletAddress: record.evidence.projectWalletAddress,
    runId: record.evidence.runId,
    assessmentDigest: record.evidence.assessmentDigest,
    evidenceCanonicalJson: serializeEvidence(record.evidence),
    evidenceDigest: record.evidenceDigest,
    assessedAtUnixMs: record.evidence.assessedAtUnixMs,
    issuedAtUnixMs: record.issuedAtUnixMs,
    expiresAtUnixMs: record.expiresAtUnixMs,
    state: record.state,
    revision: record.revision,
    stateChangedAtUnixMs: record.stateChangedAtUnixMs,
    revocationCode: record.revocationCode,
  });
}
