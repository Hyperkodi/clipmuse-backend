/**
 * Pure, no-I/O Stage 0 run-state domain foundation.
 *
 * It records only canonical, digest-backed evidence about one immutable
 * tenant/wallet/run/candidate/approval scope. It neither selects a scope,
 * reads a durable store or chain, nor grants signing, broadcast, execution,
 * issuance, or persistence authority.
 *
 * A later server-only collector may use a CLEAN snapshot as one input to a
 * readiness assessment, but this module deliberately does not import that
 * assessment or any persistence boundary.
 */

import { createHash } from 'node:crypto';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND =
  'CAPPED_DEVNET_STAGE0_RUN_STATE_SNAPSHOT' as const;

/** A CLEAN asset inventory must be checked shortly before it is relied upon. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_MAX_ASSET_INVENTORY_AGE_MS = 60_000n;

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const MAX_UNIX_MS = 253_402_300_799_999n;

/**
 * The state becomes more restrictive over time. Evidence that a run is dirty
 * or has observed execution can never be converted back to CLEAN under the
 * same immutable scope.
 */
export type CappedInitialLiquidityStage0RunState =
  | 'UNASSESSED'
  | 'CLEAN'
  | 'DIRTY'
  | 'EXECUTION_OBSERVED';

/**
 * Digest references only. Raw reviewed input, messages, transactions, account
 * lists, and execution artifacts never cross this domain boundary.
 */
export type CappedInitialLiquidityStage0RunStateArtifactRefs = Readonly<{
  approvedMessageRevalidationProofDigest: string | null;
  freshDynamicReviewDigest: string | null;
  durableCleanStateDigest: string | null;
  dirtyStateDigest: string | null;
  executionObservationDigest: string | null;
}>;

/**
 * One immutable candidate/approval scope plus its latest state evidence.
 * approvalDigest binds the reviewed message, debit cap, wallet address, and
 * run. This snapshot is data only and carries no authority.
 */
export type CappedInitialLiquidityStage0RunStateSnapshot = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND;
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  candidateId: string;
  approvalId: string;
  approvalDigest: string;
  state: CappedInitialLiquidityStage0RunState;
  revision: bigint;
  stateChangedAtUnixMs: bigint;
  /**
   * Canonical digest of a read-only wallet asset inventory. It remains
   * separate from durable state so an inventory cannot be replaced with prose.
   */
  assetInventoryObservationDigest: string;
  assetInventoryObservedAtUnixMs: bigint;
  artifactRefs: CappedInitialLiquidityStage0RunStateArtifactRefs;
}>;

/**
 * Exact scope and snapshot digest for a future compare-and-swap. It is data
 * only and does not authorize an update.
 */
export type CappedInitialLiquidityStage0RunStateBinding = Readonly<{
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
  candidateId: string;
  approvalId: string;
  approvalDigest: string;
  snapshotDigest: string;
}>;

export type CappedInitialLiquidityStage0RunStateBlocker = Readonly<{
  code:
    | 'INPUT_SCHEMA_INVALID'
    | 'SNAPSHOT_SCHEMA_INVALID'
    | 'SNAPSHOT_SCOPE_INVALID'
    | 'SNAPSHOT_TIME_INVALID'
    | 'SNAPSHOT_STATE_INVALID'
    | 'SNAPSHOT_ARTIFACT_REFS_INVALID'
    | 'EXPECTED_BINDING_INVALID'
    | 'EXPECTED_BINDING_MISMATCH'
    | 'CURRENT_TIME_INVALID'
    | 'ASSET_INVENTORY_STALE'
    | 'NEXT_SCOPE_MISMATCH'
    | 'NEXT_REVISION_INVALID'
    | 'NEXT_TIME_INVALID'
    | 'NON_MONOTONIC_TRANSITION';
  message: string;
}>;

/**
 * Inspection is a status only. CLEAN means solely that this pure snapshot is
 * internally valid and current relative to the injected clock.
 */
export type CappedInitialLiquidityStage0RunStateInspectionReport = Readonly<{
  status: CappedInitialLiquidityStage0RunState | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  blockers: readonly CappedInitialLiquidityStage0RunStateBlocker[];
}>;

/**
 * A transition report deliberately omits raw current and next snapshots. A
 * future persistence adapter must independently store a canonical next
 * snapshot using its own compare-and-swap guard.
 */
