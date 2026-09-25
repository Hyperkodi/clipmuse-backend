/**
 * Pure, no-I/O Stage 0 run-artifact evidence.
 *
 * This module makes caller-supplied artifact observations canonical and binds
 * them to one exact pre-readiness scope. It is deliberately diagnostic only:
 * it does not establish chain provenance, source completeness, liveness,
 * permission, signing, broadcast, persistence, or any operational outcome.
 * A future server-owned collector must acquire and validate observations at
 * its own trust and persistence boundaries.
 */

import { createHash } from 'node:crypto';
import {
  canonicalizeCappedInitialLiquidityStage0PreReadinessScope,
  digestCappedInitialLiquidityStage0PreReadinessScope,
  type CappedInitialLiquidityStage0CanonicalPreReadinessScope,
} from './cappedInitialLiquidityStage0PreReadinessScope.js';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND =
  'CAPPED_DEVNET_STAGE0_RUN_ARTIFACT_EVIDENCE' as const;

const MAX_UNIX_MS = 253_402_300_799_999n;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

/**
 * The v1 evidence shape has exactly one diagnostic row for each of these
 * Stage 0 artifact roles. A future multi-artifact design must use a new
 * schema version instead of silently widening this set.
 */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES = Object.freeze([
  'POOL',
  'POSITION',
  'INTENT',
  'MINT',
  'ATA',
] as const);

export type CappedInitialLiquidityStage0RunArtifactType =
  (typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES)[number];

export type CappedInitialLiquidityStage0RunArtifactCorrelation =
  | 'NONE'
  | 'EXPECTED'
  | 'UNEXPECTED';

/**
 * Chain artifacts are referenced by a canonical Solana public address.
 * INTENT is deliberately a durable, scope-local identifier rather than a
 * guessed on-chain account type; generic pool/position/event records must
 * not be treated as Stage 0 intent evidence merely because they look similar.
 */
export type CappedInitialLiquidityStage0RunArtifactReferenceKind =
  | 'SOLANA_ADDRESS'
  | 'DURABLE_INTENT_ID';

export type CappedInitialLiquidityStage0RunArtifactReference = Readonly<{
  kind: CappedInitialLiquidityStage0RunArtifactReferenceKind;
  value: string;
}>;

/**
 * The three correlation states are intentionally narrow:
 *
 * - NONE contains no expected or observed artifact reference. It is not an
 *   attestation that an artifact is absent from a chain or durable store.
 * - EXPECTED contains one matching declared and observed reference plus an
 *   opaque digest of the observation.
 * - UNEXPECTED contains an observed reference plus its digest, and may retain
 *   a distinct expected reference to explain a mismatch.
 *
 * The digest is only a deterministic reference to caller-supplied material;
 * this pure module cannot attest to the material's source or meaning.
 */
export type CappedInitialLiquidityStage0RunArtifactEvidence = Readonly<{
  artifactType: CappedInitialLiquidityStage0RunArtifactType;
  correlation: CappedInitialLiquidityStage0RunArtifactCorrelation;
  expectedArtifactReference: CappedInitialLiquidityStage0RunArtifactReference | null;
  observedArtifactReference: CappedInitialLiquidityStage0RunArtifactReference | null;
  observedArtifactDigest: string | null;
}>;

/**
 * One complete, fixed-cardinality artifact diagnostic for an immutable Stage
 * 0 candidate/approval scope. The nested scope binds tenant, wallet ID,
 * wallet address, run, candidate, approval ID, and approval digest exactly.
 */
export type CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND;
  scope: CappedInitialLiquidityStage0CanonicalPreReadinessScope;
  scopeDigest: string;
  observedAtUnixMs: bigint;
  observedSlot: bigint;
  artifacts: readonly CappedInitialLiquidityStage0RunArtifactEvidence[];
}>;

export type CappedInitialLiquidityStage0RunArtifactEvidenceBlocker = Readonly<{
  code:
    | 'INPUT_SCHEMA_INVALID'
    | 'EVIDENCE_INVALID'
    | 'EXPECTED_SCOPE_INVALID'
    | 'SCOPE_MISMATCH'
    | 'UNEXPECTED_ARTIFACT_OBSERVED';
  message: string;
}>;

