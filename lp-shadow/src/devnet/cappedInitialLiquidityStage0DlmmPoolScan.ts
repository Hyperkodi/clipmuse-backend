/**
 * Pure, no-I/O DLMM custom-pool presence diagnostic for capped Devnet Stage 0.
 *
 * This module turns one complete probe of the single customizable-permissionless
 * LB pair address derivable from an explicitly scoped mint pair into canonical,
 * digest-backed evidence. It performs no network, persistence, signing,
 * broadcast, or issuance work, and it authorizes nothing.
 *
 * Three properties are deliberate:
 *
 * 1. Absence is never proof. A probe that observed no account yields
 *    ABSENT_UNPROVEN with absenceProof pinned to NOT_PROVEN. One RPC answering
 *    "no account" at one context slot is not evidence that no pool exists; a
 *    lagging, filtered, or wrong-cluster endpoint produces the same answer.
 *    Nothing here may be read as "safe to create the pool": see
 *    poolCreationAuthorization, which is NOT_GRANTED in every outcome.
 *
 * 2. There is deliberately no ABSENT_EXPECTED status. Such a status would let a
 *    caller pre-declare the answer in the scope and read the result back as a
 *    satisfied precondition, which converts a diagnostic into an authorization.
 *    Stage 0 has no trusted provenance for that expectation today: the
 *    pre-readiness work source is data-only and explicitly non-authorizing, so
 *    an expectation carried through it would be caller-asserted, not proven.
 *
 * 3. An account that exists at the candidate address but is not a recognizable
 *    LB pair blocks. It is neither present nor absent, and collapsing it into
 *    either direction would misreport the chain.
 *
 * A later server-only collector must obtain the probe. This module imports only
 * PublicKey for canonical address handling and program-address derivation, both
 * of which are deterministic local computation; it never receives a Connection,
 * signer, or transport.
 */

import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_KIND =
  'CAPPED_DEVNET_STAGE0_DLMM_CUSTOM_POOL_SCAN' as const;

/** Meteora's Devnet LB CLMM program. A scan for any other program is refused. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID =
  'LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo' as const;

/**
 * The fixed base seed Meteora uses for customizable permissionless pairs.
 * Derivation sorts the two mints, so one mint pair has exactly one candidate
 * address; probing both orderings would be the same address twice, not two
 * independent observations.
 */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_CUSTOMIZABLE_PAIR_BASE =
  'MFGQxwAmB91SwuYX36okv2Qmdc9aMuHTwWGUrp4AtB1' as const;

/** Anchor account discriminator for LbPair: sha256('account:LbPair')[0..8]. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_LB_PAIR_ACCOUNT_DISCRIMINATOR_HEX =
  '210b3162b565b10d' as const;

/** Solana's maximum account data length bounds a malformed probe. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_MAX_ACCOUNT_DATA_LENGTH_BYTES =
  10_485_760 as const;
/** Exact unsigned-64-bit upper bound used by Solana lamports and slots. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_MAX_SOLANA_U64 =
  18_446_744_073_709_551_615n as const;
/** A probe must be this recent at trusted assessment time. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_MAX_BLOCK_TIME_AGE_MS = 60_000n;

const MAX_UNIX_MS = 253_402_300_799_999n;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const DISCRIMINATOR_PATTERN = /^[0-9a-f]{16}$/;

/** One probed account. Raw account bytes never enter this evidence. */
export type CappedInitialLiquidityStage0DlmmPoolScanAccount = Readonly<{
  ownerProgramId: string;
  executable: boolean;
  lamports: bigint;
  dataLengthBytes: number;
  dataDigest: string;
  discriminatorHex: string;
}>;

/**
 * Explicit COMPLETE is essential: a null account means "this exact address was
 * looked up and the endpoint returned nothing", never "the lookup was skipped".
 */
export type CappedInitialLiquidityStage0DlmmPoolScanProbe = Readonly<{
  candidateAddress: string;
  probeStatus: 'COMPLETE';
  contextSlot: bigint;
  contextBlockTimeUnixMs: bigint;
  account: CappedInitialLiquidityStage0DlmmPoolScanAccount | null;
}>;

