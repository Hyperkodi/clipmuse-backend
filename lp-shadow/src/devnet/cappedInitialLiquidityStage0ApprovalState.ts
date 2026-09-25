/**
 * Pure, no-I/O durable-approval domain contract for Stage 0.  It models the
 * records a future atomic store must persist, but deliberately owns no store,
 * signer, RPC client, transaction, or network capability.
 *
 * The important safety property is monotonicity: a record can move from
 * PENDING to CONSUMING exactly once, then to one terminal state.  It can never
 * return to PENDING.  A future worker must persist the returned compare-and-
 * swap precondition before it invokes any real signer.
 */

import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND =
  'CAPPED_DEVNET_STAGE0_SIGN_ONLY_APPROVAL' as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION = 'SIGN_ONLY' as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE = 'TEST_MINT_SETUP' as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND =
  'CAPPED_DEVNET_STAGE0_ONE_USE_APPROVAL_RECORD' as const;

/** The Stage 0 review itself never permits more than 0.4 SOL of setup debit. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_MAX_DEBIT_LAMPORTS = 400_000_000n;

const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;

export type CappedInitialLiquidityStage0ApprovalPayload = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND;
  approvalId: string;
  authorization: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION;
  approved: true;
  stage: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE;
  runId: string;
  projectWalletAddress: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
  expiresAtUnixMs: bigint;
}>;

/**
 * The future signer boundary should derive this from freshly recomputed review
 * facts, then require exact equality before it claims a stored approval.
 */
export type CappedInitialLiquidityStage0ApprovalBinding = Readonly<{
  approvalId: string;
  runId: string;
  projectWalletAddress: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
  expiresAtUnixMs: bigint;
}>;

export type CappedInitialLiquidityStage0ApprovalState =
  | 'PENDING'
  | 'CONSUMING'
  | 'CONSUMED'
  | 'FAILED';

/**
 * All failure reasons are terminal. In particular, an ambiguous worker crash
 * is never retried with the same human approval.
 */
export type CappedInitialLiquidityStage0ApprovalFailureCode =
  | 'SIGNER_UNAVAILABLE'
  | 'SIGNER_REJECTED'
  | 'SIGNATURE_REJECTED'
  | 'APPROVAL_EXPIRED'
  | 'WORKER_ABORTED_OR_UNKNOWN';

export type CappedInitialLiquidityStage0ApprovalRecord = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND;
  approval: CappedInitialLiquidityStage0ApprovalPayload;
  /** SHA-256 of the canonical approval payload serialization below. */
  approvalDigest: string;
  state: CappedInitialLiquidityStage0ApprovalState;
  /** Incremented on every allowed state change; use this in an atomic CAS. */
  revision: bigint;
  issuedAtUnixMs: bigint;
  stateChangedAtUnixMs: bigint;
  /** Present from CONSUMING onward and never changes. */
  consumptionId: string | null;
  failureCode: CappedInitialLiquidityStage0ApprovalFailureCode | null;
}>;

export type CappedInitialLiquidityStage0ApprovalBlockerCode =
  | 'INPUT_INVALID'
  | 'PAYLOAD_SCHEMA_INVALID'
  | 'APPROVAL_ID_INVALID'
  | 'RUN_ID_INVALID'
  | 'PROJECT_WALLET_INVALID'
  | 'REVIEW_DIGEST_INVALID'
  | 'MESSAGE_DIGEST_INVALID'
  | 'DEBIT_CAP_INVALID'
  | 'EXPIRY_INVALID'
  | 'CURRENT_TIME_INVALID'
  | 'RECORD_SCHEMA_INVALID'
  | 'RECORD_INTEGRITY_MISMATCH'
  | 'RECORD_STATE_INVALID'
  | 'EXPECTED_BINDING_INVALID'
  | 'EXPECTED_BINDING_MISMATCH'
  | 'CONSUMPTION_ID_INVALID'
  | 'CONSUMPTION_ID_MISMATCH'
  | 'FAILURE_CODE_INVALID'
  | 'APPROVAL_NOT_PENDING'
  | 'APPROVAL_NOT_CONSUMING'
  | 'APPROVAL_EXPIRED';

