/**
 * Pure, no-I/O wallet asset-inventory evidence for capped Devnet Stage 0.
 *
 * This module turns one complete pair of legacy SPL and Token-2022 account
 * enumerations into canonical, digest-backed evidence.  It deliberately
 * performs no network, persistence, signing, broadcast, or issuance work.
 * A later server-only collector must obtain the observations; a later
 * run-state composer may retain only this module's digest and timestamps.
 */

import { createHash } from 'node:crypto';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND =
  'CAPPED_DEVNET_STAGE0_WALLET_ASSET_INVENTORY' as const;

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_LEGACY_SPL_TOKEN_PROGRAM_ID =
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_TOKEN_2022_PROGRAM_ID =
  'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb' as const;

/** Bounds keep a malformed remote response from becoming unbounded evidence. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_COUNT =
  100_000 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES =
  1_048_576 as const;
/** 16 MiB per token-program enumeration bounds aggregate copy/hash work. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_TOTAL_ACCOUNT_DATA_LENGTH_BYTES =
  16_777_216 as const;
/**
 * A canonical snapshot is intended to fit in one future durable evidence
 * record. This is deliberately tighter than the independent 16 MiB raw
 * account-data cap above: account metadata must not turn a bounded RPC scan
 * into an unexpectedly large persistence payload.
 */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_CANONICAL_SERIALIZED_PAYLOAD_LENGTH_BYTES =
  1_048_576 as const;
/** Exact unsigned-64-bit upper bound used by Solana amounts, lamports, and slots. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_SOLANA_U64 =
  18_446_744_073_709_551_615n as const;
/** A chain block-time observation must be this recent at trusted assessment time. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_BLOCK_TIME_AGE_MS =
  60_000n;

const MAX_UNIX_MS = 253_402_300_799_999n;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export type CappedInitialLiquidityStage0WalletAssetInventoryProgram =
  | 'SPL_TOKEN'
  | 'TOKEN_2022';

export type CappedInitialLiquidityStage0WalletAssetInventoryTokenAccountState =
  | 'INITIALIZED'
  | 'FROZEN';

/**
 * A decoded token-account row plus a digest of its entire raw account data.
 * The raw-data digest makes Token-2022 extension bytes part of the evidence
 * without allowing opaque raw account data into downstream reports.
 */
export type CappedInitialLiquidityStage0WalletAssetInventoryTokenAccount = Readonly<{
  address: string;
  mintAddress: string;
  ownerAddress: string;
  amountBaseUnits: bigint;
  state: CappedInitialLiquidityStage0WalletAssetInventoryTokenAccountState;
  lamports: bigint;
  accountDataDigest: string;
  accountDataLengthBytes: number;
  delegateAddress: string | null;
  delegatedAmountBaseUnits: bigint;
  closeAuthorityAddress: string | null;
  isNative: boolean;
}>;

/**
 * Explicit COMPLETE is essential: an empty array means clean only when a
 * collector proved that it enumerated this exact program at its context slot.
 */
export type CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation = Readonly<{
  program: CappedInitialLiquidityStage0WalletAssetInventoryProgram;
  programId: string;
  enumerationStatus: 'COMPLETE';
  contextSlot: bigint;
  contextBlockTimeUnixMs: bigint;
  enumeratedAccountCount: number;
  accounts: readonly CappedInitialLiquidityStage0WalletAssetInventoryTokenAccount[];
}>;

/**
 * observedSlot is the maximum context slot of the two enumerations.  Each
 * per-program context slot/time is retained because the reads are not claimed
 * to be one atomic chain snapshot.
 */
export type CappedInitialLiquidityStage0WalletAssetInventorySnapshot = Readonly<{
  schemaVersion: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION;
  kind: typeof CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND;
  projectWalletAddress: string;
  observedAtUnixMs: bigint;
  observedSlot: bigint;
  programObservations: readonly [
    CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation,
    CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation,
  ];
}>;