/**
 * This inspection never reports a safe-to-act state. DIAGNOSTIC_ONLY means
 * only that exact data was canonical, bound to the supplied expected scope,
 * and did not contain an explicitly unexpected artifact.
 */
export type CappedInitialLiquidityStage0RunArtifactEvidenceInspectionReport = Readonly<{
  status: 'DIAGNOSTIC_ONLY' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  evidenceDigest: string | null;
  scopeDigest: string | null;
  tenantId: string | null;
  projectWalletId: string | null;
  projectWalletAddress: string | null;
  runId: string | null;
  candidateId: string | null;
  approvalId: string | null;
  approvalDigest: string | null;
  noneArtifactTypes: readonly CappedInitialLiquidityStage0RunArtifactType[];
  expectedArtifactTypes: readonly CappedInitialLiquidityStage0RunArtifactType[];
  unexpectedArtifactTypes: readonly CappedInitialLiquidityStage0RunArtifactType[];
  blockers: readonly CappedInitialLiquidityStage0RunArtifactEvidenceBlocker[];
}>;

export type CappedInitialLiquidityStage0RunArtifactEvidenceInspectionInput = Readonly<{
  evidence: CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot;
  expectedScope: CappedInitialLiquidityStage0CanonicalPreReadinessScope;
}>;

type UnknownRecord = Record<string, unknown>;

function compareCodeUnits(left: string, right: string): number {
  const sharedLength = Math.min(left.length, right.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const difference = left.charCodeAt(index) - right.charCodeAt(index);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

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
  const actual = Object.keys(value).sort(compareCodeUnits);
  const sortedExpected = [...expected].sort(compareCodeUnits);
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

function validDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_DIGEST_PATTERN.test(value);
}

function validIdentifier(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER_PATTERN.test(value);
}

function validTimestamp(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n && value <= MAX_UNIX_MS;
}

function validSlot(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n;
}

/** Validate canonical base58 for exactly 32 public-key bytes without a client. */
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

function isArtifactType(value: unknown): value is CappedInitialLiquidityStage0RunArtifactType {
  return typeof value === 'string' &&
    CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES.includes(
      value as CappedInitialLiquidityStage0RunArtifactType,
    );
}

function isCorrelation(value: unknown): value is CappedInitialLiquidityStage0RunArtifactCorrelation {
  return value === 'NONE' || value === 'EXPECTED' || value === 'UNEXPECTED';
}

function expectedReferenceKind(
  artifactType: CappedInitialLiquidityStage0RunArtifactType,
): CappedInitialLiquidityStage0RunArtifactReferenceKind {
  return artifactType === 'INTENT' ? 'DURABLE_INTENT_ID' : 'SOLANA_ADDRESS';
}

function referenceKey(reference: CappedInitialLiquidityStage0RunArtifactReference): string {
  return `${reference.kind}\u0000${reference.value}`;
}

function referencesEqual(
  left: CappedInitialLiquidityStage0RunArtifactReference,
  right: CappedInitialLiquidityStage0RunArtifactReference,
): boolean {
  return left.kind === right.kind && left.value === right.value;
}

function freezeReference(
  reference: CappedInitialLiquidityStage0RunArtifactReference,
): CappedInitialLiquidityStage0RunArtifactReference {
  return Object.freeze({ kind: reference.kind, value: reference.value });
}

function parseReference(
  value: unknown,
  artifactType: CappedInitialLiquidityStage0RunArtifactType,
): CappedInitialLiquidityStage0RunArtifactReference | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, ['kind', 'value'])) return null;
  const kind = expectedReferenceKind(artifactType);
  if (value.kind !== kind) return null;
  if (kind === 'SOLANA_ADDRESS' && !validPublicAddress(value.value)) return null;
  if (kind === 'DURABLE_INTENT_ID' && !validIdentifier(value.value)) return null;
  return freezeReference({ kind, value: value.value as string });
}

function freezeArtifact(
  artifact: CappedInitialLiquidityStage0RunArtifactEvidence,
): CappedInitialLiquidityStage0RunArtifactEvidence {
  return Object.freeze({
    artifactType: artifact.artifactType,
    correlation: artifact.correlation,
    expectedArtifactReference: artifact.expectedArtifactReference === null
      ? null
      : freezeReference(artifact.expectedArtifactReference),
    observedArtifactReference: artifact.observedArtifactReference === null
      ? null
      : freezeReference(artifact.observedArtifactReference),
    observedArtifactDigest: artifact.observedArtifactDigest,
  });
}

