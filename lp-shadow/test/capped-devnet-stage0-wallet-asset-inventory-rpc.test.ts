import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_COUNT,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_TOTAL_ACCOUNT_DATA_LENGTH_BYTES,
  assessCappedInitialLiquidityStage0WalletAssetInventory,
  canonicalizeCappedInitialLiquidityStage0WalletAssetInventory,
} from '../src/devnet/cappedInitialLiquidityStage0WalletAssetInventory.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_COMMITMENT,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
  collectCappedInitialLiquidityStage0WalletAssetInventory,
  createCappedInitialLiquidityStage0WalletAssetInventoryRpc,
  type CappedInitialLiquidityStage0WalletAssetInventoryReadConnection,
} from '../src/devnet/cappedInitialLiquidityStage0WalletAssetInventoryRpc.js';

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

const projectWalletAddress = address(81);
const mintAddress = address(82);
const legacyTokenAccountAddress = address(83);
const token2022AccountAddress = address(84);
const uppercaseBase58AccountAddress = 'AxkB7Cah4Kzaau49UVcSjotmB33zsjm75y2uCXdkorYW';
const lowercaseBase58AccountAddress = 'aen1AkSxaeqE5HvcA928BUFk3DzMAhD7Ru41WUyDE6q';

type ProgramAccountsResponse = Awaited<ReturnType<
  CappedInitialLiquidityStage0WalletAssetInventoryReadConnection['getTokenAccountsByOwner']
>>;

function writeU64(buffer: Buffer, offset: number, value: bigint): void {
  let remainder = value;
  for (let index = 0; index < 8; index += 1) {
    buffer[offset + index] = Number(remainder & 0xffn);
    remainder >>= 8n;
  }
}

function tokenAccountData(input: Readonly<{
  mintAddress?: string;
  ownerAddress?: string;
  amount?: bigint;
  state?: 'UNINITIALIZED' | 'INITIALIZED' | 'FROZEN';
  delegateAddress?: string | null;
  delegateOptionTag?: number;
  delegatedAmount?: bigint;
  closeAuthorityAddress?: string | null;
  closeAuthorityOptionTag?: number;
  isNative?: boolean;
  isNativeOptionTag?: number;
}> = {}): Buffer {
  const data = Buffer.alloc(165);
  const mint = new PublicKey(input.mintAddress ?? mintAddress);
  const owner = new PublicKey(input.ownerAddress ?? projectWalletAddress);
  mint.toBuffer().copy(data, 0);
  owner.toBuffer().copy(data, 32);
  writeU64(data, 64, input.amount ?? 42n);
  const delegate = input.delegateAddress === undefined || input.delegateAddress === null
    ? null
    : new PublicKey(input.delegateAddress);
  data.writeUInt32LE(input.delegateOptionTag ?? (delegate === null ? 0 : 1), 72);
  if (delegate !== null) delegate.toBuffer().copy(data, 76);
  data[108] = input.state === 'FROZEN'
    ? 2
    : input.state === 'UNINITIALIZED'
      ? 0
      : 1;
  data.writeUInt32LE(input.isNativeOptionTag ?? (input.isNative === true ? 1 : 0), 109);
  writeU64(data, 113, input.isNative === true ? 2_039_280n : 0n);
  writeU64(data, 121, input.delegatedAmount ?? 0n);
  const closeAuthority = input.closeAuthorityAddress === undefined || input.closeAuthorityAddress === null
    ? null
    : new PublicKey(input.closeAuthorityAddress);
  data.writeUInt32LE(
    input.closeAuthorityOptionTag ?? (closeAuthority === null ? 0 : 1),
    129,
  );
  if (closeAuthority !== null) closeAuthority.toBuffer().copy(data, 133);
  return data;
}

function programResponse(
  slot: number,
  programId: PublicKey,
  accounts: readonly Readonly<{
    address: string;
    data: Buffer;
    programId?: PublicKey;
    lamports?: number;
    executable?: boolean;
  }>[],
): ProgramAccountsResponse {
  return {
    context: { slot },
    value: accounts.map((item) => ({
      pubkey: new PublicKey(item.address),
      account: {
        data: Buffer.from(item.data),
        executable: item.executable ?? false,
        owner: item.programId ?? programId,
        lamports: item.lamports ?? 2_039_280,
        rentEpoch: 0,
      },
    })),
  } as ProgramAccountsResponse;
}