export type CappedInitialLiquidityStage0RunStateTransitionReport = Readonly<{
  status: 'TRANSITION_READY' | 'BLOCKED';
  fromState: CappedInitialLiquidityStage0RunState | null;
  toState: CappedInitialLiquidityStage0RunState | null;
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  blockers: readonly CappedInitialLiquidityStage0RunStateBlocker[];
}>;

export type CappedInitialLiquidityStage0RunStateInspectionInput = Readonly<{
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot;
  expected: CappedInitialLiquidityStage0RunStateBinding;
  nowUnixMs: bigint;
}>;

export type CappedInitialLiquidityStage0RunStateTransitionInput = Readonly<{
  current: CappedInitialLiquidityStage0RunStateSnapshot;
  expected: CappedInitialLiquidityStage0RunStateBinding;
  next: CappedInitialLiquidityStage0RunStateSnapshot;
  nowUnixMs: bigint;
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
  return typeof value === 'string' &&
    RUN_ID_PATTERN.test(value) &&
    value.toLowerCase() !== 'current';
}

function validDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_DIGEST_PATTERN.test(value);
}

function validTimestamp(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n && value <= MAX_UNIX_MS;
}

/** Validate canonical base58 for exactly 32 public-key bytes without web3/RPC. */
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

function isRunState(value: unknown): value is CappedInitialLiquidityStage0RunState {
  return value === 'UNASSESSED' ||
    value === 'CLEAN' ||
    value === 'DIRTY' ||
    value === 'EXECUTION_OBSERVED';
}

function frozenBlocker(
  code: CappedInitialLiquidityStage0RunStateBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0RunStateBlocker {
  return Object.freeze({ code, message });
}

function freezeBlockers(
  blockers: readonly CappedInitialLiquidityStage0RunStateBlocker[],
): readonly CappedInitialLiquidityStage0RunStateBlocker[] {
  return Object.freeze(blockers.map((blocker) => frozenBlocker(blocker.code, blocker.message)));
}

function freezeArtifactRefs(
  refs: CappedInitialLiquidityStage0RunStateArtifactRefs,
): CappedInitialLiquidityStage0RunStateArtifactRefs {
  return Object.freeze({
    approvedMessageRevalidationProofDigest: refs.approvedMessageRevalidationProofDigest,
    freshDynamicReviewDigest: refs.freshDynamicReviewDigest,
    durableCleanStateDigest: refs.durableCleanStateDigest,
    dirtyStateDigest: refs.dirtyStateDigest,
    executionObservationDigest: refs.executionObservationDigest,
  });
}

function freezeSnapshot(
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot,
): CappedInitialLiquidityStage0RunStateSnapshot {
  return Object.freeze({
    ...snapshot,
    artifactRefs: freezeArtifactRefs(snapshot.artifactRefs),
  });
}

function freezeBinding(
  binding: CappedInitialLiquidityStage0RunStateBinding,
): CappedInitialLiquidityStage0RunStateBinding {
  return Object.freeze({ ...binding });
}

function parseArtifactRefs(
  value: unknown,
  blockers: CappedInitialLiquidityStage0RunStateBlocker[],
): CappedInitialLiquidityStage0RunStateArtifactRefs | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'approvedMessageRevalidationProofDigest',
    'freshDynamicReviewDigest',
    'durableCleanStateDigest',
    'dirtyStateDigest',
    'executionObservationDigest',
  ])) {
    blockers.push(frozenBlocker(
      'SNAPSHOT_ARTIFACT_REFS_INVALID',
      'Run-state artifact references must use the exact fixed schema.',
    ));
    return null;
  }
  const values = [
    value.approvedMessageRevalidationProofDigest,
    value.freshDynamicReviewDigest,
    value.durableCleanStateDigest,
    value.dirtyStateDigest,
    value.executionObservationDigest,
  ];
  if (!values.every((item) => item === null || validDigest(item))) {
    blockers.push(frozenBlocker(
      'SNAPSHOT_ARTIFACT_REFS_INVALID',
      'Every non-null run-state artifact reference must be a lowercase sha256 digest.',
    ));
    return null;
  }
  return freezeArtifactRefs({
    approvedMessageRevalidationProofDigest: value.approvedMessageRevalidationProofDigest as string | null,
    freshDynamicReviewDigest: value.freshDynamicReviewDigest as string | null,
    durableCleanStateDigest: value.durableCleanStateDigest as string | null,
    dirtyStateDigest: value.dirtyStateDigest as string | null,
    executionObservationDigest: value.executionObservationDigest as string | null,
  });
}