export type CappedInitialLiquidityStage0WalletAssetInventoryBlocker = Readonly<{
  code:
    | 'ASSESSMENT_INPUT_INVALID'
    | 'INVENTORY_INVALID'
    | 'TRUSTED_NOW_INVALID'
    | 'PROGRAM_CONTEXT_SLOT_MISMATCH'
    | 'PROGRAM_CONTEXT_BLOCK_TIME_MISMATCH'
    | 'INVENTORY_OBSERVED_AT_IN_FUTURE'
    | 'INVENTORY_OBSERVED_AT_STALE'
    | 'INVENTORY_BLOCK_TIME_IN_FUTURE'
    | 'INVENTORY_BLOCK_TIME_STALE'
    | 'TOKEN_ACCOUNTS_OBSERVED';
  message: string;
}>;

/**
 * A future server-only composition root must obtain trustedNowUnixMs from a
 * no-argument, server-owned clock immediately before assessment. The raw
 * observation timestamp is evidence only, not freshness provenance. It is
 * nevertheless bounded against trusted now so it cannot become a fake future
 * freshness marker in a downstream run-state record.
 */
export type CappedInitialLiquidityStage0WalletAssetInventoryAssessmentInput = Readonly<{
  inventory: CappedInitialLiquidityStage0WalletAssetInventorySnapshot;
  trustedNowUnixMs: bigint;
}>;

/**
 * This is intentionally advisory only. CLEAN says only that this exact,
 * explicitly complete inventory has no token-account rows and both program
 * scans share one exact context slot/time and a server-owned current-time
 * freshness check; it never grants execution, signing, broadcast, or
 * receipt-issuance authority.
 */
export type CappedInitialLiquidityStage0WalletAssetInventoryAssessmentReport = Readonly<{
  status: 'CLEAN' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  inventoryDigest: string | null;
  projectWalletAddress: string | null;
  observedAtUnixMs: bigint | null;
  observedSlot: bigint | null;
  legacySplTokenAccountCount: number | null;
  token2022TokenAccountCount: number | null;
  blockers: readonly CappedInitialLiquidityStage0WalletAssetInventoryBlocker[];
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

function validDigest(value: unknown): value is string {
  return typeof value === 'string' && SHA256_DIGEST_PATTERN.test(value);
}

function validTimestamp(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n && value <= MAX_UNIX_MS;
}

function validSlot(value: unknown): value is bigint {
  return validSolanaU64(value);
}

function validSolanaU64(value: unknown): value is bigint {
  return typeof value === 'bigint' &&
    value >= 0n &&
    value <= CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_SOLANA_U64;
}

function validAccountCount(value: unknown): value is number {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_COUNT;
}

function validByteLength(value: unknown): value is number {
  return typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES;
}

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

function expectedProgramId(
  program: CappedInitialLiquidityStage0WalletAssetInventoryProgram,
): string {
  return program === 'SPL_TOKEN'
    ? CAPPED_INITIAL_LIQUIDITY_STAGE0_LEGACY_SPL_TOKEN_PROGRAM_ID
    : CAPPED_INITIAL_LIQUIDITY_STAGE0_TOKEN_2022_PROGRAM_ID;
}

function validProgram(value: unknown): value is CappedInitialLiquidityStage0WalletAssetInventoryProgram {
  return value === 'SPL_TOKEN' || value === 'TOKEN_2022';
}

function validTokenAccountState(
  value: unknown,
): value is CappedInitialLiquidityStage0WalletAssetInventoryTokenAccountState {
  return value === 'INITIALIZED' || value === 'FROZEN';
}

function freezeTokenAccount(
  account: CappedInitialLiquidityStage0WalletAssetInventoryTokenAccount,
): CappedInitialLiquidityStage0WalletAssetInventoryTokenAccount {
  return Object.freeze({ ...account });
}

function freezeProgramObservation(
  observation: CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation,
): CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation {
  return Object.freeze({
    ...observation,
    accounts: Object.freeze(observation.accounts.map((account) => freezeTokenAccount(account))),
  });
}

function freezeSnapshot(
  snapshot: CappedInitialLiquidityStage0WalletAssetInventorySnapshot,
): CappedInitialLiquidityStage0WalletAssetInventorySnapshot {
  return Object.freeze({
    ...snapshot,
    programObservations: Object.freeze([
      freezeProgramObservation(snapshot.programObservations[0]),
      freezeProgramObservation(snapshot.programObservations[1]),
    ]) as CappedInitialLiquidityStage0WalletAssetInventorySnapshot['programObservations'],
  });
}

function parseTokenAccount(
  value: unknown,
  projectWalletAddress: string,
): CappedInitialLiquidityStage0WalletAssetInventoryTokenAccount | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'address',
    'mintAddress',
    'ownerAddress',
    'amountBaseUnits',
    'state',
    'lamports',
    'accountDataDigest',
    'accountDataLengthBytes',
    'delegateAddress',
    'delegatedAmountBaseUnits',
    'closeAuthorityAddress',
    'isNative',
  ]) ||
    !validPublicAddress(value.address) ||
    !validPublicAddress(value.mintAddress) ||
    value.ownerAddress !== projectWalletAddress ||
    !validSolanaU64(value.amountBaseUnits) ||
    !validTokenAccountState(value.state) ||
    !validSolanaU64(value.lamports) ||
    !validDigest(value.accountDataDigest) ||
    !validByteLength(value.accountDataLengthBytes) ||
    !(value.delegateAddress === null || validPublicAddress(value.delegateAddress)) ||
    !validSolanaU64(value.delegatedAmountBaseUnits) ||
    !(value.closeAuthorityAddress === null || validPublicAddress(value.closeAuthorityAddress)) ||
    typeof value.isNative !== 'boolean' ||
    (value.delegateAddress === null && value.delegatedAmountBaseUnits !== 0n)
  ) {
    return null;
  }
  return freezeTokenAccount({
    address: value.address,
    mintAddress: value.mintAddress,
    ownerAddress: projectWalletAddress,
    amountBaseUnits: value.amountBaseUnits,
    state: value.state,
    lamports: value.lamports,
    accountDataDigest: value.accountDataDigest,
    accountDataLengthBytes: value.accountDataLengthBytes,
    delegateAddress: value.delegateAddress,
    delegatedAmountBaseUnits: value.delegatedAmountBaseUnits,
    closeAuthorityAddress: value.closeAuthorityAddress,
    isNative: value.isNative,
  });
}