export type CappedInitialLiquidityStage0DlmmPoolScanSnapshot = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_KIND;
  poolProgramId: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID;
  /** The scoped mint pair in Meteora's byte-sorted derivation order. */
  scopedMintAddresses: readonly [string, string];
  observedAtUnixMs: bigint;
  observedSlot: bigint;
  candidateProbe: CappedInitialLiquidityStage0DlmmPoolScanProbe;
}>;

export type CappedInitialLiquidityStage0DlmmPoolScanBlocker = Readonly<{
  code:
    | 'ASSESSMENT_INPUT_INVALID'
    | 'SCAN_INVALID'
    | 'TRUSTED_NOW_INVALID'
    | 'PROBE_ADDRESS_OUT_OF_SCOPE'
    | 'SCAN_OBSERVED_AT_IN_FUTURE'
    | 'SCAN_OBSERVED_AT_STALE'
    | 'SCAN_BLOCK_TIME_IN_FUTURE'
    | 'SCAN_BLOCK_TIME_STALE'
    | 'CANDIDATE_ACCOUNT_UNRECOGNIZED';
  message: string;
}>;

/**
 * A server-only composition root must obtain trustedNowUnixMs from a
 * no-argument, server-owned clock immediately before assessment. The observation
 * timestamp is evidence only, never freshness provenance.
 */
export type CappedInitialLiquidityStage0DlmmPoolScanAssessmentInput = Readonly<{
  scan: CappedInitialLiquidityStage0DlmmPoolScanSnapshot;
  trustedNowUnixMs: bigint;
}>;

/**
 * Advisory only. PRESENT says an LB pair account was observed at the scoped
 * candidate address; ABSENT_UNPROVEN says one endpoint reported nothing there.
 * Neither grants execution, signing, broadcast, or pool-creation authority.
 */
export type CappedInitialLiquidityStage0DlmmPoolScanReport = Readonly<{
  status: 'PRESENT' | 'ABSENT_UNPROVEN' | 'BLOCKED';
  presenceEvidence:
    | 'OBSERVED_LB_PAIR_ACCOUNT'
    | 'NO_ACCOUNT_OBSERVED'
    | 'UNRECOGNIZED_ACCOUNT_OBSERVED'
    | 'NONE';
  /** Pinned: this module never produces proof that a pool does not exist. */
  absenceProof: 'NOT_PROVEN';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  poolCreationAuthorization: 'NOT_GRANTED';
  scanDigest: string | null;
  poolProgramId: string | null;
  scopedMintAddresses: readonly [string, string] | null;
  candidateAddress: string | null;
  observedAtUnixMs: bigint | null;
  observedSlot: bigint | null;
  presentPoolAddress: string | null;
  blockers: readonly CappedInitialLiquidityStage0DlmmPoolScanBlocker[];
}>;

type UnknownRecord = Record<string, unknown>;

/** Deterministic UTF-16 code-unit ordering; never depend on host locale. */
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

/** Reject sparse arrays and enumerable/symbol side channels. */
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

function canonicalAddress(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    value.trim() !== value ||
    value.length < 32 ||
    value.length > 44
  ) {
    return null;
  }
  try {
    const key = new PublicKey(value);
    return key.toBase58() === value ? value : null;
  } catch {
    return null;
  }
}

function validTimestamp(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n && value <= MAX_UNIX_MS;
}

function validSolanaU64(value: unknown): value is bigint {
  return typeof value === 'bigint' &&
    value >= 0n &&
    value <= CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_MAX_SOLANA_U64;
}

function validDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_DIGEST_PATTERN.test(value);
}

function validDataLength(value: unknown): value is number {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_MAX_ACCOUNT_DATA_LENGTH_BYTES;
}

/** Byte-wise mint ordering, matching Meteora's pair-seed sort exactly. */
function sortedMintPair(first: string, second: string): readonly [string, string] {
  return new PublicKey(first).toBuffer().compare(new PublicKey(second).toBuffer()) === 1
    ? [second, first]
    : [first, second];
}

/**
 * Derive the one customizable-permissionless LB pair address for a mint pair.
 * Returns null unless both mints are canonical and distinct: a pair of one mint
 * with itself is not a scannable scope.
 */