function artifactRefsMatchState(
  state: CappedInitialLiquidityStage0RunState,
  refs: CappedInitialLiquidityStage0RunStateArtifactRefs,
): boolean {
  if (state === 'UNASSESSED') {
    return refs.approvedMessageRevalidationProofDigest === null &&
      refs.freshDynamicReviewDigest === null &&
      refs.durableCleanStateDigest === null &&
      refs.dirtyStateDigest === null &&
      refs.executionObservationDigest === null;
  }
  if (state === 'CLEAN') {
    return refs.approvedMessageRevalidationProofDigest !== null &&
      refs.freshDynamicReviewDigest !== null &&
      refs.durableCleanStateDigest !== null &&
      refs.dirtyStateDigest === null &&
      refs.executionObservationDigest === null;
  }
  if (state === 'DIRTY') {
    return refs.dirtyStateDigest !== null && refs.executionObservationDigest === null;
  }
  return refs.executionObservationDigest !== null;
}

function parseSnapshot(
  value: unknown,
  blockers: CappedInitialLiquidityStage0RunStateBlocker[],
): CappedInitialLiquidityStage0RunStateSnapshot | null {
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
    'state',
    'revision',
    'stateChangedAtUnixMs',
    'assetInventoryObservationDigest',
    'assetInventoryObservedAtUnixMs',
    'artifactRefs',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND
  ) {
    blockers.push(frozenBlocker(
      'SNAPSHOT_SCHEMA_INVALID',
      'The Stage 0 run-state snapshot must use the exact current schema.',
    ));
    return null;
  }
  if (
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validRunId(value.runId) ||
    !validIdentifier(value.candidateId) ||
    !validIdentifier(value.approvalId) ||
    !validDigest(value.approvalDigest)
  ) {
    blockers.push(frozenBlocker(
      'SNAPSHOT_SCOPE_INVALID',
      'The Stage 0 run-state snapshot contains an invalid immutable scope.',
    ));
    return null;
  }
  if (!isRunState(value.state) || typeof value.revision !== 'bigint' || value.revision < 0n) {
    blockers.push(frozenBlocker(
      'SNAPSHOT_STATE_INVALID',
      'The Stage 0 run-state snapshot contains an invalid state or revision.',
    ));
    return null;
  }
  if (
    !validTimestamp(value.stateChangedAtUnixMs) ||
    !validDigest(value.assetInventoryObservationDigest) ||
    !validTimestamp(value.assetInventoryObservedAtUnixMs) ||
    value.assetInventoryObservedAtUnixMs > value.stateChangedAtUnixMs
  ) {
    blockers.push(frozenBlocker(
      'SNAPSHOT_TIME_INVALID',
      'Run-state observation and state timestamps must be canonical and ordered.',
    ));
    return null;
  }
  const artifactRefs = parseArtifactRefs(value.artifactRefs, blockers);
  if (artifactRefs === null) return null;
  if (!artifactRefsMatchState(value.state, artifactRefs)) {
    blockers.push(frozenBlocker(
      'SNAPSHOT_STATE_INVALID',
      'The run-state artifact references do not prove the declared state.',
    ));
    return null;
  }
  return freezeSnapshot({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
    tenantId: value.tenantId,
    projectWalletId: value.projectWalletId,
    projectWalletAddress: value.projectWalletAddress,
    runId: value.runId,
    candidateId: value.candidateId,
    approvalId: value.approvalId,
    approvalDigest: value.approvalDigest,
    state: value.state,
    revision: value.revision,
    stateChangedAtUnixMs: value.stateChangedAtUnixMs,
    assetInventoryObservationDigest: value.assetInventoryObservationDigest,
    assetInventoryObservedAtUnixMs: value.assetInventoryObservedAtUnixMs,
    artifactRefs,
  });
}