function parseProgramObservation(
  value: unknown,
  projectWalletAddress: string,
): CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'program',
    'programId',
    'enumerationStatus',
    'contextSlot',
    'contextBlockTimeUnixMs',
    'enumeratedAccountCount',
    'accounts',
  ]) ||
    !validProgram(value.program) ||
    value.programId !== expectedProgramId(value.program) ||
    value.enumerationStatus !== 'COMPLETE' ||
    !validSlot(value.contextSlot) ||
    !validTimestamp(value.contextBlockTimeUnixMs) ||
    !validAccountCount(value.enumeratedAccountCount) ||
    !isExactArray(value.accounts) ||
    value.accounts.length !== value.enumeratedAccountCount
  ) {
    return null;
  }
  const accounts: CappedInitialLiquidityStage0WalletAssetInventoryTokenAccount[] = [];
  const accountAddresses = new Set<string>();
  let totalAccountDataLengthBytes = 0;
  for (const rawAccount of value.accounts) {
    const account = parseTokenAccount(rawAccount, projectWalletAddress);
    if (account === null || accountAddresses.has(account.address)) return null;
    totalAccountDataLengthBytes += account.accountDataLengthBytes;
    if (
      totalAccountDataLengthBytes >
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_TOTAL_ACCOUNT_DATA_LENGTH_BYTES
    ) {
      return null;
    }
    accountAddresses.add(account.address);
    accounts.push(account);
  }
  accounts.sort((left, right) => compareCodeUnits(left.address, right.address));
  return freezeProgramObservation({
    program: value.program,
    programId: expectedProgramId(value.program),
    enumerationStatus: 'COMPLETE',
    contextSlot: value.contextSlot,
    contextBlockTimeUnixMs: value.contextBlockTimeUnixMs,
    enumeratedAccountCount: value.enumeratedAccountCount,
    accounts,
  });
}