function parseArtifact(value: unknown): CappedInitialLiquidityStage0RunArtifactEvidence | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'artifactType',
    'correlation',
    'expectedArtifactReference',
    'observedArtifactReference',
    'observedArtifactDigest',
  ]) ||
    !isArtifactType(value.artifactType) ||
    !isCorrelation(value.correlation)
  ) {
    return null;
  }

  const artifactType = value.artifactType;
  const expectedArtifactReference = value.expectedArtifactReference === null
    ? null
    : parseReference(value.expectedArtifactReference, artifactType);
  const observedArtifactReference = value.observedArtifactReference === null
    ? null
    : parseReference(value.observedArtifactReference, artifactType);
  const observedArtifactDigest = value.observedArtifactDigest;
  if (
    (value.expectedArtifactReference !== null && expectedArtifactReference === null) ||
    (value.observedArtifactReference !== null && observedArtifactReference === null)
  ) {
    return null;
  }

  if (value.correlation === 'NONE') {
    if (
      expectedArtifactReference !== null ||
      observedArtifactReference !== null ||
      observedArtifactDigest !== null
    ) {
      return null;
    }
  } else if (value.correlation === 'EXPECTED') {
    if (
      expectedArtifactReference === null ||
      observedArtifactReference === null ||
      !referencesEqual(expectedArtifactReference, observedArtifactReference) ||
      !validDigest(observedArtifactDigest)
    ) {
      return null;
    }
  } else if (
    observedArtifactReference === null ||
    !validDigest(observedArtifactDigest) ||
    (expectedArtifactReference !== null && referencesEqual(expectedArtifactReference, observedArtifactReference))
  ) {
    return null;
  }

  return freezeArtifact({
    artifactType,
    correlation: value.correlation,
    expectedArtifactReference,
    observedArtifactReference,
    observedArtifactDigest: observedArtifactDigest as string | null,
  });
}

function freezeEvidence(
  snapshot: CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot,
): CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot {
  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
    scope: snapshot.scope,
    scopeDigest: snapshot.scopeDigest,
    observedAtUnixMs: snapshot.observedAtUnixMs,
    observedSlot: snapshot.observedSlot,
    artifacts: Object.freeze(snapshot.artifacts.map((artifact) => freezeArtifact(artifact))),
  });
}

function parseEvidence(value: unknown): CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'scope',
    'scopeDigest',
    'observedAtUnixMs',
    'observedSlot',
    'artifacts',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND ||
    !validTimestamp(value.observedAtUnixMs) ||
    !validSlot(value.observedSlot) ||
    !isExactArray(value.artifacts) ||
    value.artifacts.length !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES.length
  ) {
    return null;
  }

  const scope = canonicalizeCappedInitialLiquidityStage0PreReadinessScope(value.scope);
  const scopeDigest = scope === null
    ? null
    : digestCappedInitialLiquidityStage0PreReadinessScope(scope);
  if (scope === null || scopeDigest === null || value.scopeDigest !== scopeDigest) return null;

  const artifactsByType = new Map<
    CappedInitialLiquidityStage0RunArtifactType,
    CappedInitialLiquidityStage0RunArtifactEvidence
  >();
  const referenceOwners = new Map<string, CappedInitialLiquidityStage0RunArtifactType>();
  for (const rawArtifact of value.artifacts) {
    const artifact = parseArtifact(rawArtifact);
    if (artifact === null || artifactsByType.has(artifact.artifactType)) return null;

    for (const reference of [artifact.expectedArtifactReference, artifact.observedArtifactReference]) {
      if (reference === null) continue;
      if (
        reference.kind === 'SOLANA_ADDRESS' &&
        reference.value === scope.projectWalletAddress
      ) {
        return null;
      }
      const key = referenceKey(reference);
      const owner = referenceOwners.get(key);
      if (owner !== undefined && owner !== artifact.artifactType) return null;
      referenceOwners.set(key, artifact.artifactType);
    }
    artifactsByType.set(artifact.artifactType, artifact);
  }

  if (artifactsByType.size !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES.length) return null;
  const artifacts: CappedInitialLiquidityStage0RunArtifactEvidence[] = [];
  for (const artifactType of CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES) {
    const artifact = artifactsByType.get(artifactType);
    if (artifact === undefined) return null;
    artifacts.push(artifact);
  }
  return freezeEvidence({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
    scope,
    scopeDigest,
    observedAtUnixMs: value.observedAtUnixMs,
    observedSlot: value.observedSlot,
    artifacts,
  });
}