export function deriveCappedInitialLiquidityStage0DlmmCustomPoolCandidateAddress(
  firstMintAddress: unknown,
  secondMintAddress: unknown,
): string | null {
  const first = canonicalAddress(firstMintAddress);
  const second = canonicalAddress(secondMintAddress);
  if (first === null || second === null || first === second) return null;
  const [minMint, maxMint] = sortedMintPair(first, second);
  try {
    return PublicKey.findProgramAddressSync(
      [
        new PublicKey(CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_CUSTOMIZABLE_PAIR_BASE).toBuffer(),
        new PublicKey(minMint).toBuffer(),
        new PublicKey(maxMint).toBuffer(),
      ],
      new PublicKey(CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID),
    )[0].toBase58();
  } catch {
    return null;
  }
}

function parseAccount(value: unknown): CappedInitialLiquidityStage0DlmmPoolScanAccount | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'ownerProgramId',
    'executable',
    'lamports',
    'dataLengthBytes',
    'dataDigest',
    'discriminatorHex',
  ])) {
    return null;
  }
  const ownerProgramId = canonicalAddress(value.ownerProgramId);
  if (
    ownerProgramId === null ||
    typeof value.executable !== 'boolean' ||
    !validSolanaU64(value.lamports) ||
    !validDataLength(value.dataLengthBytes) ||
    !validDigest(value.dataDigest) ||
    typeof value.discriminatorHex !== 'string' ||
    !DISCRIMINATOR_PATTERN.test(value.discriminatorHex)
  ) {
    return null;
  }
  return Object.freeze({
    ownerProgramId,
    executable: value.executable,
    lamports: value.lamports,
    dataLengthBytes: value.dataLengthBytes,
    dataDigest: value.dataDigest,
    discriminatorHex: value.discriminatorHex,
  });
}

function parseProbe(value: unknown): CappedInitialLiquidityStage0DlmmPoolScanProbe | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'candidateAddress',
    'probeStatus',
    'contextSlot',
    'contextBlockTimeUnixMs',
    'account',
  ])) {
    return null;
  }
  const candidateAddress = canonicalAddress(value.candidateAddress);
  if (
    candidateAddress === null ||
    value.probeStatus !== 'COMPLETE' ||
    !validSolanaU64(value.contextSlot) ||
    !validTimestamp(value.contextBlockTimeUnixMs)
  ) {
    return null;
  }
  const account = value.account === null ? null : parseAccount(value.account);
  if (value.account !== null && account === null) return null;
  return Object.freeze({
    candidateAddress,
    probeStatus: 'COMPLETE',
    contextSlot: value.contextSlot,
    contextBlockTimeUnixMs: value.contextBlockTimeUnixMs,
    account,
  });
}

function parseSnapshot(value: unknown): CappedInitialLiquidityStage0DlmmPoolScanSnapshot | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'poolProgramId',
    'scopedMintAddresses',
    'observedAtUnixMs',
    'observedSlot',
    'candidateProbe',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_KIND ||
    value.poolProgramId !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID ||
    !validTimestamp(value.observedAtUnixMs) ||
    !validSolanaU64(value.observedSlot) ||
    !isExactArray(value.scopedMintAddresses) ||
    value.scopedMintAddresses.length !== 2
  ) {
    return null;
  }
  const firstMint = canonicalAddress(value.scopedMintAddresses[0]);
  const secondMint = canonicalAddress(value.scopedMintAddresses[1]);
  if (firstMint === null || secondMint === null || firstMint === secondMint) return null;
  const probe = parseProbe(value.candidateProbe);
  if (
    probe === null ||
    probe.contextSlot !== value.observedSlot ||
    probe.contextBlockTimeUnixMs > value.observedAtUnixMs
  ) {
    return null;
  }
  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_KIND,
    poolProgramId: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID,
    scopedMintAddresses: Object.freeze(
      sortedMintPair(firstMint, secondMint),
    ) as readonly [string, string],
    observedAtUnixMs: value.observedAtUnixMs,
    observedSlot: value.observedSlot,
    candidateProbe: probe,
  });
}