function parseSnapshot(value: unknown): CappedInitialLiquidityStage0WalletAssetInventorySnapshot | null {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, [
    'schemaVersion',
    'kind',
    'projectWalletAddress',
    'observedAtUnixMs',
    'observedSlot',
    'programObservations',
  ]) ||
    value.schemaVersion !== CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION ||
    value.kind !== CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND ||
    !validPublicAddress(value.projectWalletAddress) ||
    !validTimestamp(value.observedAtUnixMs) ||
    !validSlot(value.observedSlot) ||
    !isExactArray(value.programObservations) ||
    value.programObservations.length !== 2
  ) {
    return null;
  }
  const projectWalletAddress = value.projectWalletAddress as string;
  const observations = value.programObservations.map((item) =>
    parseProgramObservation(item, projectWalletAddress),
  );
  const legacy = observations.find((item) => item?.program === 'SPL_TOKEN') ?? null;
  const token2022 = observations.find((item) => item?.program === 'TOKEN_2022') ?? null;
  if (
    legacy === null ||
    token2022 === null ||
    observations.some((item) => item === null) ||
    observations.filter((item) => item?.program === 'SPL_TOKEN').length !== 1 ||
    observations.filter((item) => item?.program === 'TOKEN_2022').length !== 1 ||
    legacy.contextSlot > value.observedSlot ||
    token2022.contextSlot > value.observedSlot ||
    value.observedSlot !== (legacy.contextSlot > token2022.contextSlot
      ? legacy.contextSlot
      : token2022.contextSlot) ||
    legacy.contextBlockTimeUnixMs > value.observedAtUnixMs ||
    token2022.contextBlockTimeUnixMs > value.observedAtUnixMs
  ) {
    return null;
  }
  const allAccountAddresses = new Set<string>();
  for (const observation of [legacy, token2022]) {
    for (const account of observation.accounts) {
      if (allAccountAddresses.has(account.address)) return null;
      allAccountAddresses.add(account.address);
    }
  }
  const snapshot: CappedInitialLiquidityStage0WalletAssetInventorySnapshot = {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
    projectWalletAddress,
    observedAtUnixMs: value.observedAtUnixMs,
    observedSlot: value.observedSlot,
    programObservations: [legacy, token2022],
  };
  if (
    canonicalSerializedSnapshotLengthBytes(snapshot) >
    CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_CANONICAL_SERIALIZED_PAYLOAD_LENGTH_BYTES
  ) {
    return null;
  }
  return freezeSnapshot(snapshot);
}

function serializableAccount(account: CappedInitialLiquidityStage0WalletAssetInventoryTokenAccount) {
  return {
    accountDataDigest: account.accountDataDigest,
    accountDataLengthBytes: account.accountDataLengthBytes,
    address: account.address,
    amountBaseUnits: account.amountBaseUnits.toString(10),
    closeAuthorityAddress: account.closeAuthorityAddress,
    delegateAddress: account.delegateAddress,
    delegatedAmountBaseUnits: account.delegatedAmountBaseUnits.toString(10),
    isNative: account.isNative,
    lamports: account.lamports.toString(10),
    mintAddress: account.mintAddress,
    ownerAddress: account.ownerAddress,
    state: account.state,
  };
}

function serializableProgramObservation(
  observation: CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation,
) {
  return {
    accounts: observation.accounts.map((account) => serializableAccount(account)),
    contextBlockTimeUnixMs: observation.contextBlockTimeUnixMs.toString(10),
    contextSlot: observation.contextSlot.toString(10),
    enumeratedAccountCount: observation.enumeratedAccountCount,
    enumerationStatus: 'COMPLETE',
    program: observation.program,
    programId: observation.programId,
  };
}

/**
 * Canonical inventory JSON is ASCII-only: variable strings are canonical
 * Base58, hexadecimal digests, decimal u64/timestamp strings, or fixed ASCII
 * enum values. Therefore JavaScript string length is its exact UTF-8 byte
 * length without allocating a second encoded copy.
 */