function fakeConnection(
  calls: string[],
  options: Readonly<{
    legacySlot?: number;
    token2022Slot?: number;
    legacyAccounts?: readonly Readonly<{
      address: string;
      data: Buffer;
      programId?: PublicKey;
      lamports?: number;
      executable?: boolean;
    }>[];
    token2022Accounts?: readonly Readonly<{
      address: string;
      data: Buffer;
      programId?: PublicKey;
      lamports?: number;
      executable?: boolean;
    }>[];
    blockTime?: (slot: number) => number | null;
  }> = {},
): CappedInitialLiquidityStage0WalletAssetInventoryReadConnection {
  return {
    async getTokenAccountsByOwner(owner, filter, commitment) {
      const programId = 'programId' in filter ? filter.programId : null;
      calls.push(
        `getTokenAccountsByOwner:${owner.toBase58()}:${programId?.toBase58() ?? 'missing'}:${String(commitment)}`,
      );
      if (programId?.equals(TOKEN_PROGRAM_ID)) {
        return programResponse(
          options.legacySlot ?? 500,
          TOKEN_PROGRAM_ID,
          options.legacyAccounts ?? [{ address: legacyTokenAccountAddress, data: tokenAccountData() }],
        );
      }
      if (programId?.equals(TOKEN_2022_PROGRAM_ID)) {
        return programResponse(
          options.token2022Slot ?? 500,
          TOKEN_2022_PROGRAM_ID,
          options.token2022Accounts ?? [{ address: token2022AccountAddress, data: tokenAccountData({ amount: 99n }) }],
        );
      }
      throw new Error('unexpected program filter');
    },
    async getBlockTime(slot) {
      calls.push(`getBlockTime:${slot}`);
      return options.blockTime === undefined ? 1_800_000_000 : options.blockTime(slot);
    },
  };
}