export type CappedInitialLiquidityStage0ApprovalBlocker = Readonly<{
  code: CappedInitialLiquidityStage0ApprovalBlockerCode;
  message: string;
}>;

export type CappedInitialLiquidityStage0ApprovalIssueReport = Readonly<{
  status: 'ISSUED' | 'BLOCKED';
  approval: CappedInitialLiquidityStage0ApprovalPayload | null;
  binding: CappedInitialLiquidityStage0ApprovalBinding | null;
  approvalDigest: string | null;
  /** Insert this by approvalId only if no existing record has that ID. */
  record: CappedInitialLiquidityStage0ApprovalRecord | null;
  blockers: readonly CappedInitialLiquidityStage0ApprovalBlocker[];
}>;

/**
 * A store must atomically write nextRecord only when both expected values
 * match its current row. This prevents two workers from claiming PENDING.
 */
export type CappedInitialLiquidityStage0ApprovalAtomicWrite = Readonly<{
  approvalId: string;
  expectedState: CappedInitialLiquidityStage0ApprovalState;
  expectedRevision: bigint;
  nextRecord: CappedInitialLiquidityStage0ApprovalRecord;
}>;

export type CappedInitialLiquidityStage0ApprovalTransitionReport = Readonly<{
  status: 'TRANSITION_READY' | 'BLOCKED';
  /** The resulting state if this compare-and-swap is successfully persisted. */
  outcome: CappedInitialLiquidityStage0ApprovalState | null;
  atomicWrite: CappedInitialLiquidityStage0ApprovalAtomicWrite | null;
  blockers: readonly CappedInitialLiquidityStage0ApprovalBlocker[];
}>;

export type CappedInitialLiquidityStage0ApprovalIssueInput = {
  approval: CappedInitialLiquidityStage0ApprovalPayload;
  nowUnixMs: bigint;
};

export type CappedInitialLiquidityStage0ApprovalClaimInput = {
  record: CappedInitialLiquidityStage0ApprovalRecord;
  expected: CappedInitialLiquidityStage0ApprovalBinding;
  consumptionId: string;
  nowUnixMs: bigint;
};

export type CappedInitialLiquidityStage0ApprovalConsumeInput = {
  record: CappedInitialLiquidityStage0ApprovalRecord;
  expected: CappedInitialLiquidityStage0ApprovalBinding;
  consumptionId: string;
  nowUnixMs: bigint;
};

export type CappedInitialLiquidityStage0ApprovalFailInput =
  CappedInitialLiquidityStage0ApprovalConsumeInput & {
    failureCode: CappedInitialLiquidityStage0ApprovalFailureCode;
  };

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

function hasExactKeys(record: UnknownRecord, expectedKeys: readonly string[]): boolean {
  const actualKeys = Object.keys(record).sort();
  const sortedExpectedKeys = [...expectedKeys].sort();
  return actualKeys.length === sortedExpectedKeys.length &&
    actualKeys.every((key, index) => key === sortedExpectedKeys[index]);
}

function freezeBlockers(
  blockers: readonly CappedInitialLiquidityStage0ApprovalBlocker[],
): readonly CappedInitialLiquidityStage0ApprovalBlocker[] {
  return Object.freeze(blockers.map((blocker) => Object.freeze({ ...blocker })));
}

function block(
  blockers: CappedInitialLiquidityStage0ApprovalBlocker[],
  code: CappedInitialLiquidityStage0ApprovalBlockerCode,
  message: string,
): void {
  blockers.push(Object.freeze({ code, message }));
}

function isCanonicalPublicKey(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() !== value || value.length === 0) return false;
  try {
    return new PublicKey(value).toBase58() === value;
  } catch {
    return false;
  }
}

