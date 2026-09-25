import { readFile } from 'node:fs/promises';
import { ACCOUNT_SIZE, MINT_SIZE } from '@solana/spl-token';
import {
  Message,
  PublicKey,
  SystemProgram,
  Transaction,
  type Connection,
} from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
} from '../src/devnet/cappedInitialLiquidityStage0Review.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT,
  createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc,
  type CappedInitialLiquidityStage0SolanaReadConnection,
} from '../src/devnet/cappedInitialLiquidityStage0SolanaReadOnlyRpc.js';

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

const walletAddress = address(71);
const blockhash = address(72);

function unsignedLegacyMessage(): Uint8Array {
  const transaction = new Transaction({
    feePayer: new PublicKey(walletAddress),
    recentBlockhash: blockhash,
  }).add(
    SystemProgram.transfer({
      fromPubkey: new PublicKey(walletAddress),
      toPubkey: new PublicKey(address(73)),
      lamports: 1,
    }),
  );
  return Uint8Array.from(transaction.serializeMessage());
}

function fakeConnection(
  calls: string[],
  overrides: Partial<CappedInitialLiquidityStage0SolanaReadConnection> = {},
): CappedInitialLiquidityStage0SolanaReadConnection {
  return {
    getGenesisHash: async () => {
      calls.push('getGenesisHash');
      return CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH;
    },
    getBalance: async (publicKey: PublicKey) => {
      calls.push(`getBalance:${publicKey.toBase58()}:${CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT}`);
      return 5_000_000_000;
    },
    getAccountInfo: async (publicKey: PublicKey) => {
      calls.push(`getAccountInfo:${publicKey.toBase58()}:${CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT}`);
      return null;
    },
    getLatestBlockhash: async () => {
      calls.push(`getLatestBlockhash:${CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT}`);
      return { blockhash, lastValidBlockHeight: 42 };
    },
    getMinimumBalanceForRentExemption: async (dataLength: number) => {
      calls.push(`getMinimumBalanceForRentExemption:${dataLength}:${CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT}`);
      return dataLength === MINT_SIZE ? 1_461_600 : 2_039_280;
    },
    getFeeForMessage: async (message: Message) => {
      calls.push(`getFeeForMessage:${CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT}`);
      expect(message).toBeInstanceOf(Message);
      return { context: { slot: 99 }, value: 5_000 };
    },
    ...overrides,
  };
}

