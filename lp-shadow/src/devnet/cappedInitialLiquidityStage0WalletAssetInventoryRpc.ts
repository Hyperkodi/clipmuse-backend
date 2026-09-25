/**
 * Narrow public-RPC collection for a Stage 0 project-wallet asset inventory.
 *
 * This is intentionally an evidence collector, not an authorization boundary.
 * Its concrete adapter attenuates a web3 Connection to two read operations:
 * token-account enumeration and block-time lookup. The collector retains both
 * per-program context slots and the corresponding block times, even when the
 * two reads disagree. A later pure domain decides whether that evidence is
 * coherent and fresh enough to rely on.
 */

import { createHash } from 'node:crypto';
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  unpackAccount,
} from '@solana/spl-token';
import {
  PublicKey,
  type AccountInfo,
  type Connection,
} from '@solana/web3.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_COUNT,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_TOTAL_ACCOUNT_DATA_LENGTH_BYTES,
} from './cappedInitialLiquidityStage0WalletAssetInventory.js';

/** All inventory reads use the same settled commitment as other Stage 0 facts. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_COMMITMENT =
  'confirmed' as const;

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION = 1 as const;
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND =
  'CAPPED_DEVNET_STAGE0_WALLET_ASSET_INVENTORY' as const;

/** Exactly the public calls reachable from the concrete inventory adapter. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_RPC_CALLS = Object.freeze([
  'getTokenAccountsByOwner',
  'getBlockTime',
] as const);

/** The two programs are always collected, including explicit empty results. */
export type CappedInitialLiquidityStage0WalletAssetInventoryProgram =
  | 'SPL_TOKEN'
  | 'TOKEN_2022';

export const CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_PROGRAMS = Object.freeze([
  Object.freeze({
    program: 'SPL_TOKEN' as const,
    programId: TOKEN_PROGRAM_ID.toBase58(),
  }),
  Object.freeze({
    program: 'TOKEN_2022' as const,
    programId: TOKEN_2022_PROGRAM_ID.toBase58(),
  }),
] as const);

/**
 * The only portion of a web3 Connection accepted by the concrete adapter.
 * An actual Connection is structurally compatible; tests can provide only
 * this public-read surface.
 */
export type CappedInitialLiquidityStage0WalletAssetInventoryReadConnection = Readonly<Pick<
  Connection,
  'getTokenAccountsByOwner' | 'getBlockTime'
>>;

/** One normalized token account. Account bytes stay inside the adapter. */
export type CappedInitialLiquidityStage0WalletAssetInventoryAccount = Readonly<{
  address: string;
  mintAddress: string;
  ownerAddress: string;
  amountBaseUnits: bigint;
  state: 'INITIALIZED' | 'FROZEN';
  lamports: bigint;
  accountDataDigest: string;
  accountDataLengthBytes: number;
  delegateAddress: string | null;
  delegatedAmountBaseUnits: bigint;
  closeAuthorityAddress: string | null;
  isNative: boolean;
}>;

/** A complete enumeration under one token program at one RPC context slot. */
export type CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation = Readonly<{
  program: CappedInitialLiquidityStage0WalletAssetInventoryProgram;
  programId: string;
  enumerationStatus: 'COMPLETE';
  contextSlot: bigint;
  contextBlockTimeUnixMs: bigint;
  enumeratedAccountCount: number;
  accounts: readonly CappedInitialLiquidityStage0WalletAssetInventoryAccount[];
}>;

/**
 * Strict raw evidence shape passed to the pure wallet-inventory domain.
 * observedSlot is the newest program context slot. The raw evidence preserves
 * mismatches; the pure domain blocks a clean assessment unless both
 * per-program slots and their block times agree exactly.
 */
