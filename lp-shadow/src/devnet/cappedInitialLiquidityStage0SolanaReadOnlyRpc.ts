/**
 * Concrete public-RPC adapter for the narrow Stage 0 fact-collection port.
 *
 * The factory attenuates a web3 Connection to the six read operations the
 * collector needs. It retains no exported client reference and provides no
 * transaction, key, or mutable-chain capability. Every RPC number is checked
 * before it becomes a bigint so an imprecise JavaScript value cannot become a
 * lamport fact.
 */

import { ACCOUNT_SIZE, MINT_SIZE } from '@solana/spl-token';
import { Message, PublicKey, type Connection } from '@solana/web3.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
} from './cappedInitialLiquidityStage0Review.js';
import type {
  CappedInitialLiquidityStage0AccountAllocation,
  CappedInitialLiquidityStage0ReadOnlyFactsRpc,
  CappedInitialLiquidityStage0RecentBlockhash,
  CappedInitialLiquidityStage0RentAccount,
} from './cappedInitialLiquidityStage0ReadOnlyFacts.js';

/** All public reads use the same settled commitment. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT = 'confirmed' as const;

/**
 * The only portion of a web3 Connection accepted by this adapter. An actual
 * Connection is structurally compatible, while callers with a fake can supply
 * precisely this public-read surface in tests.
 */
export type CappedInitialLiquidityStage0SolanaReadConnection = Readonly<Pick<
  Connection,
  | 'getGenesisHash'
  | 'getBalance'
  | 'getAccountInfo'
  | 'getLatestBlockhash'
  | 'getMinimumBalanceForRentExemption'
  | 'getFeeForMessage'
>>;

function publicKeyFromCanonicalAddress(value: string, label: string): PublicKey {
  if (typeof value !== 'string' || value.length === 0 || value.trim() !== value) {
    throw new Error(`${label} must be a non-empty canonical Solana public address.`);
  }
  try {
    const publicKey = new PublicKey(value);
    if (publicKey.toBase58() !== value) {
      throw new Error('non-canonical');
    }
    return publicKey;
  } catch {
    throw new Error(`${label} must be a non-empty canonical Solana public address.`);
  }
}

function nonNegativeSafeLamports(value: unknown, label: string): bigint {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer lamport value.`);
  }
  return BigInt(value);
}

function sameBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function exactLegacyMessage(message: Uint8Array): Message {
  if (!(message instanceof Uint8Array) || message.length === 0) {
    throw new Error('The fee quote requires a non-empty unsigned legacy message.');
  }
  const exactBytes = Uint8Array.from(message);
  const parsed = Message.from(exactBytes);
  if (!sameBytes(Uint8Array.from(parsed.serialize()), exactBytes)) {
    throw new Error('The fee quote message did not round-trip exactly as a legacy message.');
  }
  return parsed;
}

function rentDataLength(kind: CappedInitialLiquidityStage0RentAccount): number {
  switch (kind) {
    case 'SPL_LEGACY_MINT':
      return MINT_SIZE;
    case 'SPL_LEGACY_TOKEN_ACCOUNT':
      return ACCOUNT_SIZE;
    default: {
      const unreachable: never = kind;
      throw new Error(`Unsupported Stage 0 rent account: ${String(unreachable)}.`);
    }
  }
}

/**
 * Map a Solana Connection into the Stage 0 public-read capability. This is a
 * capability-reduction boundary: the returned object has only the six methods
 * declared by CappedInitialLiquidityStage0ReadOnlyFactsRpc.
 */
export function createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc(
  connection: CappedInitialLiquidityStage0SolanaReadConnection,
): CappedInitialLiquidityStage0ReadOnlyFactsRpc {
  const getGenesisHash = async (): Promise<string> => {
    const genesisHash = await connection.getGenesisHash();
    if (genesisHash !== CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH) {
      throw new Error('The RPC endpoint does not match the canonical Solana Devnet genesis hash.');
    }
    return genesisHash;
  };

  const getBalanceLamports = async (publicAddress: string): Promise<bigint> => {
    const publicKey = publicKeyFromCanonicalAddress(publicAddress, 'Wallet address');
    const balance = await connection.getBalance(publicKey, CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT);
    return nonNegativeSafeLamports(balance, 'RPC wallet balance');
  };

  const getAccountAllocation = async (
    publicAddress: string,
  ): Promise<CappedInitialLiquidityStage0AccountAllocation> => {
    const publicKey = publicKeyFromCanonicalAddress(publicAddress, 'Account address');
    const account = await connection.getAccountInfo(
      publicKey,
      CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT,
    );
    if (account === null) return 'UNALLOCATED';
    if (typeof account !== 'object') {
      throw new Error('RPC account lookup returned an invalid allocation response.');
    }
    return 'ALLOCATED';
  };

  const getLatestBlockhash = async (): Promise<CappedInitialLiquidityStage0RecentBlockhash> => {
    const latest = await connection.getLatestBlockhash(CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT);
    const blockhash = publicKeyFromCanonicalAddress(latest.blockhash, 'Latest blockhash').toBase58();
    if (!Number.isSafeInteger(latest.lastValidBlockHeight) || latest.lastValidBlockHeight < 0) {
      throw new Error('RPC latest blockhash response has an invalid last-valid block height.');
    }
    return Object.freeze({ value: blockhash, isRecent: true });
  };

  const getRentExemptLamports = async (
    kind: CappedInitialLiquidityStage0RentAccount,
  ): Promise<bigint> => {
    const rent = await connection.getMinimumBalanceForRentExemption(
      rentDataLength(kind),
      CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT,
    );
    return nonNegativeSafeLamports(rent, `RPC ${kind} rent exemption`);
  };

  const getFeeLamportsForMessage = async (message: Uint8Array): Promise<bigint | null> => {
    const fee = await connection.getFeeForMessage(
      exactLegacyMessage(message),
      CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT,
    );
    return fee.value === null ? null : nonNegativeSafeLamports(fee.value, 'RPC exact-message fee');
  };

  return Object.freeze({
    getGenesisHash,
    getBalanceLamports,
    getAccountAllocation,
    getLatestBlockhash,
    getRentExemptLamports,
    getFeeLamportsForMessage,
  });
}