describe('capped Devnet Stage 0 Solana read-only RPC adapter', () => {
  it('attenuates a fake Connection to the exact public-read facts surface', async () => {
    const calls: string[] = [];
    let quotedMessage: Uint8Array | null = null;
    const adapter = createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc(
      fakeConnection(calls, {
        getFeeForMessage: async (message: Message) => {
          calls.push(`getFeeForMessage:${CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_COMMITMENT}`);
          quotedMessage = Uint8Array.from(message.serialize());
          return { context: { slot: 99 }, value: 5_000 };
        },
      }),
    );
    const message = unsignedLegacyMessage();

    expect(Object.keys(adapter).sort()).toEqual([
      'getAccountAllocation',
      'getBalanceLamports',
      'getFeeLamportsForMessage',
      'getGenesisHash',
      'getLatestBlockhash',
      'getRentExemptLamports',
    ]);
    expect(Object.isFrozen(adapter)).toBe(true);
    await expect(adapter.getGenesisHash()).resolves.toBe(
      CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    );
    await expect(adapter.getBalanceLamports(walletAddress)).resolves.toBe(5_000_000_000n);
    await expect(adapter.getAccountAllocation(address(74))).resolves.toBe('UNALLOCATED');
    await expect(adapter.getLatestBlockhash()).resolves.toEqual({ value: blockhash, isRecent: true });
    await expect(adapter.getRentExemptLamports('SPL_LEGACY_MINT')).resolves.toBe(1_461_600n);
    await expect(adapter.getRentExemptLamports('SPL_LEGACY_TOKEN_ACCOUNT')).resolves.toBe(2_039_280n);
    await expect(adapter.getFeeLamportsForMessage(message)).resolves.toBe(5_000n);

    expect(quotedMessage).toEqual(message);
    expect(calls).toEqual([
      'getGenesisHash',
      `getBalance:${walletAddress}:confirmed`,
      `getAccountInfo:${address(74)}:confirmed`,
      'getLatestBlockhash:confirmed',
      `getMinimumBalanceForRentExemption:${MINT_SIZE}:confirmed`,
      `getMinimumBalanceForRentExemption:${ACCOUNT_SIZE}:confirmed`,
      'getFeeForMessage:confirmed',
    ]);
  });

  it('rejects a non-canonical endpoint and malformed public reads', async () => {
    const canonicalCalls: string[] = [];
    const nonDevnet = createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc(
      fakeConnection(canonicalCalls, { getGenesisHash: async () => address(75) }),
    );
    await expect(nonDevnet.getGenesisHash()).rejects.toThrow('canonical Solana Devnet genesis hash');

    const malformedCalls: string[] = [];
    const malformed = createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc(
      fakeConnection(malformedCalls, {
        getAccountInfo: async () => undefined as never,
        getLatestBlockhash: async () => ({ blockhash, lastValidBlockHeight: Number.MAX_SAFE_INTEGER + 1 }),
      }),
    );
    await expect(malformed.getAccountAllocation(address(76))).rejects.toThrow('invalid allocation response');
    await expect(malformed.getLatestBlockhash()).rejects.toThrow('last-valid block height');
  });

  it.each([Number.MAX_SAFE_INTEGER + 1, -1, 1.5])(
    'rejects %s before converting it to bigint',
    async (invalidLamports) => {
      const balance = createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc(
        fakeConnection([], { getBalance: async () => invalidLamports }),
      );
      const rent = createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc(
        fakeConnection([], { getMinimumBalanceForRentExemption: async () => invalidLamports }),
      );
      const fee = createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc(
        fakeConnection([], { getFeeForMessage: async () => ({ context: { slot: 1 }, value: invalidLamports }) }),
      );

      await expect(balance.getBalanceLamports(walletAddress)).rejects.toThrow('safe integer lamport');
      await expect(rent.getRentExemptLamports('SPL_LEGACY_MINT')).rejects.toThrow('safe integer lamport');
      await expect(fee.getFeeLamportsForMessage(unsignedLegacyMessage())).rejects.toThrow('safe integer lamport');
    },
  );

  it('maps a present account to allocated and preserves an unavailable fee quote', async () => {
    const adapter = createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc(
      fakeConnection([], {
        getAccountInfo: async () => ({}) as Awaited<ReturnType<Connection['getAccountInfo']>>,
        getFeeForMessage: async () => ({ context: { slot: 1 }, value: null }),
      }),
    );

    await expect(adapter.getAccountAllocation(address(77))).resolves.toBe('ALLOCATED');
    await expect(adapter.getFeeLamportsForMessage(unsignedLegacyMessage())).resolves.toBeNull();
  });

  it('does not ask the Connection for a fee when the exact legacy message is invalid', async () => {
    const calls: string[] = [];
    const adapter = createCappedInitialLiquidityStage0SolanaReadOnlyFactsRpc(fakeConnection(calls));

    await expect(adapter.getFeeLamportsForMessage(new Uint8Array())).rejects.toThrow('non-empty unsigned legacy message');
    expect(calls).not.toContain('getFeeForMessage:confirmed');
  });

  it('does not import any key, custody, execution, or mutable-chain capability', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0SolanaReadOnlyRpc.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(
      /\b(?:Keypair|signer|signTransaction|partialSign|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/i,
    );
    expect(source).not.toMatch(/from\s+['"](?:.*\/custody\/|.*\/execution\/|.*\/rpc\.js)/);
    expect(source).not.toMatch(/\b(?:createPrismaCustodySigner|LocalKmsAdapter|KmsAdapter|ExecutionPipeline)\b/);
    expect([...source.matchAll(/\bconnection\.(\w+)/g)].map((match) => match[1]).sort()).toEqual([
      'getAccountInfo',
      'getBalance',
      'getFeeForMessage',
      'getGenesisHash',
      'getLatestBlockhash',
      'getMinimumBalanceForRentExemption',
    ]);
  });
});