function serializableScope(scope: CappedInitialLiquidityStage0CanonicalPreReadinessScope) {
  return {
    approvalDigest: scope.approvalDigest,
    approvalExpiresAtUnixMs: scope.approvalExpiresAtUnixMs.toString(10),
    approvalId: scope.approvalId,
    approvalIssuedAtUnixMs: scope.approvalIssuedAtUnixMs.toString(10),
    candidateId: scope.candidateId,
    kind: scope.kind,
    maxStage0DebitLamports: scope.maxStage0DebitLamports.toString(10),
    originalMessageSha256: scope.originalMessageSha256,
    originalReviewDigest: scope.originalReviewDigest,
    projectWalletAddress: scope.projectWalletAddress,
    projectWalletId: scope.projectWalletId,
    runId: scope.runId,
    schemaVersion: scope.schemaVersion,
    tenantId: scope.tenantId,
  };
}

function serializableReference(reference: CappedInitialLiquidityStage0RunArtifactReference | null) {
  return reference === null ? null : { kind: reference.kind, value: reference.value };
}

function serializableArtifact(artifact: CappedInitialLiquidityStage0RunArtifactEvidence) {
  return {
    artifactType: artifact.artifactType,
    correlation: artifact.correlation,
    expectedArtifactReference: serializableReference(artifact.expectedArtifactReference),
    observedArtifactDigest: artifact.observedArtifactDigest,
    observedArtifactReference: serializableReference(artifact.observedArtifactReference),
  };
}

function serializeExact(snapshot: CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot): string {
  return JSON.stringify({
    artifacts: snapshot.artifacts.map((artifact) => serializableArtifact(artifact)),
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
    observedAtUnixMs: snapshot.observedAtUnixMs.toString(10),
    observedSlot: snapshot.observedSlot.toString(10),
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
    scope: serializableScope(snapshot.scope),
    scopeDigest: snapshot.scopeDigest,
  });
}

function scopesMatch(
  left: CappedInitialLiquidityStage0CanonicalPreReadinessScope,
  right: CappedInitialLiquidityStage0CanonicalPreReadinessScope,
): boolean {
  return left.schemaVersion === right.schemaVersion &&
    left.kind === right.kind &&
    left.candidateId === right.candidateId &&
    left.approvalId === right.approvalId &&
    left.approvalDigest === right.approvalDigest &&
    left.approvalIssuedAtUnixMs === right.approvalIssuedAtUnixMs &&
    left.approvalExpiresAtUnixMs === right.approvalExpiresAtUnixMs &&
    left.tenantId === right.tenantId &&
    left.projectWalletId === right.projectWalletId &&
    left.projectWalletAddress === right.projectWalletAddress &&
    left.runId === right.runId &&
    left.originalReviewDigest === right.originalReviewDigest &&
    left.originalMessageSha256 === right.originalMessageSha256 &&
    left.maxStage0DebitLamports === right.maxStage0DebitLamports;
}