function serializeSnapshot(snapshot: CappedInitialLiquidityStage0RunStateSnapshot): string {
  return JSON.stringify({
    approvalDigest: snapshot.approvalDigest,
    approvalId: snapshot.approvalId,
    artifactRefs: {
      approvedMessageRevalidationProofDigest: snapshot.artifactRefs.approvedMessageRevalidationProofDigest,
      dirtyStateDigest: snapshot.artifactRefs.dirtyStateDigest,
      durableCleanStateDigest: snapshot.artifactRefs.durableCleanStateDigest,
      executionObservationDigest: snapshot.artifactRefs.executionObservationDigest,
      freshDynamicReviewDigest: snapshot.artifactRefs.freshDynamicReviewDigest,
    },
    assetInventoryObservationDigest: snapshot.assetInventoryObservationDigest,
    assetInventoryObservedAtUnixMs: snapshot.assetInventoryObservedAtUnixMs.toString(10),
    candidateId: snapshot.candidateId,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
    projectWalletAddress: snapshot.projectWalletAddress,
    projectWalletId: snapshot.projectWalletId,
    revision: snapshot.revision.toString(10),
    runId: snapshot.runId,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    state: snapshot.state,
    stateChangedAtUnixMs: snapshot.stateChangedAtUnixMs.toString(10),
    tenantId: snapshot.tenantId,
  });
}

function digestSnapshot(snapshot: CappedInitialLiquidityStage0RunStateSnapshot): string {
  return 'sha256:' + createHash('sha256').update(serializeSnapshot(snapshot)).digest('hex');
}

function bindingFrom(
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot,
): CappedInitialLiquidityStage0RunStateBinding {
  return freezeBinding({
    tenantId: snapshot.tenantId,
    projectWalletId: snapshot.projectWalletId,
    projectWalletAddress: snapshot.projectWalletAddress,
    runId: snapshot.runId,
    candidateId: snapshot.candidateId,
    approvalId: snapshot.approvalId,
    approvalDigest: snapshot.approvalDigest,
    snapshotDigest: digestSnapshot(snapshot),
  });
}

function parseBinding(
  value: unknown,
  blockers: CappedInitialLiquidityStage0RunStateBlocker[],
): CappedInitialLiquidityStage0RunStateBinding | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'tenantId',
    'projectWalletId',
    'projectWalletAddress',
    'runId',
    'candidateId',
    'approvalId',
    'approvalDigest',
    'snapshotDigest',
  ]) ||
    !validIdentifier(value.tenantId) ||
    !validIdentifier(value.projectWalletId) ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validRunId(value.runId) ||
    !validIdentifier(value.candidateId) ||
    !validIdentifier(value.approvalId) ||
    !validDigest(value.approvalDigest) ||
    !validDigest(value.snapshotDigest)
  ) {
    blockers.push(frozenBlocker(
      'EXPECTED_BINDING_INVALID',
      'The expected Stage 0 run-state binding must contain exact canonical scope and digest fields.',
    ));
    return null;
  }
  return freezeBinding({
    tenantId: value.tenantId,
    projectWalletId: value.projectWalletId,
    projectWalletAddress: value.projectWalletAddress,
    runId: value.runId,
    candidateId: value.candidateId,
    approvalId: value.approvalId,
    approvalDigest: value.approvalDigest,
    snapshotDigest: value.snapshotDigest,
  });
}

function bindingMatches(
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot,
  expected: CappedInitialLiquidityStage0RunStateBinding,
): boolean {
  const actual = bindingFrom(snapshot);
  return actual.tenantId === expected.tenantId &&
    actual.projectWalletId === expected.projectWalletId &&
    actual.projectWalletAddress === expected.projectWalletAddress &&
    actual.runId === expected.runId &&
    actual.candidateId === expected.candidateId &&
    actual.approvalId === expected.approvalId &&
    actual.approvalDigest === expected.approvalDigest &&
    actual.snapshotDigest === expected.snapshotDigest;
}

function immutableScopesMatch(
  current: CappedInitialLiquidityStage0RunStateSnapshot,
  next: CappedInitialLiquidityStage0RunStateSnapshot,
): boolean {
  return current.tenantId === next.tenantId &&
    current.projectWalletId === next.projectWalletId &&
    current.projectWalletAddress === next.projectWalletAddress &&
    current.runId === next.runId &&
    current.candidateId === next.candidateId &&
    current.approvalId === next.approvalId &&
    current.approvalDigest === next.approvalDigest;
}

function transitionAllowed(
  from: CappedInitialLiquidityStage0RunState,
  to: CappedInitialLiquidityStage0RunState,
): boolean {
  if (from === 'UNASSESSED') return true;
  if (from === 'CLEAN') {
    return to === 'CLEAN' || to === 'DIRTY' || to === 'EXECUTION_OBSERVED';
  }
  if (from === 'DIRTY') {
    return to === 'DIRTY' || to === 'EXECUTION_OBSERVED';
  }
  return to === 'EXECUTION_OBSERVED';
}