export type CappedInitialLiquidityStage0WalletAssetInventoryRawSnapshot = Readonly<{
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

/**
 * Attenuated port used by the collector. It has no mutable-chain, wallet, or
 * transport operations and exposes only normalized inventory facts.
 */
export type CappedInitialLiquidityStage0WalletAssetInventoryRpc = Readonly<{
  enumerateTokenAccounts(
    projectWalletAddress: string,
    program: CappedInitialLiquidityStage0WalletAssetInventoryProgram,
  ): Promise<Omit<CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation, 'contextBlockTimeUnixMs'>>;
  getBlockTimeUnixMs(contextSlot: bigint): Promise<bigint | null>;
}>;

/**
 * The clock is injected by a future server-only composition boundary; no
 * process clock is sampled here. Its value records collection time only and
 * is not proof that a later assessment is fresh or server-owned.
 */
export type CappedInitialLiquidityStage0WalletAssetInventoryTrustedClock = Readonly<{
  getTrustedCurrentUnixMs(): Promise<bigint>;
}>;

export type CappedInitialLiquidityStage0WalletAssetInventoryCollectInput = Readonly<{
  projectWalletAddress: string;
  trustedClock: CappedInitialLiquidityStage0WalletAssetInventoryTrustedClock;
}>;

type UnknownRecord = Record<string, unknown>;

type ProgramDefinition = Readonly<{
  program: CappedInitialLiquidityStage0WalletAssetInventoryProgram;
  programId: string;
  publicKey: PublicKey;
}>;

/** Captured once during aggregate preflight, before any data buffer is copied or hashed. */
type PreflightTokenAccount = Readonly<{
  entry: UnknownRecord;
  account: UnknownRecord;
  data: Buffer;
}>;

const MAX_UNIX_MS = 253_402_300_799_999n;
const TOKEN_ACCOUNT_DELEGATE_OPTION_OFFSET = 72;
const TOKEN_ACCOUNT_STATE_OFFSET = 108;
const TOKEN_ACCOUNT_IS_NATIVE_OPTION_OFFSET = 109;
const TOKEN_ACCOUNT_CLOSE_AUTHORITY_OPTION_OFFSET = 129;

/** Deterministic UTF-16 code-unit ordering; never depend on host locale. */
function compareCodeUnits(left: string, right: string): number {
  const sharedLength = Math.min(left.length, right.length);
  for (let index = 0; index < sharedLength; index += 1) {
    const difference = left.charCodeAt(index) - right.charCodeAt(index);
    if (difference !== 0) return difference;
  }
  return left.length - right.length;
}

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function publicKeyFromCanonicalAddress(value: unknown, label: string): PublicKey {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    throw new Error(`${label} must be a non-empty canonical Solana public address.`);
  }
  try {
    const publicKey = new PublicKey(value);
    if (publicKey.toBase58() !== value) throw new Error('non-canonical');
    return publicKey;
  } catch {
    throw new Error(`${label} must be a non-empty canonical Solana public address.`);
  }
}

function canonicalAddressFromPublicKey(value: unknown, label: string): string {
  if (!(value instanceof PublicKey)) {
    throw new Error(`${label} must be a Solana public key.`);
  }
  return publicKeyFromCanonicalAddress(value.toBase58(), label).toBase58();
}

function nonNegativeSafeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer.`);
  }
  return value;
}

function validTrustedUnixMs(value: unknown): value is bigint {
  return typeof value === 'bigint' && value >= 0n && value <= MAX_UNIX_MS;
}

function accountDataDigest(data: Buffer): string {
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

/** SPL COption uses a canonical u32 discriminant: exactly 0 (None) or 1 (Some). */
function validCOptionTag(data: Buffer, offset: number): boolean {
  if (data.length < offset + 4) return false;
  const tag = data.readUInt32LE(offset);
  return tag === 0 || tag === 1;
}

function programDefinition(
  program: CappedInitialLiquidityStage0WalletAssetInventoryProgram,
): ProgramDefinition {
  switch (program) {
    case 'SPL_TOKEN':
      return Object.freeze({
        program,
        programId: TOKEN_PROGRAM_ID.toBase58(),
        publicKey: TOKEN_PROGRAM_ID,
      });
    case 'TOKEN_2022':
      return Object.freeze({
        program,
        programId: TOKEN_2022_PROGRAM_ID.toBase58(),
        publicKey: TOKEN_2022_PROGRAM_ID,
      });
    default: {
      const unreachable: never = program;
      throw new Error(`Unsupported token program: ${String(unreachable)}.`);
    }
  }
}

function preflightTokenAccount(value: unknown): PreflightTokenAccount {
  const entry = asRecord(value);
  const account = entry === null ? null : asRecord(entry.account);
  const data = account?.data;
  if (entry === null || account === null || !Buffer.isBuffer(data)) {
    throw new Error('RPC token-account enumeration returned an invalid keyed account.');
  }
  if (data.length > CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES) {
    throw new Error('RPC token-account enumeration returned account data above the maximum evidence length.');
  }
  return Object.freeze({ entry, account, data });
}

function strictAccountInfo(
  account: UnknownRecord,
  data: Buffer,
  expectedProgram: PublicKey,
): AccountInfo<Buffer> {
  if (account.executable !== false) {
    throw new Error('RPC token-account enumeration returned an invalid or executable account record.');
  }
  if (data.length > CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES) {
    throw new Error('RPC token-account enumeration returned account data above the maximum evidence length.');
  }
  const ownerAddress = canonicalAddressFromPublicKey(account.owner, 'Token account program owner');
  if (ownerAddress !== expectedProgram.toBase58()) {
    throw new Error('RPC token-account enumeration returned an account owned by a different program.');
  }
  const lamports = nonNegativeSafeInteger(account.lamports, 'RPC token-account lamports');
  const rentEpoch = account.rentEpoch === undefined
    ? undefined
    : nonNegativeSafeInteger(account.rentEpoch, 'RPC token-account rent epoch');
  return {
    data: Buffer.from(data),
    executable: false,
    owner: expectedProgram,
    lamports,
    ...(rentEpoch === undefined ? {} : { rentEpoch }),
  };
}

function normalizeAccount(
  preflight: PreflightTokenAccount,
  expectedWalletAddress: string,
  definition: ProgramDefinition,
): CappedInitialLiquidityStage0WalletAssetInventoryAccount {
  const { entry, account, data } = preflight;
  const address = canonicalAddressFromPublicKey(entry.pubkey, 'Token account address');
  const accountAddress = publicKeyFromCanonicalAddress(address, 'Token account address');
  const accountInfo = strictAccountInfo(account, data, definition.publicKey);
  const stateTag = accountInfo.data[TOKEN_ACCOUNT_STATE_OFFSET];
  if (stateTag !== 1 && stateTag !== 2) {
    throw new Error('RPC token-account enumeration returned an invalid or uninitialized token-account state tag.');
  }
  if (
    !validCOptionTag(accountInfo.data, TOKEN_ACCOUNT_DELEGATE_OPTION_OFFSET) ||
    !validCOptionTag(accountInfo.data, TOKEN_ACCOUNT_IS_NATIVE_OPTION_OFFSET) ||
    !validCOptionTag(accountInfo.data, TOKEN_ACCOUNT_CLOSE_AUTHORITY_OPTION_OFFSET)
  ) {
    throw new Error('RPC token-account enumeration returned an invalid token-account COption tag.');
  }
  const unpacked = unpackAccount(accountAddress, accountInfo, definition.publicKey);
  const ownerAddress = canonicalAddressFromPublicKey(unpacked.owner, 'Token account owner');
  if (ownerAddress !== expectedWalletAddress) {
    throw new Error('RPC token-account enumeration returned an account for a different wallet owner.');
  }
  if (typeof unpacked.amount !== 'bigint' || unpacked.amount < 0n) {
    throw new Error('RPC token-account enumeration returned an invalid token amount.');
  }
  if (typeof unpacked.delegatedAmount !== 'bigint' || unpacked.delegatedAmount < 0n) {
    throw new Error('RPC token-account enumeration returned an invalid delegated token amount.');
  }
  if (!unpacked.isInitialized) {
    throw new Error('RPC token-account enumeration returned an uninitialized token account.');
  }
  const delegateAddress = unpacked.delegate === null
    ? null
    : canonicalAddressFromPublicKey(unpacked.delegate, 'Token delegate address');
  if (delegateAddress === null && unpacked.delegatedAmount !== 0n) {
    throw new Error('RPC token-account enumeration returned an inconsistent token delegate.');
  }
  const closeAuthorityAddress = unpacked.closeAuthority === null
    ? null
    : canonicalAddressFromPublicKey(unpacked.closeAuthority, 'Token close authority address');
  return Object.freeze({
    address,
    mintAddress: canonicalAddressFromPublicKey(unpacked.mint, 'Token mint address'),
    ownerAddress,
    amountBaseUnits: unpacked.amount,
    state: unpacked.isFrozen ? 'FROZEN' : 'INITIALIZED',
    lamports: BigInt(accountInfo.lamports),
    accountDataDigest: accountDataDigest(accountInfo.data),
    accountDataLengthBytes: accountInfo.data.length,
    delegateAddress,
    delegatedAmountBaseUnits: unpacked.delegatedAmount,
    closeAuthorityAddress,
    isNative: unpacked.isNative,
  });
}

function freezeAccounts(
  accounts: readonly CappedInitialLiquidityStage0WalletAssetInventoryAccount[],
): readonly CappedInitialLiquidityStage0WalletAssetInventoryAccount[] {
  const ordered = [...accounts].sort((left, right) => compareCodeUnits(left.address, right.address));
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index - 1]?.address === ordered[index]?.address) {
      throw new Error('RPC token-account enumeration returned duplicate token-account addresses.');
    }
  }
  return Object.freeze(ordered);
}

function normalizeProgramEnumeration(
  value: unknown,
  expectedWalletAddress: string,
  definition: ProgramDefinition,
): Omit<CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation, 'contextBlockTimeUnixMs'> {
  const response = asRecord(value);
  const context = asRecord(response?.context);
  if (response === null || context === null || !Array.isArray(response.value)) {
    throw new Error('RPC token-account enumeration returned an invalid response.');
  }
  const entries = response.value;
  if (entries.length > CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_COUNT) {
    throw new Error('RPC token-account enumeration exceeded the maximum account count.');
  }
  for (let index = 0; index < entries.length; index += 1) {
    if (!Object.hasOwn(entries, index)) {
      throw new Error('RPC token-account enumeration returned a sparse account list.');
    }
  }
  const preflightEntries: PreflightTokenAccount[] = [];
  let totalAccountDataLengthBytes = 0;
  for (const entry of entries) {
    const preflight = preflightTokenAccount(entry);
    if (
      totalAccountDataLengthBytes >
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_TOTAL_ACCOUNT_DATA_LENGTH_BYTES -
        preflight.data.length
    ) {
      throw new Error('RPC token-account enumeration exceeded the aggregate account-data evidence limit.');
    }
    totalAccountDataLengthBytes += preflight.data.length;
    preflightEntries.push(preflight);
  }
  const contextSlot = BigInt(nonNegativeSafeInteger(context.slot, 'RPC token-account context slot'));
  const accounts = freezeAccounts(preflightEntries.map((preflight) =>
    normalizeAccount(preflight, expectedWalletAddress, definition),
  ));
  return Object.freeze({
    program: definition.program,
    programId: definition.programId,
    enumerationStatus: 'COMPLETE',
    contextSlot,
    enumeratedAccountCount: accounts.length,
    accounts,
  });
}

function withContextBlockTime(
  observation: Omit<CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation, 'contextBlockTimeUnixMs'>,
  contextBlockTimeUnixMs: bigint,
): CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation {
  return Object.freeze({ ...observation, contextBlockTimeUnixMs });
}

function validRpc(value: unknown): value is CappedInitialLiquidityStage0WalletAssetInventoryRpc {
  const rpc = asRecord(value);
  return rpc !== null &&
    typeof rpc.enumerateTokenAccounts === 'function' &&
    typeof rpc.getBlockTimeUnixMs === 'function';
}

function validCollectInput(
  value: unknown,
): value is CappedInitialLiquidityStage0WalletAssetInventoryCollectInput {
  const input = asRecord(value);
  return input !== null &&
    typeof input.projectWalletAddress === 'string' &&
    input.trustedClock !== null &&
    typeof input.trustedClock === 'object' &&
    typeof (input.trustedClock as { getTrustedCurrentUnixMs?: unknown }).getTrustedCurrentUnixMs === 'function';
}

/**
 * Attenuate a Connection to normalized public asset-inventory reads. The
 * returned value retains no exported reference to the supplied Connection.
 */
export function createCappedInitialLiquidityStage0WalletAssetInventoryRpc(
  connection: CappedInitialLiquidityStage0WalletAssetInventoryReadConnection,
): CappedInitialLiquidityStage0WalletAssetInventoryRpc {
  const enumerateTokenAccounts = async (
    projectWalletAddress: string,
    program: CappedInitialLiquidityStage0WalletAssetInventoryProgram,
  ): Promise<Omit<CappedInitialLiquidityStage0WalletAssetInventoryProgramObservation, 'contextBlockTimeUnixMs'>> => {
    const wallet = publicKeyFromCanonicalAddress(projectWalletAddress, 'Project wallet address');
    const definition = programDefinition(program);
    const response = await connection.getTokenAccountsByOwner(
      wallet,
      { programId: definition.publicKey },
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_COMMITMENT,
    );
    return normalizeProgramEnumeration(response, wallet.toBase58(), definition);
  };

  const getBlockTimeUnixMs = async (contextSlot: bigint): Promise<bigint | null> => {
    if (
      typeof contextSlot !== 'bigint' ||
      contextSlot < 0n ||
      contextSlot > BigInt(Number.MAX_SAFE_INTEGER)
    ) {
      throw new Error('RPC context slot must be a non-negative safe integer.');
    }
    const seconds = await connection.getBlockTime(Number(contextSlot));
    if (seconds === null) return null;
    return BigInt(nonNegativeSafeInteger(seconds, 'RPC block time seconds')) * 1_000n;
  };

  return Object.freeze({ enumerateTokenAccounts, getBlockTimeUnixMs });
}

/**
 * Collect a complete raw inventory for both supported token programs.
 *
 * No program result is inferred from the other: an empty account list is a
 * complete result only when the RPC explicitly returned it for that program.
 * A context-slot mismatch is deliberately preserved rather than papered over.
 */
export async function collectCappedInitialLiquidityStage0WalletAssetInventory(
  rpc: CappedInitialLiquidityStage0WalletAssetInventoryRpc | unknown,
  input: CappedInitialLiquidityStage0WalletAssetInventoryCollectInput | unknown,
): Promise<CappedInitialLiquidityStage0WalletAssetInventoryRawSnapshot> {
  if (!validRpc(rpc)) {
    throw new Error('Stage 0 wallet inventory requires the complete attenuated read-only RPC port.');
  }
  if (!validCollectInput(input)) {
    throw new Error('Stage 0 wallet inventory requires a project wallet address and trusted clock.');
  }
  const projectWalletAddress = publicKeyFromCanonicalAddress(
    input.projectWalletAddress,
    'Project wallet address',
  ).toBase58();
  const [splToken, token2022] = await Promise.all([
    rpc.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN'),
    rpc.enumerateTokenAccounts(projectWalletAddress, 'TOKEN_2022'),
  ]);
  const [splTokenBlockTime, token2022BlockTime] = await Promise.all([
    rpc.getBlockTimeUnixMs(splToken.contextSlot),
    rpc.getBlockTimeUnixMs(token2022.contextSlot),
  ]);
  if (
    splTokenBlockTime === null ||
    token2022BlockTime === null ||
    !validTrustedUnixMs(splTokenBlockTime) ||
    !validTrustedUnixMs(token2022BlockTime)
  ) {
    throw new Error('Stage 0 wallet inventory requires a bounded block time for every program context slot.');
  }
  const observedAtUnixMs = await input.trustedClock.getTrustedCurrentUnixMs();
  if (!validTrustedUnixMs(observedAtUnixMs)) {
    throw new Error('Stage 0 wallet inventory requires a bounded trusted observation time.');
  }
  const programObservations = Object.freeze([
    withContextBlockTime(splToken, splTokenBlockTime),
    withContextBlockTime(token2022, token2022BlockTime),
  ]) as CappedInitialLiquidityStage0WalletAssetInventoryRawSnapshot['programObservations'];
  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
    projectWalletAddress,
    observedAtUnixMs,
    observedSlot: splToken.contextSlot >= token2022.contextSlot
      ? splToken.contextSlot
      : token2022.contextSlot,
    programObservations,
  });
}