function serializableAccount(account: CappedInitialLiquidityStage0DlmmPoolScanAccount) {
  return {
    dataDigest: account.dataDigest,
    dataLengthBytes: account.dataLengthBytes,
    discriminatorHex: account.discriminatorHex,
    executable: account.executable,
    lamports: account.lamports.toString(10),
    ownerProgramId: account.ownerProgramId,
  };
}

function serializeExact(snapshot: CappedInitialLiquidityStage0DlmmPoolScanSnapshot): string {
  return JSON.stringify({
    candidateProbe: {
      account: snapshot.candidateProbe.account === null
        ? null
        : serializableAccount(snapshot.candidateProbe.account),
      candidateAddress: snapshot.candidateProbe.candidateAddress,
      contextBlockTimeUnixMs: snapshot.candidateProbe.contextBlockTimeUnixMs.toString(10),
      contextSlot: snapshot.candidateProbe.contextSlot.toString(10),
      probeStatus: snapshot.candidateProbe.probeStatus,
    },
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_KIND,
    observedAtUnixMs: snapshot.observedAtUnixMs.toString(10),
    observedSlot: snapshot.observedSlot.toString(10),
    poolProgramId: snapshot.poolProgramId,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_SCHEMA_VERSION,
    scopedMintAddresses: [snapshot.scopedMintAddresses[0], snapshot.scopedMintAddresses[1]],
  });
}