function cleanInventoryIsFresh(
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot,
  nowUnixMs: bigint,
): boolean {
  return nowUnixMs >= snapshot.assetInventoryObservedAtUnixMs &&
    nowUnixMs - snapshot.assetInventoryObservedAtUnixMs <=
      CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_MAX_ASSET_INVENTORY_AGE_MS;
}

function inspectionReport(
  status: CappedInitialLiquidityStage0RunState | 'BLOCKED',
  blockers: readonly CappedInitialLiquidityStage0RunStateBlocker[],
): CappedInitialLiquidityStage0RunStateInspectionReport {
  return Object.freeze({
    status,
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    blockers: freezeBlockers(blockers),
  });
}

function transitionReport(
  status: 'TRANSITION_READY' | 'BLOCKED',
  fromState: CappedInitialLiquidityStage0RunState | null,
  toState: CappedInitialLiquidityStage0RunState | null,
  blockers: readonly CappedInitialLiquidityStage0RunStateBlocker[],
): CappedInitialLiquidityStage0RunStateTransitionReport {
  return Object.freeze({
    status,
    fromState,
    toState,
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    blockers: freezeBlockers(blockers),
  });
}

/** Parse, copy, and freeze one exact data-only run-state snapshot. */
export function canonicalizeCappedInitialLiquidityStage0RunStateSnapshot(
  value: unknown,
): CappedInitialLiquidityStage0RunStateSnapshot | null {
  return parseSnapshot(value, []);
}

/** Stable JSON with alphabetic keys and decimal-string bigint fields. */
export function serializeCappedInitialLiquidityStage0RunStateSnapshot(value: unknown): string | null {
  const snapshot = canonicalizeCappedInitialLiquidityStage0RunStateSnapshot(value);
  return snapshot === null ? null : serializeSnapshot(snapshot);
}

/** SHA-256 over exact canonical run-state snapshot evidence. */
export function digestCappedInitialLiquidityStage0RunStateSnapshot(value: unknown): string | null {
  const serialized = serializeCappedInitialLiquidityStage0RunStateSnapshot(value);
  return serialized === null
    ? null
    : 'sha256:' + createHash('sha256').update(serialized).digest('hex');
}

/** Return immutable scope and digest for a future storage compare-and-swap. */
export function bindingForCappedInitialLiquidityStage0RunStateSnapshot(
  value: unknown,
): CappedInitialLiquidityStage0RunStateBinding | null {
  const snapshot = canonicalizeCappedInitialLiquidityStage0RunStateSnapshot(value);
  return snapshot === null ? null : bindingFrom(snapshot);
}

/**
 * Inspect one snapshot relative to an injected trusted time. CLEAN fails
 * closed when the inventory observation is stale; no result authorizes work.
 */
export function inspectCappedInitialLiquidityStage0RunState(
  input: CappedInitialLiquidityStage0RunStateInspectionInput | unknown,
): CappedInitialLiquidityStage0RunStateInspectionReport {
  const blockers: CappedInitialLiquidityStage0RunStateBlocker[] = [];
  if (!isPlainDataRecord(input) || !hasExactKeys(input, ['snapshot', 'expected', 'nowUnixMs'])) {
    return inspectionReport('BLOCKED', [frozenBlocker(
      'INPUT_SCHEMA_INVALID',
      'Run-state inspection must use exactly snapshot, expected, and nowUnixMs.',
    )]);
  }
  const snapshot = parseSnapshot(input.snapshot, blockers);
  const expected = parseBinding(input.expected, blockers);
  const nowUnixMs = input.nowUnixMs;
  if (!validTimestamp(nowUnixMs)) {
    blockers.push(frozenBlocker(
      'CURRENT_TIME_INVALID',
      'nowUnixMs must be a bounded non-negative bigint timestamp.',
    ));
    return inspectionReport('BLOCKED', blockers);
  }
  if (snapshot === null || expected === null || blockers.length > 0) {
    return inspectionReport('BLOCKED', blockers);
  }
  if (nowUnixMs < snapshot.stateChangedAtUnixMs) {
    return inspectionReport('BLOCKED', [frozenBlocker(
      'CURRENT_TIME_INVALID',
      'nowUnixMs cannot precede the run-state snapshot timestamp.',
    )]);
  }
  if (!bindingMatches(snapshot, expected)) {
    return inspectionReport('BLOCKED', [frozenBlocker(
      'EXPECTED_BINDING_MISMATCH',
      'The expected run-state scope or snapshot digest does not match.',
    )]);
  }
  if (snapshot.state === 'CLEAN' && !cleanInventoryIsFresh(snapshot, nowUnixMs)) {
    return inspectionReport('BLOCKED', [frozenBlocker(
      'ASSET_INVENTORY_STALE',
      'A CLEAN run state requires a current read-only wallet asset inventory.',
    )]);
  }
  return inspectionReport(snapshot.state, []);
}