function canonicalSerializedAccountLengthBytes(
  account: CappedInitialLiquidityStage0WalletAssetInventoryTokenAccount,
): number {
  return JSON.stringify(serializableAccount(account)).length;
}

function canonicalSerializedProgramObservationLengthBytes(
  observation: CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation,
): number {
  const emptyAccountsSerialization = JSON.stringify(
    serializableProgramObservation({ ...observation, accounts: [] }),
  );
  const accountBytes = observation.accounts.reduce(
    (total, account) => total + canonicalSerializedAccountLengthBytes(account),
    0,
  );
  return emptyAccountsSerialization.length - 2 + accountBytes +
    Math.max(0, observation.accounts.length - 1);
}

function canonicalSerializedSnapshotLengthBytes(
  snapshot: CappedInitialLiquidityStage0WalletAssetInventorySnapshot,
): number {
  const emptyProgramsSerialization = JSON.stringify({
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
    observedAtUnixMs: snapshot.observedAtUnixMs.toString(10),
    observedSlot: snapshot.observedSlot.toString(10),
    programObservations: [],
    projectWalletAddress: snapshot.projectWalletAddress,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
  });
  const [legacy, token2022] = snapshot.programObservations;
  return emptyProgramsSerialization.length - 2 +
    canonicalSerializedProgramObservationLengthBytes(legacy) +
    canonicalSerializedProgramObservationLengthBytes(token2022) +
    1;
}

function serializeExact(snapshot: CappedInitialLiquidityStage0WalletAssetInventorySnapshot): string {
  return JSON.stringify({
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
    observedAtUnixMs: snapshot.observedAtUnixMs.toString(10),
    observedSlot: snapshot.observedSlot.toString(10),
    programObservations: snapshot.programObservations.map((observation) =>
      serializableProgramObservation(observation)),
    projectWalletAddress: snapshot.projectWalletAddress,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
  });
}