function validTimestamp(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n;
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

function validDebitCap(value: unknown): value is bigint {
  return typeof value === 'bigint' &&
    value > 0n &&
    value <= CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_MAX_DEBIT_LAMPORTS;
}

function freezeApproval(
  approval: Omit<CappedInitialLiquidityStage0ApprovalPayload, never>,
): CappedInitialLiquidityStage0ApprovalPayload {
  return Object.freeze({ ...approval });
}

function freezeBinding(
  binding: Omit<CappedInitialLiquidityStage0ApprovalBinding, never>,
): CappedInitialLiquidityStage0ApprovalBinding {
  return Object.freeze({ ...binding });
}

/**
 * Parse every field and create a new, frozen value. The caller's object is
 * never retained, which prevents later mutation from altering issued records.
 */
function parseApprovalPayload(
  value: unknown,
  blockers: CappedInitialLiquidityStage0ApprovalBlocker[],
): CappedInitialLiquidityStage0ApprovalPayload | null {
  if (
    !isPlainDataRecord(value) ||
    !hasExactKeys(value, [
      'schemaVersion',
      'kind',
      'approvalId',
      'authorization',
      'approved',
      'stage',
      'runId',
      'projectWalletAddress',
      'reviewDigest',
      'messageSha256',
      'maxStage0DebitLamports',
      'expiresAtUnixMs',
    ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND ||
    value.authorization !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION ||
    value.approved !== true ||
    value.stage !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE
  ) {
    block(blockers, 'PAYLOAD_SCHEMA_INVALID', 'The approval payload must use the exact Stage 0 sign-only schema.');
    return null;
  }
  if (!validIdentifier(value.approvalId)) {
    block(blockers, 'APPROVAL_ID_INVALID', 'approvalId must be a canonical non-empty durable identifier.');
  }
  if (!validRunId(value.runId)) {
    block(blockers, 'RUN_ID_INVALID', 'runId must be the canonical Stage 0 run identifier.');
  }
  if (!isCanonicalPublicKey(value.projectWalletAddress)) {
    block(blockers, 'PROJECT_WALLET_INVALID', 'projectWalletAddress must be a canonical Solana public key.');
  }
  if (!validDigest(value.reviewDigest)) {
    block(blockers, 'REVIEW_DIGEST_INVALID', 'reviewDigest must be a lowercase sha256 digest.');
  }
  if (!validDigest(value.messageSha256)) {
    block(blockers, 'MESSAGE_DIGEST_INVALID', 'messageSha256 must be a lowercase sha256 digest.');
  }
  if (!validDebitCap(value.maxStage0DebitLamports)) {
    block(
      blockers,
      'DEBIT_CAP_INVALID',
      'maxStage0DebitLamports must be a positive bigint no greater than the fixed 0.4-SOL Stage 0 allowance.',
    );
  }
  if (!validTimestamp(value.expiresAtUnixMs)) {
    block(blockers, 'EXPIRY_INVALID', 'expiresAtUnixMs must be a non-negative bigint millisecond timestamp.');
  }
  if (blockers.length > 0) return null;

  return freezeApproval({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
    approvalId: value.approvalId as string,
    authorization: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION,
    approved: true,
    stage: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
    runId: value.runId as string,
    projectWalletAddress: value.projectWalletAddress as string,
    reviewDigest: value.reviewDigest as string,
    messageSha256: value.messageSha256 as string,
    maxStage0DebitLamports: value.maxStage0DebitLamports as bigint,
    expiresAtUnixMs: value.expiresAtUnixMs as bigint,
  });
}

function bindingFromApproval(
  approval: CappedInitialLiquidityStage0ApprovalPayload,
): CappedInitialLiquidityStage0ApprovalBinding {
  return freezeBinding({
    approvalId: approval.approvalId,
    runId: approval.runId,
    projectWalletAddress: approval.projectWalletAddress,
    reviewDigest: approval.reviewDigest,
    messageSha256: approval.messageSha256,
    maxStage0DebitLamports: approval.maxStage0DebitLamports,
    expiresAtUnixMs: approval.expiresAtUnixMs,
  });
}

function parseExpectedBinding(
  value: unknown,
  blockers: CappedInitialLiquidityStage0ApprovalBlocker[],
): CappedInitialLiquidityStage0ApprovalBinding | null {
  if (
    !isPlainDataRecord(value) ||
    !hasExactKeys(value, [
      'approvalId',
      'runId',
      'projectWalletAddress',
      'reviewDigest',
      'messageSha256',
      'maxStage0DebitLamports',
      'expiresAtUnixMs',
    ])
  ) {
    block(blockers, 'EXPECTED_BINDING_INVALID', 'The expected Stage 0 approval binding must have exactly its seven bound fields.');
    return null;
  }
  if (
    !validIdentifier(value.approvalId) ||
    !validRunId(value.runId) ||
    !isCanonicalPublicKey(value.projectWalletAddress) ||
    !validDigest(value.reviewDigest) ||
    !validDigest(value.messageSha256) ||
    !validDebitCap(value.maxStage0DebitLamports) ||
    !validTimestamp(value.expiresAtUnixMs)
  ) {
    block(blockers, 'EXPECTED_BINDING_INVALID', 'The expected Stage 0 approval binding contains an invalid bound value.');
    return null;
  }
  return freezeBinding({
    approvalId: value.approvalId,
    runId: value.runId,
    projectWalletAddress: value.projectWalletAddress,
    reviewDigest: value.reviewDigest,
    messageSha256: value.messageSha256,
    maxStage0DebitLamports: value.maxStage0DebitLamports,
    expiresAtUnixMs: value.expiresAtUnixMs,
  });
}

function matchingBinding(
  approval: CappedInitialLiquidityStage0ApprovalPayload,
  expected: CappedInitialLiquidityStage0ApprovalBinding,
): boolean {
  return approval.approvalId === expected.approvalId &&
    approval.runId === expected.runId &&
    approval.projectWalletAddress === expected.projectWalletAddress &&
    approval.reviewDigest === expected.reviewDigest &&
    approval.messageSha256 === expected.messageSha256 &&
    approval.maxStage0DebitLamports === expected.maxStage0DebitLamports &&
    approval.expiresAtUnixMs === expected.expiresAtUnixMs;
}

function isState(value: unknown): value is CappedInitialLiquidityStage0ApprovalState {
  return value === 'PENDING' || value === 'CONSUMING' || value === 'CONSUMED' || value === 'FAILED';
}

function isFailureCode(value: unknown): value is CappedInitialLiquidityStage0ApprovalFailureCode {
  return value === 'SIGNER_UNAVAILABLE' ||
    value === 'SIGNER_REJECTED' ||
    value === 'SIGNATURE_REJECTED' ||
    value === 'APPROVAL_EXPIRED' ||
    value === 'WORKER_ABORTED_OR_UNKNOWN';
}

function stateFieldsAreValid(
  state: CappedInitialLiquidityStage0ApprovalState,
  revision: bigint,
  consumptionId: string | null,
  failureCode: CappedInitialLiquidityStage0ApprovalFailureCode | null,
): boolean {
  switch (state) {
    case 'PENDING':
      return revision === 0n && consumptionId === null && failureCode === null;
    case 'CONSUMING':
      return revision === 1n && consumptionId !== null && failureCode === null;
    case 'CONSUMED':
      return revision === 2n && consumptionId !== null && failureCode === null;
    case 'FAILED':
      return revision === 2n && consumptionId !== null && failureCode !== null;
  }
}

function freezeRecord(
  record: Omit<CappedInitialLiquidityStage0ApprovalRecord, never>,
): CappedInitialLiquidityStage0ApprovalRecord {
  return Object.freeze({
    ...record,
    approval: freezeApproval(record.approval),
  });
}

/**
 * Recreate and verify a stored record before every transition. This makes an
 * altered digest, invalid state shape, or attempted rewind fail closed.
 */
function parseRecord(
  value: unknown,
  blockers: CappedInitialLiquidityStage0ApprovalBlocker[],
): CappedInitialLiquidityStage0ApprovalRecord | null {
  if (
    !isPlainDataRecord(value) ||
    !hasExactKeys(value, [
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
    ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND
  ) {
    block(blockers, 'RECORD_SCHEMA_INVALID', 'The stored approval record does not use the exact durable-record schema.');
    return null;
  }

  const approvalBlockers: CappedInitialLiquidityStage0ApprovalBlocker[] = [];
  const approval = parseApprovalPayload(value.approval, approvalBlockers);
  if (approval === null) {
    block(blockers, 'RECORD_SCHEMA_INVALID', 'The stored record contains an invalid approval payload.');
    return null;
  }
  const approvalDigest = value.approvalDigest;
  if (typeof approvalDigest !== 'string' || approvalDigest !== digestCappedInitialLiquidityStage0ApprovalPayload(approval)) {
    block(blockers, 'RECORD_INTEGRITY_MISMATCH', 'The stored approval digest does not match its canonical immutable payload.');
    return null;
  }
  if (
    !isState(value.state) ||
    typeof value.revision !== 'bigint' ||
    value.revision < 0n ||
    !validTimestamp(value.issuedAtUnixMs) ||
    !validTimestamp(value.stateChangedAtUnixMs) ||
    value.stateChangedAtUnixMs < value.issuedAtUnixMs ||
    value.issuedAtUnixMs >= approval.expiresAtUnixMs ||
    (value.consumptionId !== null && !validIdentifier(value.consumptionId)) ||
    (value.failureCode !== null && !isFailureCode(value.failureCode)) ||
    !stateFieldsAreValid(value.state, value.revision, value.consumptionId, value.failureCode)
  ) {
    block(blockers, 'RECORD_STATE_INVALID', 'The stored approval record attempts an invalid or non-monotonic state shape.');
    return null;
  }
  if (value.state === 'PENDING' && value.stateChangedAtUnixMs !== value.issuedAtUnixMs) {
    block(blockers, 'RECORD_STATE_INVALID', 'A PENDING approval must retain its original issuance timestamp.');
    return null;
  }
  return freezeRecord({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
    approval,
    approvalDigest,
    state: value.state,
    revision: value.revision,
    issuedAtUnixMs: value.issuedAtUnixMs,
    stateChangedAtUnixMs: value.stateChangedAtUnixMs,
    consumptionId: value.consumptionId,
    failureCode: value.failureCode,
  });
}

function transitionReport(
  record: CappedInitialLiquidityStage0ApprovalRecord,
  nextRecord: CappedInitialLiquidityStage0ApprovalRecord,
  blockers: readonly CappedInitialLiquidityStage0ApprovalBlocker[] = [],
): CappedInitialLiquidityStage0ApprovalTransitionReport {
  const atomicWrite: CappedInitialLiquidityStage0ApprovalAtomicWrite = Object.freeze({
    approvalId: record.approval.approvalId,
    expectedState: record.state,
    expectedRevision: record.revision,
    nextRecord,
  });
  return Object.freeze({
    status: 'TRANSITION_READY',
    outcome: nextRecord.state,
    atomicWrite,
    blockers: freezeBlockers(blockers),
  });
}

function blockedTransition(
  blockers: readonly CappedInitialLiquidityStage0ApprovalBlocker[],
): CappedInitialLiquidityStage0ApprovalTransitionReport {
  return Object.freeze({
    status: 'BLOCKED',
    outcome: null,
    atomicWrite: null,
    blockers: freezeBlockers(blockers),
  });
}

function transitionInputs(
  input: unknown,
  expectedKeys: readonly string[],
): {
  raw: UnknownRecord | null;
  blockers: CappedInitialLiquidityStage0ApprovalBlocker[];
} {
  const blockers: CappedInitialLiquidityStage0ApprovalBlocker[] = [];
  const raw = isPlainDataRecord(input) ? input : null;
  if (raw === null || !hasExactKeys(raw, expectedKeys)) {
    block(blockers, 'INPUT_INVALID', 'The Stage 0 approval transition input must have exactly its required fields.');
  }
  return { raw, blockers };
}

function parseTransitionCore(
  raw: UnknownRecord | null,
  blockers: CappedInitialLiquidityStage0ApprovalBlocker[],
): {
  record: CappedInitialLiquidityStage0ApprovalRecord | null;
  expected: CappedInitialLiquidityStage0ApprovalBinding | null;
  nowUnixMs: bigint | null;
} {
  const record = parseRecord(raw?.record, blockers);
  const expected = parseExpectedBinding(raw?.expected, blockers);
  const nowCandidate = raw?.nowUnixMs;
  const nowUnixMs = validTimestamp(nowCandidate) ? nowCandidate : null;
  if (nowUnixMs === null) {
    block(blockers, 'CURRENT_TIME_INVALID', 'nowUnixMs must be a non-negative bigint millisecond timestamp.');
  }
  if (record !== null && expected !== null && !matchingBinding(record.approval, expected)) {
    block(blockers, 'EXPECTED_BINDING_MISMATCH', 'The stored approval is not bound to the freshly expected Stage 0 review and message.');
  }
  if (record !== null && nowUnixMs !== null && nowUnixMs < record.stateChangedAtUnixMs) {
    block(blockers, 'CURRENT_TIME_INVALID', 'nowUnixMs cannot precede the approval record’s latest state change.');
  }
  return { record, expected, nowUnixMs };
}

function terminalRecord(
  record: CappedInitialLiquidityStage0ApprovalRecord,
  state: 'CONSUMED' | 'FAILED',
  nowUnixMs: bigint,
  failureCode: CappedInitialLiquidityStage0ApprovalFailureCode | null,
): CappedInitialLiquidityStage0ApprovalRecord {
  return freezeRecord({
    ...record,
    state,
    revision: 2n,
    stateChangedAtUnixMs: nowUnixMs,
    failureCode,
  });
}

/**
 * Returns a canonical, frozen payload or null. It performs no clock read and
 * makes no persistence decision; issueCappedInitialLiquidityStage0Approval
 * performs the time-sensitive issuance check.
 */
export function canonicalizeCappedInitialLiquidityStage0ApprovalPayload(
  value: unknown,
): CappedInitialLiquidityStage0ApprovalPayload | null {
  return parseApprovalPayload(value, []);
}

/**
 * Canonical cross-process serialization. Lamport and timestamp bigints are
 * decimal strings because JSON itself cannot represent bigint values.
 */
export function serializeCappedInitialLiquidityStage0ApprovalPayload(value: unknown): string | null {
  const approval = canonicalizeCappedInitialLiquidityStage0ApprovalPayload(value);
  if (approval === null) return null;
  return JSON.stringify({
    approvalId: approval.approvalId,
    approved: approval.approved,
    authorization: approval.authorization,
    expiresAtUnixMs: approval.expiresAtUnixMs.toString(),
    kind: approval.kind,
    maxStage0DebitLamports: approval.maxStage0DebitLamports.toString(),
    messageSha256: approval.messageSha256,
    projectWalletAddress: approval.projectWalletAddress,
    reviewDigest: approval.reviewDigest,
    runId: approval.runId,
    schemaVersion: approval.schemaVersion,
    stage: approval.stage,
  });
}

export function digestCappedInitialLiquidityStage0ApprovalPayload(value: unknown): string | null {
  const serialized = serializeCappedInitialLiquidityStage0ApprovalPayload(value);
  return serialized === null
    ? null
    : `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

export function bindingForCappedInitialLiquidityStage0Approval(
  value: unknown,
): CappedInitialLiquidityStage0ApprovalBinding | null {
  const approval = canonicalizeCappedInitialLiquidityStage0ApprovalPayload(value);
  return approval === null ? null : bindingFromApproval(approval);
}

/**
 * Validate and freeze an approval before a future store inserts it under its
 * unique approvalId. Issuance itself is not persistence: the caller must make
 * that insert atomic and reject duplicate IDs.
 */
export function issueCappedInitialLiquidityStage0Approval(
  input: CappedInitialLiquidityStage0ApprovalIssueInput | unknown,
): CappedInitialLiquidityStage0ApprovalIssueReport {
  const blockers: CappedInitialLiquidityStage0ApprovalBlocker[] = [];
  const raw = isPlainDataRecord(input) ? input : null;
  if (raw === null || !hasExactKeys(raw, ['approval', 'nowUnixMs'])) {
    block(blockers, 'INPUT_INVALID', 'The Stage 0 approval issuance input must contain only approval and nowUnixMs.');
  }
  const approval = parseApprovalPayload(raw?.approval, blockers);
  const nowUnixMs = validTimestamp(raw?.nowUnixMs) ? raw?.nowUnixMs : null;
  if (nowUnixMs === null) {
    block(blockers, 'CURRENT_TIME_INVALID', 'nowUnixMs must be a non-negative bigint millisecond timestamp.');
  }
  if (approval !== null && nowUnixMs !== null && approval.expiresAtUnixMs <= nowUnixMs) {
    block(blockers, 'APPROVAL_EXPIRED', 'A Stage 0 approval must still be unexpired at issuance.');
  }
  if (approval === null || nowUnixMs === null || blockers.length > 0) {
    return Object.freeze({
      status: 'BLOCKED',
      approval: null,
      binding: null,
      approvalDigest: null,
      record: null,
      blockers: freezeBlockers(blockers),
    });
  }
  const approvalDigest = digestCappedInitialLiquidityStage0ApprovalPayload(approval);
  if (approvalDigest === null) {
    // This cannot happen after parsing, but do not issue if a future edit makes it possible.
    block(blockers, 'RECORD_INTEGRITY_MISMATCH', 'The canonical approval payload could not be digested.');
    return Object.freeze({
      status: 'BLOCKED',
      approval: null,
      binding: null,
      approvalDigest: null,
      record: null,
      blockers: freezeBlockers(blockers),
    });
  }
  const record = freezeRecord({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
    approval,
    approvalDigest,
    state: 'PENDING',
    revision: 0n,
    issuedAtUnixMs: nowUnixMs,
    stateChangedAtUnixMs: nowUnixMs,
    consumptionId: null,
    failureCode: null,
  });
  return Object.freeze({
    status: 'ISSUED',
    approval,
    binding: bindingFromApproval(approval),
    approvalDigest,
    record,
    blockers: freezeBlockers([]),
  });
}

/**
 * Claim a PENDING record for exactly one future sign attempt. Persist the
 * returned compare-and-swap first. If it loses the race, do not invoke a
 * signer and reload the record; every non-PENDING state is a replay refusal.
 */
export function claimCappedInitialLiquidityStage0Approval(
  input: CappedInitialLiquidityStage0ApprovalClaimInput | unknown,
): CappedInitialLiquidityStage0ApprovalTransitionReport {
  const { raw, blockers } = transitionInputs(input, [
    'record',
    'expected',
    'consumptionId',
    'nowUnixMs',
  ]);
  const { record, expected, nowUnixMs } = parseTransitionCore(raw, blockers);
  const consumptionId = validIdentifier(raw?.consumptionId) ? raw?.consumptionId : null;
  if (consumptionId === null) {
    block(blockers, 'CONSUMPTION_ID_INVALID', 'consumptionId must be a canonical per-attempt durable identifier.');
  }
  if (record !== null && record.state !== 'PENDING') {
    block(blockers, 'APPROVAL_NOT_PENDING', 'Only a PENDING approval can be claimed; every other state rejects replay.');
  }
  if (record !== null && nowUnixMs !== null && nowUnixMs >= record.approval.expiresAtUnixMs) {
    block(blockers, 'APPROVAL_EXPIRED', 'The Stage 0 approval expired before it could be claimed.');
  }
  if (
    blockers.length > 0 ||
    record === null ||
    expected === null ||
    nowUnixMs === null ||
    consumptionId === null
  ) {
    return blockedTransition(blockers);
  }
  const nextRecord = freezeRecord({
    ...record,
    state: 'CONSUMING',
    revision: 1n,
    stateChangedAtUnixMs: nowUnixMs,
    consumptionId,
    failureCode: null,
  });
  return transitionReport(record, nextRecord);
}

/**
 * Mark the claimed approval terminal after the future signer boundary has
 * completed its one allowed attempt. This domain function does not sign; it
 * only produces the durable state transition that prevents another attempt.
 */
export function consumeCappedInitialLiquidityStage0Approval(
  input: CappedInitialLiquidityStage0ApprovalConsumeInput | unknown,
): CappedInitialLiquidityStage0ApprovalTransitionReport {
  const { raw, blockers } = transitionInputs(input, [
    'record',
    'expected',
    'consumptionId',
    'nowUnixMs',
  ]);
  const { record, expected, nowUnixMs } = parseTransitionCore(raw, blockers);
  const consumptionId = validIdentifier(raw?.consumptionId) ? raw?.consumptionId : null;
  if (consumptionId === null) {
    block(blockers, 'CONSUMPTION_ID_INVALID', 'consumptionId must be a canonical per-attempt durable identifier.');
  }
  if (record !== null && record.state !== 'CONSUMING') {
    block(blockers, 'APPROVAL_NOT_CONSUMING', 'Only the exact CONSUMING record can become terminal.');
  }
  if (record !== null && consumptionId !== null && record.consumptionId !== consumptionId) {
    block(blockers, 'CONSUMPTION_ID_MISMATCH', 'The terminal transition must use the same consumptionId that claimed the approval.');
  }
  if (
    blockers.length > 0 ||
    record === null ||
    expected === null ||
    nowUnixMs === null ||
    consumptionId === null
  ) {
    return blockedTransition(blockers);
  }
  if (nowUnixMs >= record.approval.expiresAtUnixMs) {
    const expired = terminalRecord(record, 'FAILED', nowUnixMs, 'APPROVAL_EXPIRED');
    return transitionReport(record, expired, [
      {
        code: 'APPROVAL_EXPIRED',
        message: 'The claim crossed its approval expiry and must be terminally failed rather than consumed.',
      },
    ]);
  }
  return transitionReport(record, terminalRecord(record, 'CONSUMED', nowUnixMs, null));
}

/**
 * Pessimistically fail a claimed approval. FAILED is terminal and cannot be
 * retried, which is the required recovery path for worker crashes or signer
 * ambiguity after a claim has been persisted.
 */
export function failCappedInitialLiquidityStage0Approval(
  input: CappedInitialLiquidityStage0ApprovalFailInput | unknown,
): CappedInitialLiquidityStage0ApprovalTransitionReport {
  const { raw, blockers } = transitionInputs(input, [
    'record',
    'expected',
    'consumptionId',
    'nowUnixMs',
    'failureCode',
  ]);
  const { record, expected, nowUnixMs } = parseTransitionCore(raw, blockers);
  const consumptionId = validIdentifier(raw?.consumptionId) ? raw?.consumptionId : null;
  const failureCode = isFailureCode(raw?.failureCode) ? raw?.failureCode : null;
  if (consumptionId === null) {
    block(blockers, 'CONSUMPTION_ID_INVALID', 'consumptionId must be a canonical per-attempt durable identifier.');
  }
  if (failureCode === null) {
    block(blockers, 'FAILURE_CODE_INVALID', 'failureCode must be one of the terminal fail-closed reasons.');
  }
  if (record !== null && record.state !== 'CONSUMING') {
    block(blockers, 'APPROVAL_NOT_CONSUMING', 'Only the exact CONSUMING record can become terminal.');
  }
  if (record !== null && consumptionId !== null && record.consumptionId !== consumptionId) {
    block(blockers, 'CONSUMPTION_ID_MISMATCH', 'The terminal transition must use the same consumptionId that claimed the approval.');
  }
  if (
    blockers.length > 0 ||
    record === null ||
    expected === null ||
    nowUnixMs === null ||
    consumptionId === null ||
    failureCode === null
  ) {
    return blockedTransition(blockers);
  }
  return transitionReport(record, terminalRecord(record, 'FAILED', nowUnixMs, failureCode));
}