function blocker(
  code: CappedInitialLiquidityStage0DlmmPoolScanBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0DlmmPoolScanBlocker {
  return Object.freeze({ code, message });
}

function report(
  snapshot: CappedInitialLiquidityStage0DlmmPoolScanSnapshot | null,
  status: CappedInitialLiquidityStage0DlmmPoolScanReport['status'],
  presenceEvidence: CappedInitialLiquidityStage0DlmmPoolScanReport['presenceEvidence'],
  blockers: readonly CappedInitialLiquidityStage0DlmmPoolScanBlocker[],
): CappedInitialLiquidityStage0DlmmPoolScanReport {
  return Object.freeze({
    status,
    presenceEvidence,
    absenceProof: 'NOT_PROVEN',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    poolCreationAuthorization: 'NOT_GRANTED',
    scanDigest: snapshot === null
      ? null
      : `sha256:${createHash('sha256').update(serializeExact(snapshot)).digest('hex')}`,
    poolProgramId: snapshot?.poolProgramId ?? null,
    scopedMintAddresses: snapshot?.scopedMintAddresses ?? null,
    candidateAddress: snapshot?.candidateProbe.candidateAddress ?? null,
    observedAtUnixMs: snapshot?.observedAtUnixMs ?? null,
    observedSlot: snapshot?.observedSlot ?? null,
    presentPoolAddress: status === 'PRESENT'
      ? snapshot?.candidateProbe.candidateAddress ?? null
      : null,
    blockers: Object.freeze(blockers.map((item) => blocker(item.code, item.message))),
  });
}

function blocked(
  snapshot: CappedInitialLiquidityStage0DlmmPoolScanSnapshot | null,
  presenceEvidence: CappedInitialLiquidityStage0DlmmPoolScanReport['presenceEvidence'],
  code: CappedInitialLiquidityStage0DlmmPoolScanBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0DlmmPoolScanReport {
  return report(snapshot, 'BLOCKED', presenceEvidence, [blocker(code, message)]);
}

/** Rebuild and freeze only an exact, complete, in-scope single-probe scan. */
export function canonicalizeCappedInitialLiquidityStage0DlmmPoolScan(
  value: unknown,
): CappedInitialLiquidityStage0DlmmPoolScanSnapshot | null {
  return parseSnapshot(value);
}

/** Serialize exact evidence with canonical key order and decimal bigint strings. */
export function serializeCappedInitialLiquidityStage0DlmmPoolScan(value: unknown): string | null {
  const snapshot = parseSnapshot(value);
  return snapshot === null ? null : serializeExact(snapshot);
}

/** SHA-256 over the exact canonical scan evidence. */
export function digestCappedInitialLiquidityStage0DlmmPoolScan(value: unknown): string | null {
  const serialized = serializeCappedInitialLiquidityStage0DlmmPoolScan(value);
  return serialized === null
    ? null
    : `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

/**
 * Diagnose custom-pool presence for one explicitly scoped mint pair.
 *
 * The probed address must be the address this module derives for the scope, so
 * a collector cannot substitute an unrelated account and have it reported as
 * the scoped pool. An observed account must be a non-executable LbPair account
 * owned by the Devnet DLMM program to count as present; anything else blocks
 * rather than collapsing into presence or absence.
 */
export function assessCappedInitialLiquidityStage0DlmmPoolScan(
  value: CappedInitialLiquidityStage0DlmmPoolScanAssessmentInput | unknown,
): CappedInitialLiquidityStage0DlmmPoolScanReport {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, ['scan', 'trustedNowUnixMs'])) {
    return blocked(
      null,
      'NONE',
      'ASSESSMENT_INPUT_INVALID',
      'DLMM pool-scan assessment requires exactly scan evidence and a server-owned trusted current time.',
    );
  }
  const snapshot = parseSnapshot(value.scan);
  if (snapshot === null) {
    return blocked(
      null,
      'NONE',
      'SCAN_INVALID',
      'The DLMM pool scan was not an exact, complete probe of one scoped Devnet mint pair.',
    );
  }
  if (!validTimestamp(value.trustedNowUnixMs)) {
    return blocked(
      snapshot,
      'NONE',
      'TRUSTED_NOW_INVALID',
      'DLMM pool-scan assessment requires a bounded server-owned trusted current time.',
    );
  }
  const trustedNowUnixMs = value.trustedNowUnixMs;
  const probe = snapshot.candidateProbe;
  const expectedCandidateAddress = deriveCappedInitialLiquidityStage0DlmmCustomPoolCandidateAddress(
    snapshot.scopedMintAddresses[0],
    snapshot.scopedMintAddresses[1],
  );
  if (expectedCandidateAddress === null || probe.candidateAddress !== expectedCandidateAddress) {
    return blocked(
      snapshot,
      'NONE',
      'PROBE_ADDRESS_OUT_OF_SCOPE',
      'The probed address is not the customizable-pair address derived from the scoped mint pair.',
    );
  }
  if (snapshot.observedAtUnixMs > trustedNowUnixMs) {
    return blocked(
      snapshot,
      'NONE',
      'SCAN_OBSERVED_AT_IN_FUTURE',
      'The scan observation timestamp is later than the server-owned trusted current time.',
    );
  }
  if (
    trustedNowUnixMs - snapshot.observedAtUnixMs >
    CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_MAX_BLOCK_TIME_AGE_MS
  ) {
    return blocked(
      snapshot,
      'NONE',
      'SCAN_OBSERVED_AT_STALE',
      'The scan observation timestamp is older than the allowed trusted-now freshness window.',
    );
  }
  if (trustedNowUnixMs < probe.contextBlockTimeUnixMs) {
    return blocked(
      snapshot,
      'NONE',
      'SCAN_BLOCK_TIME_IN_FUTURE',
      'The trusted current time predates the observed probe block time.',
    );
  }
  if (
    trustedNowUnixMs - probe.contextBlockTimeUnixMs >
    CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_MAX_BLOCK_TIME_AGE_MS
  ) {
    return blocked(
      snapshot,
      'NONE',
      'SCAN_BLOCK_TIME_STALE',
      'The probe block time is older than the allowed trusted-now freshness window.',
    );
  }
  if (probe.account === null) {
    return report(snapshot, 'ABSENT_UNPROVEN', 'NO_ACCOUNT_OBSERVED', []);
  }
  if (
    probe.account.ownerProgramId !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID ||
    probe.account.executable ||
    probe.account.discriminatorHex !==
      CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_LB_PAIR_ACCOUNT_DISCRIMINATOR_HEX
  ) {
    return blocked(
      snapshot,
      'UNRECOGNIZED_ACCOUNT_OBSERVED',
      'CANDIDATE_ACCOUNT_UNRECOGNIZED',
      'An account occupies the scoped candidate address but is not a Devnet DLMM LB pair account.',
    );
  }
  return report(snapshot, 'PRESENT', 'OBSERVED_LB_PAIR_ACCOUNT', []);
}