/**
 * Validate one proposed monotonic snapshot transition. The report contains
 * state labels only; it never returns an artifact, snapshot, or capability.
 */
export function transitionCappedInitialLiquidityStage0RunState(
  input: CappedInitialLiquidityStage0RunStateTransitionInput | unknown,
): CappedInitialLiquidityStage0RunStateTransitionReport {
  const blockers: CappedInitialLiquidityStage0RunStateBlocker[] = [];
  if (!isPlainDataRecord(input) || !hasExactKeys(input, ['current', 'expected', 'next', 'nowUnixMs'])) {
    return transitionReport('BLOCKED', null, null, [frozenBlocker(
      'INPUT_SCHEMA_INVALID',
      'Run-state transition must use exactly current, expected, next, and nowUnixMs.',
    )]);
  }
  const current = parseSnapshot(input.current, blockers);
  const expected = parseBinding(input.expected, blockers);
  const next = parseSnapshot(input.next, blockers);
  const nowUnixMs = input.nowUnixMs;
  if (!validTimestamp(nowUnixMs)) {
    blockers.push(frozenBlocker(
      'CURRENT_TIME_INVALID',
      'nowUnixMs must be a bounded non-negative bigint timestamp.',
    ));
    return transitionReport('BLOCKED', null, null, blockers);
  }
  if (current === null || expected === null || next === null || blockers.length > 0) {
    return transitionReport('BLOCKED', null, null, blockers);
  }
  if (nowUnixMs < current.stateChangedAtUnixMs) {
    return transitionReport('BLOCKED', current.state, next.state, [frozenBlocker(
      'CURRENT_TIME_INVALID',
      'nowUnixMs cannot precede the current run-state timestamp.',
    )]);
  }
  if (!bindingMatches(current, expected)) {
    return transitionReport('BLOCKED', current.state, next.state, [frozenBlocker(
      'EXPECTED_BINDING_MISMATCH',
      'The expected run-state scope or snapshot digest does not match.',
    )]);
  }
  if (!immutableScopesMatch(current, next)) {
    return transitionReport('BLOCKED', current.state, next.state, [frozenBlocker(
      'NEXT_SCOPE_MISMATCH',
      'The next run-state snapshot must retain the exact immutable scope.',
    )]);
  }
  if (next.revision !== current.revision + 1n) {
    return transitionReport('BLOCKED', current.state, next.state, [frozenBlocker(
      'NEXT_REVISION_INVALID',
      'The next run-state snapshot must advance revision by exactly one.',
    )]);
  }
  if (
    next.stateChangedAtUnixMs !== nowUnixMs ||
    next.stateChangedAtUnixMs < current.stateChangedAtUnixMs ||
    next.assetInventoryObservedAtUnixMs < current.assetInventoryObservedAtUnixMs ||
    next.assetInventoryObservedAtUnixMs > nowUnixMs
  ) {
    return transitionReport('BLOCKED', current.state, next.state, [frozenBlocker(
      'NEXT_TIME_INVALID',
      'The next snapshot must use the injected transition time and ordered inventory evidence.',
    )]);
  }
  if (!transitionAllowed(current.state, next.state)) {
    return transitionReport('BLOCKED', current.state, next.state, [frozenBlocker(
      'NON_MONOTONIC_TRANSITION',
      'DIRTY and EXECUTION_OBSERVED run states cannot return to CLEAN or UNASSESSED.',
    )]);
  }
  if (next.state === 'CLEAN' && !cleanInventoryIsFresh(next, nowUnixMs)) {
    return transitionReport('BLOCKED', current.state, next.state, [frozenBlocker(
      'ASSET_INVENTORY_STALE',
      'A transition to CLEAN requires a current read-only wallet asset inventory.',
    )]);
  }
  return transitionReport('TRANSITION_READY', current.state, next.state, []);
}