describe('capped Devnet Stage 0 wallet asset inventory RPC', () => {
  it('attenuates a fake Connection, enumerates both programs, and binds account bytes to facts', async () => {
    const calls: string[] = [];
    const adapter = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(fakeConnection(calls, {
      token2022Accounts: [],
    }));
    const inventory = await collectCappedInitialLiquidityStage0WalletAssetInventory(adapter, {
      projectWalletAddress,
      trustedClock: { async getTrustedCurrentUnixMs() { return 1_800_000_001_000n; } },
    });
    const legacy = inventory.programObservations[0];
    const token2022 = inventory.programObservations[1];
    const legacyData = tokenAccountData();

    expect(Object.keys(adapter).sort()).toEqual([
      'enumerateTokenAccounts',
      'getBlockTimeUnixMs',
    ]);
    expect(Object.isFrozen(adapter)).toBe(true);
    expect(inventory).toEqual({
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
      projectWalletAddress,
      observedAtUnixMs: 1_800_000_001_000n,
      observedSlot: 500n,
      programObservations: [
        {
          program: 'SPL_TOKEN',
          programId: TOKEN_PROGRAM_ID.toBase58(),
          enumerationStatus: 'COMPLETE',
          contextSlot: 500n,
          contextBlockTimeUnixMs: 1_800_000_000_000n,
          enumeratedAccountCount: 1,
          accounts: [
            {
              address: legacyTokenAccountAddress,
              mintAddress,
              ownerAddress: projectWalletAddress,
              amountBaseUnits: 42n,
              state: 'INITIALIZED',
              lamports: 2_039_280n,
              accountDataDigest: `sha256:${createHash('sha256').update(legacyData).digest('hex')}`,
              accountDataLengthBytes: 165,
              delegateAddress: null,
              delegatedAmountBaseUnits: 0n,
              closeAuthorityAddress: null,
              isNative: false,
            },
          ],
        },
        {
          program: 'TOKEN_2022',
          programId: TOKEN_2022_PROGRAM_ID.toBase58(),
          enumerationStatus: 'COMPLETE',
          contextSlot: 500n,
          contextBlockTimeUnixMs: 1_800_000_000_000n,
          enumeratedAccountCount: 0,
          accounts: [],
        },
      ],
    });
    expect(Object.isFrozen(inventory)).toBe(true);
    expect(Object.isFrozen(legacy.accounts)).toBe(true);
    expect(Object.isFrozen(legacy.accounts[0])).toBe(true);
    expect(Object.isFrozen(token2022.accounts)).toBe(true);
    expect(canonicalizeCappedInitialLiquidityStage0WalletAssetInventory(inventory)).not.toBeNull();
    expect(calls).toEqual([
      `getTokenAccountsByOwner:${projectWalletAddress}:${TOKEN_PROGRAM_ID.toBase58()}:${CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_COMMITMENT}`,
      `getTokenAccountsByOwner:${projectWalletAddress}:${TOKEN_2022_PROGRAM_ID.toBase58()}:${CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_COMMITMENT}`,
      'getBlockTime:500',
      'getBlockTime:500',
    ]);
  });

  it('copies one validated account-data buffer and hashes that same immutable copy', async () => {
    const firstData = tokenAccountData({ amount: 42n });
    const laterData = tokenAccountData({ amount: 999n });
    let dataReadCount = 0;
    const getterBackedAccount: Record<string, unknown> = {
      executable: false,
      owner: TOKEN_PROGRAM_ID,
      lamports: 2_039_280,
      rentEpoch: 0,
    };
    Object.defineProperty(getterBackedAccount, 'data', {
      enumerable: true,
      get() {
        dataReadCount += 1;
        return Buffer.from(dataReadCount === 1 ? firstData : laterData);
      },
    });
    const getterBackedConnection: CappedInitialLiquidityStage0WalletAssetInventoryReadConnection = {
      async getTokenAccountsByOwner(_owner, filter) {
        const programId = 'programId' in filter ? filter.programId : null;
        if (programId?.equals(TOKEN_PROGRAM_ID)) {
          return {
            context: { slot: 500 },
            value: [{
              pubkey: new PublicKey(legacyTokenAccountAddress),
              account: getterBackedAccount,
            }],
          } as unknown as ProgramAccountsResponse;
        }
        return programResponse(500, TOKEN_2022_PROGRAM_ID, []);
      },
      async getBlockTime() {
        return 1_800_000_000;
      },
    };
    const adapter = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(getterBackedConnection);
    const observation = await adapter.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN');
    const account = observation.accounts[0];

    expect(account?.amountBaseUnits).toBe(42n);
    expect(account?.accountDataDigest).toBe(
      `sha256:${createHash('sha256').update(firstData).digest('hex')}`,
    );
    expect(account?.accountDataLengthBytes).toBe(firstData.length);
    expect(dataReadCount).toBe(1);
  });

  it('orders mixed-case Base58 account addresses by explicit code unit', async () => {
    const adapter = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(fakeConnection([], {
      legacyAccounts: [
        { address: lowercaseBase58AccountAddress, data: tokenAccountData({ amount: 2n }) },
        { address: uppercaseBase58AccountAddress, data: tokenAccountData({ amount: 1n }) },
      ],
    }));
    const observation = await adapter.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN');

    expect(observation.accounts.map((account) => account.address)).toEqual([
      uppercaseBase58AccountAddress,
      lowercaseBase58AccountAddress,
    ]);
  });

  it('preserves program context disagreements instead of claiming an atomic scan', async () => {
    const inventory = await collectCappedInitialLiquidityStage0WalletAssetInventory(
      createCappedInitialLiquidityStage0WalletAssetInventoryRpc(fakeConnection([], {
        legacySlot: 510,
        token2022Slot: 513,
        blockTime: (slot) => slot === 510 ? 1_800_000_000 : 1_800_000_001,
      })),
      {
        projectWalletAddress,
        trustedClock: { async getTrustedCurrentUnixMs() { return 1_800_000_002_000n; } },
      },
    );

    expect(inventory.observedSlot).toBe(513n);
    expect(inventory.programObservations.map((item) => item.contextSlot)).toEqual([510n, 513n]);
    expect(inventory.programObservations.map((item) => item.contextBlockTimeUnixMs)).toEqual([
      1_800_000_000_000n,
      1_800_000_001_000n,
    ]);
    expect(assessCappedInitialLiquidityStage0WalletAssetInventory({
      inventory,
      trustedNowUnixMs: 1_800_000_002_000n,
    })).toMatchObject({
      status: 'BLOCKED',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      blockers: [{ code: 'PROGRAM_CONTEXT_SLOT_MISMATCH' }],
    });
  });

  it('fails closed for unavailable context time, bounded responses, executable/wrong owner/wrong program, and invalid account states', async () => {
    const unavailableTime = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(
      fakeConnection([], { blockTime: () => null }),
    );
    await expect(collectCappedInitialLiquidityStage0WalletAssetInventory(unavailableTime, {
      projectWalletAddress,
      trustedClock: { async getTrustedCurrentUnixMs() { return 1_800_000_001_000n; } },
    })).rejects.toThrow('bounded block time');

    const oversizedData = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(fakeConnection([], {
      legacyAccounts: [{
        address: legacyTokenAccountAddress,
        data: Buffer.alloc(
          CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES + 1,
        ),
      }],
    }));
    await expect(oversizedData.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN')).rejects.toThrow(
      'maximum evidence length',
    );

    const aggregateAccountCount = Math.floor(
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_TOTAL_ACCOUNT_DATA_LENGTH_BYTES /
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES,
    ) + 1;
    const maxSizedData = Buffer.alloc(
      CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_DATA_LENGTH_BYTES,
    );
    const oversizedAggregate = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(
      fakeConnection([], {
        legacyAccounts: Array.from({ length: aggregateAccountCount }, (_unused, index) => ({
          address: address(index + 90),
          data: maxSizedData,
        })),
      }),
    );
    await expect(
      oversizedAggregate.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN'),
    ).rejects.toThrow('aggregate account-data evidence limit');

    const overCountConnection: CappedInitialLiquidityStage0WalletAssetInventoryReadConnection = {
      async getTokenAccountsByOwner(_owner, filter) {
        const programId = 'programId' in filter ? filter.programId : null;
        if (programId?.equals(TOKEN_PROGRAM_ID)) {
          return {
            context: { slot: 500 },
            value: new Array(CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_MAX_ACCOUNT_COUNT + 1),
          } as unknown as ProgramAccountsResponse;
        }
        return programResponse(500, TOKEN_2022_PROGRAM_ID, []);
      },
      async getBlockTime() {
        return 1_800_000_000;
      },
    };
    const overCount = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(overCountConnection);
    await expect(overCount.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN')).rejects.toThrow(
      'maximum account count',
    );

    const wrongOwner = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(fakeConnection([], {
      legacyAccounts: [{
        address: legacyTokenAccountAddress,
        data: tokenAccountData({ ownerAddress: address(85) }),
      }],
    }));
    await expect(wrongOwner.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN')).rejects.toThrow(
      'different wallet owner',
    );

    const wrongProgram = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(fakeConnection([], {
      legacyAccounts: [{
        address: legacyTokenAccountAddress,
        data: tokenAccountData(),
        programId: TOKEN_2022_PROGRAM_ID,
      }],
    }));
    await expect(wrongProgram.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN')).rejects.toThrow(
      'different program',
    );

    const executable = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(fakeConnection([], {
      legacyAccounts: [{
        address: legacyTokenAccountAddress,
        data: tokenAccountData(),
        executable: true,
      }],
    }));
    await expect(executable.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN')).rejects.toThrow(
      'invalid or executable account record',
    );

    const uninitialized = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(fakeConnection([], {
      legacyAccounts: [{
        address: legacyTokenAccountAddress,
        data: tokenAccountData({ state: 'UNINITIALIZED' }),
      }],
    }));
    await expect(uninitialized.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN')).rejects.toThrow(
      'invalid or uninitialized token-account state tag',
    );

    const invalidStateData = tokenAccountData();
    invalidStateData[108] = 3;
    const invalidState = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(fakeConnection([], {
      legacyAccounts: [{
        address: legacyTokenAccountAddress,
        data: invalidStateData,
      }],
    }));
    await expect(invalidState.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN')).rejects.toThrow(
      'invalid or uninitialized token-account state tag',
    );

    const malformedCOptionData = [
      tokenAccountData({ delegateOptionTag: 2 }),
      tokenAccountData({ isNativeOptionTag: 2 }),
      tokenAccountData({ closeAuthorityOptionTag: 2 }),
    ];
    for (const data of malformedCOptionData) {
      const malformedCOption = createCappedInitialLiquidityStage0WalletAssetInventoryRpc(
        fakeConnection([], {
          legacyAccounts: [{
            address: legacyTokenAccountAddress,
            data,
          }],
        }),
      );
      await expect(
        malformedCOption.enumerateTokenAccounts(projectWalletAddress, 'SPL_TOKEN'),
      ).rejects.toThrow('invalid token-account COption tag');
    }
  });

  it('does not import or reach mutable, wallet, or broader-client capabilities', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0WalletAssetInventoryRpc.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(
      /\b(?:Keypair|signTransaction|partialSign|signMessage|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/i,
    );
    expect(source).not.toMatch(/from\s+['"](?:.*\/custody\/|.*\/execution\/|.*\/rpc\.js)/);
    expect(source).not.toMatch(/\b(?:PrismaClient|createPrisma|\$queryRaw|\$executeRaw|\$transaction|fetch|Date\.now)\b/);
    expect(source).not.toContain('localeCompare');
    expect([...source.matchAll(/\bconnection\.(\w+)/g)].map((match) => match[1]).sort()).toEqual([
      'getBlockTime',
      'getTokenAccountsByOwner',
    ]);
  });
});