function blocker(
  code: CappedInitialLiquidityStage0WalletAssetInventoryBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0WalletAssetInventoryBlocker {
  return Object.freeze({ code, message });
}

function report(
  snapshot: CappedInitialLiquidityStage0WalletAssetInventorySnapshot | null,
  blockers: readonly CappedInitialLiquidityStage0WalletAssetInventoryBlocker[],
): CappedInitialLiquidityStage0WalletAssetInventoryAssessmentReport {
  const legacy = snapshot?.programObservations[0] ?? null;
  const token2022 = snapshot?.programObservations[1] ?? null;
  const inventoryDigest = snapshot === null
    ? null
    : `sha256:${createHash('sha256').update(serializeExact(snapshot)).digest('hex')}`;
  return Object.freeze({
    status: snapshot !== null && blockers.length === 0 ? 'CLEAN' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    inventoryDigest,
    projectWalletAddress: snapshot?.projectWalletAddress ?? null,
    observedAtUnixMs: snapshot?.observedAtUnixMs ?? null,
    observedSlot: snapshot?.observedSlot ?? null,
    legacySplTokenAccountCount: legacy?.enumeratedAccountCount ?? null,
    token2022TokenAccountCount: token2022?.enumeratedAccountCount ?? null,
    blockers: Object.freeze(blockers.map((item) => blocker(item.code, item.message))),
  });
}

/** Rebuild and freeze only an exact, complete, two-program inventory. */
export function canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(
  value: unknown,
): CappedInitialLiquidityStage0WalletAssetInventorySnapshot | null {
  return parseSnapshot(value);
}

/** Serialize exact evidence with canonical object order and decimal bigint strings. */
export function serializeCappedInitialLiquidityStage0WalletAssetInventory(value: unknown): string | null {
  const snapshot = parseSnapshot(value);
  return snapshot === null ? null : serializeExact(snapshot);
}

/** SHA-256 over the exact canonical inventory evidence. */
export function digestCappedInitialLiquidityStage0WalletAssetInventory(value: unknown): string | null {
  const serialized = serializeCappedInitialLiquidityStage0WalletAssetInventory(value);
  return serialized === null
    ? null
    : `sha256:${createHash('sha256').update(serialized).digest('hex')}`;
}

/**
 * Inspect inventory without exposing token-account rows. An explicitly
 * complete empty array for both programs is CLEAN only when both enumerations
 * share the exact same context slot and block time and their block time is
 * current at injected trusted-now. One zero-balance account is still observed
 * evidence and therefore blocks clean-state reliance.
 */
export function assessCappedInitialLiquidityStage0WalletAssetInventory(
  value: CappedInitialLiquidityStage0WalletAssetInventoryAssessmentInput | unknown,
): CappedInitialLiquidityStage0WalletAssetInventoryAssessmentReport {
  if (!isPlainDataRecord(value) || !hasExactKeys(value, ['inventory', 'trustedNowUnixMs'])) {
    return report(null, [blocker(
      'ASSESSMENT_INPUT_INVALID',
      'Wallet inventory assessment requires exactly inventory evidence and a server-owned trusted current time.',
    )]);
  }
  const snapshot = parseSnapshot(value.inventory);
  if (snapshot === null) {
    return report(null, [blocker(
      'INVENTORY_INVALID',
      'The wallet asset inventory was not an exact, complete legacy SPL and Token-2022 observation.',
    )]);
  }
  if (!validTimestamp(value.trustedNowUnixMs)) {
    return report(snapshot, [blocker(
      'TRUSTED_NOW_INVALID',
      'Wallet inventory assessment requires a bounded server-owned trusted current time.',
    )]);
  }
  const trustedNowUnixMs = value.trustedNowUnixMs;
  const legacy = snapshot.programObservations[0];
  const token2022 = snapshot.programObservations[1];
  if (legacy.contextSlot !== token2022.contextSlot) {
    return report(snapshot, [blocker(
      'PROGRAM_CONTEXT_SLOT_MISMATCH',
      'Legacy SPL and Token-2022 account enumerations did not share one exact context slot.',
    )]);
  }
  if (legacy.contextBlockTimeUnixMs !== token2022.contextBlockTimeUnixMs) {
    return report(snapshot, [blocker(
      'PROGRAM_CONTEXT_BLOCK_TIME_MISMATCH',
      'Legacy SPL and Token-2022 account enumerations reported conflicting block times for one context slot.',
    )]);
  }
  if (
    trustedNowUnixMs < legacy.contextBlockTimeUnixMs ||
    trustedNowUnixMs < token2022.contextBlockTimeUnixMs
  ) {
    return report(snapshot, [blocker(
      'INVENTORY_BLOCK_TIME_IN_FUTURE',
      'The trusted current time predates one or more observed program block times.',
    )]);
  }
  if (snapshot.observedAtUnixMs > trustedNowUnixMs) {
    return report(snapshot, [blocker(
      'INVENTORY_OBSERVED_AT_IN_FUTURE',
      'The inventory observation timestamp is later than the server-owned trusted current time.',
    )]);
  }
  if (
    trustedNowUnixMs - snapshot.observedAtUnixMs >
    CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_BLOCK_TIME_AGE_MS
  ) {
    return report(snapshot, [blocker(
      'INVENTORY_OBSERVED_AT_STALE',
      'The inventory observation timestamp is older than the allowed trusted-now freshness window.',
    )]);
  }
  if (
    trustedNowUnixMs - legacy.contextBlockTimeUnixMs >
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_BLOCK_TIME_AGE_MS ||
    trustedNowUnixMs - token2022.contextBlockTimeUnixMs >
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_BLOCK_TIME_AGE_MS
  ) {
    return report(snapshot, [blocker(
      'INVENTORY_BLOCK_TIME_STALE',
      'The complete wallet inventory block time is older than the allowed trusted-now freshness window.',
    )]);
  }
  if (legacy.enumeratedAccountCount !== 0 || token2022.enumeratedAccountCount !== 0) {
    return report(snapshot, [blocker(
      'TOKEN_ACCOUNTS_OBSERVED',
      'The complete wallet inventory contains token-account rows, including zero-balance accounts.',
    )]);
  }
  return report(snapshot, []);
}