function freezeBlocker(
  code: CappedInitialLiquidityStage0RunArtifactEvidenceBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0RunArtifactEvidenceBlocker {
  return Object.freeze({ code, message });
}

function artifactTypesFor(
  snapshot: CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot | null,
  correlation: CappedInitialLiquidityStage0RunArtifactCorrelation,
): readonly CappedInitialLiquidityStage0RunArtifactType[] {
  return Object.freeze(snapshot === null
    ? []
    : snapshot.artifacts
      .filter((artifact) => artifact.correlation === correlation)
      .map((artifact) => artifact.artifactType));
}

function inspectionReport(
  status: CappedInitialLiquidityStage0RunArtifactEvidenceInspectionReport['status'],
  snapshot: CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot | null,
  blockers: readonly CappedInitialLiquidityStage0RunArtifactEvidenceBlocker[],
): CappedInitialLiquidityStage0RunArtifactEvidenceInspectionReport {
  const scope = snapshot?.scope ?? null;
  const evidenceDigest = snapshot === null
    ? null
    : `sha256:${createHash('sha256').update(serializeExact(snapshot)).digest('hex')}`;
  return Object.freeze({
    status,
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    evidenceDigest,
    scopeDigest: snapshot?.scopeDigest ?? null,
    tenantId: scope?.tenantId ?? null,
    projectWalletId: scope?.projectWalletId ?? null,
    projectWalletAddress: scope?.projectWalletAddress ?? null,
    runId: scope?.runId ?? null,
    candidateId: scope?.candidateId ?? null,
    approvalId: scope?.approvalId ?? null,
    approvalDigest: scope?.approvalDigest ?? null,
    noneArtifactTypes: artifactTypesFor(snapshot, 'NONE'),
    expectedArtifactTypes: artifactTypesFor(snapshot, 'EXPECTED'),
    unexpectedArtifactTypes: artifactTypesFor(snapshot, 'UNEXPECTED'),
    blockers: Object.freeze(blockers.map((item) => freezeBlocker(item.code, item.message))),
  });
}

/** Parse, copy, and freeze exactly five unambiguous Stage 0 artifact rows. */
export function canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence(
  value: unknown,
): CappedInitialLiquidityStage0RunArtifactEvidenceSnapshot | null {
  return parseEvidence(value);
}

/** Stable canonical JSON with decimal-string bigint fields. */
export function serializeCappedInitialLiquidityStage0RunArtifactEvidence(value: unknown): string | null {
  const snapshot = parseEvidence(value);
  return snapshot === null ? null : serializeExact(snapshot);
}

/** SHA-256 over the complete canonical artifact diagnostic. */
export function digestCappedInitialLiquidityStage0RunArtifactEvidence(value: unknown): string | null {
  const serialized = serializeCappedInitialLiquidityStage0RunArtifactEvidence(value);
  return serialized === null
    ? null
    : `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

/**
 * Compare one exact artifact diagnostic against an independently supplied
 * canonical scope. An explicit UNEXPECTED artifact blocks this diagnostic
 * report, but neither outcome gives any operational authority.
 */
export function inspectCappedInitialLiquidityStage0RunArtifactEvidence(
  input: CappedInitialLiquidityStage0RunArtifactEvidenceInspectionInput | unknown,
): CappedInitialLiquidityStage0RunArtifactEvidenceInspectionReport {
  if (!isPlainDataRecord(input) || !hasExactKeys(input, ['evidence', 'expectedScope'])) {
    return inspectionReport('BLOCKED', null, [freezeBlocker(
      'INPUT_SCHEMA_INVALID',
      'Artifact evidence inspection requires exactly evidence and expectedScope.',
    )]);
  }
  const snapshot = parseEvidence(input.evidence);
  if (snapshot === null) {
    return inspectionReport('BLOCKED', null, [freezeBlocker(
      'EVIDENCE_INVALID',
      'Run artifact evidence must use the exact canonical, complete Stage 0 schema.',
    )]);
  }
  const expectedScope = canonicalizeCappedInitialLiquidityStage0PreReadinessScope(input.expectedScope);
  if (expectedScope === null) {
    return inspectionReport('BLOCKED', snapshot, [freezeBlocker(
      'EXPECTED_SCOPE_INVALID',
      'The independently supplied expected scope was not canonical Stage 0 scope data.',
    )]);
  }
  if (!scopesMatch(snapshot.scope, expectedScope)) {
    return inspectionReport('BLOCKED', snapshot, [freezeBlocker(
      'SCOPE_MISMATCH',
      'Artifact evidence is bound to a different tenant, wallet, run, candidate, or approval scope.',
    )]);
  }
  if (snapshot.artifacts.some((artifact) => artifact.correlation === 'UNEXPECTED')) {
    return inspectionReport('BLOCKED', snapshot, [freezeBlocker(
      'UNEXPECTED_ARTIFACT_OBSERVED',
      'At least one artifact observation was explicitly classified as unexpected.',
    )]);
  }
  return inspectionReport('DIAGNOSTIC_ONLY', snapshot, []);
}
