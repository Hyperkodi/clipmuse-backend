import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID } from '@solana/spl-token';
import type { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  inspectCappedDevnetInitialLiquidityCandidate,
  SOLANA_DEVNET_GENESIS_HASH,
  type CappedInitialLiquidityPreflightRequest,
  type CappedInitialLiquidityReadOnlyRpc,
} from '../src/devnet/cappedInitialLiquidityPreflight.js';

const wallet = 'DqjRQTAqUWzAYNFvcRJUGH9A3tzRhzcNEwjCA13g4jXV';

function request(
  overrides: Partial<CappedInitialLiquidityPreflightRequest> = {},
): CappedInitialLiquidityPreflightRequest {
  return {
    publicWalletAddress: wallet,
    runId: 'devnet-proxy-20260814-preflight',
    budget: {
      maxSpendLamports: 2_400_000_000n,
      liquidityLamports: 2_000_000_000n,
      overheadLamports: 261_542_240n,
      minimumReserveLamports: 2_500_000_000n,
    },
    ...overrides,
  };
}

function fakeRpc(input: {
  genesisHash?: string;
  balanceLamports?: bigint;
  legacyTokenAccounts?: number;
  token2022TokenAccounts?: number;
}) {
  const calls = {
    genesis: 0,
    balance: 0,
    tokenPrograms: [] as string[],
  };
  const rpc: CappedInitialLiquidityReadOnlyRpc = {
    async getGenesisHash(): Promise<string> {
      calls.genesis += 1;
      return input.genesisHash ?? SOLANA_DEVNET_GENESIS_HASH;
    },
    async getBalanceLamports(_owner: PublicKey): Promise<bigint> {
      calls.balance += 1;
      return input.balanceLamports ?? 5_000_000_000n;
    },
    async countTokenAccountsByOwner(_owner: PublicKey, programId: PublicKey): Promise<number> {
      calls.tokenPrograms.push(programId.toBase58());
      if (programId.equals(TOKEN_PROGRAM_ID)) return input.legacyTokenAccounts ?? 0;
      if (programId.equals(TOKEN_2022_PROGRAM_ID)) return input.token2022TokenAccounts ?? 0;
      throw new Error(`unexpected token program ${programId.toBase58()}`);
    },
  };
  return { rpc, calls };
}

function policyBlockerCodes(report: Awaited<ReturnType<typeof inspectCappedDevnetInitialLiquidityCandidate>>) {
  return report.policy.blockers.map((blocker) => blocker.code);
}

describe('read-only capped Devnet initial-liquidity preflight', () => {
  it('reads canonical Devnet, balance, and both token programs but is never executable authorization', async () => {
    const { rpc, calls } = fakeRpc({});

    const report = await inspectCappedDevnetInitialLiquidityCandidate(rpc, request());

    expect(calls).toEqual({
      genesis: 1,
      balance: 1,
      tokenPrograms: expect.arrayContaining([
        TOKEN_PROGRAM_ID.toBase58(),
        TOKEN_2022_PROGRAM_ID.toBase58(),
      ]),
    });
    expect(calls.tokenPrograms).toHaveLength(2);
    expect(report.mode).toBe('READ_ONLY_DEVNET_CAPPED_INITIAL_LIQUIDITY_PREFLIGHT');
    expect(report.status).toBe('READ_ONLY');
    expect(report.authorization).toBe('NOT_AUTHORIZED');
    expect(report.executableAuthorization).toBe(false);
    expect(report.devnetGenesisMatches).toBe(true);
    expect(report.assets).toEqual({
      nativeBalanceLamports: 5_000_000_000n,
      legacyTokenAccountCount: 0,
      token2022TokenAccountCount: 0,
      totalTokenAccountCount: 0,
    });
    expect(report.candidate).toMatchObject({
      publicWalletAddress: wallet,
      runId: 'devnet-proxy-20260814-preflight',
      budget: {
        maxSpendLamports: 2_400_000_000n,
        liquidityLamports: 2_000_000_000n,
        overheadLamports: 261_542_240n,
        minimumReserveLamports: 2_500_000_000n,
      },
    });
    expect(report.durableState).toMatchObject({ status: 'UNVERIFIED', runIdIsFresh: false });
    expect(report.blockers.map((blocker) => blocker.code)).toEqual(expect.arrayContaining([
      'WALLET_CUSTODY_UNVERIFIED',
      'DURABLE_STATE_UNVERIFIED',
    ]));
    expect(report.policy.status).toBe('BLOCKED');
    expect(report.policy.state.runIdIsFresh).toBe(false);
    expect(policyBlockerCodes(report)).toContain('RUN_ID_NOT_FRESH');
  });

  it('rejects a non-Devnet genesis hash while still returning only a read-only report', async () => {
    const { rpc } = fakeRpc({ genesisHash: 'wrong-genesis-hash' });

    const report = await inspectCappedDevnetInitialLiquidityCandidate(rpc, request());

    expect(report.status).toBe('READ_ONLY');
    expect(report.authorization).toBe('NOT_AUTHORIZED');
    expect(report.observedGenesisHash).toBe('wrong-genesis-hash');
    expect(report.devnetGenesisMatches).toBe(false);
    expect(report.blockers.map((blocker) => blocker.code)).toContain('DEVNET_GENESIS_MISMATCH');
    expect(policyBlockerCodes(report)).toEqual(expect.arrayContaining([
      'NOT_DEVNET',
      'RUN_ID_NOT_FRESH',
    ]));
  });

  it('does not call RPC for an invalid public wallet and remains not authorized', async () => {
    const { rpc, calls } = fakeRpc({});

    const report = await inspectCappedDevnetInitialLiquidityCandidate(rpc, request({
      publicWalletAddress: 'not-a-solana-public-key',
    }));

    expect(calls).toEqual({ genesis: 0, balance: 0, tokenPrograms: [] });
    expect(report.status).toBe('READ_ONLY');
    expect(report.authorization).toBe('NOT_AUTHORIZED');
    expect(report.candidate.publicWalletAddress).toBeNull();
    expect(report.blockers.map((blocker) => blocker.code)).toContain('INVALID_PUBLIC_WALLET');
    expect(policyBlockerCodes(report)).toEqual(expect.arrayContaining([
      'EXPECTED_WALLET_REQUIRED',
      'ACTUAL_WALLET_REQUIRED',
      'RUN_ID_NOT_FRESH',
    ]));
  });

  it('reports legacy and Token-2022 assets as a dirty candidate without ever authorizing it', async () => {
    const { rpc } = fakeRpc({ legacyTokenAccounts: 2, token2022TokenAccounts: 3 });

    const report = await inspectCappedDevnetInitialLiquidityCandidate(rpc, request());

    expect(report.assets).toEqual({
      nativeBalanceLamports: 5_000_000_000n,
      legacyTokenAccountCount: 2,
      token2022TokenAccountCount: 3,
      totalTokenAccountCount: 5,
    });
    expect(report.status).toBe('READ_ONLY');
    expect(report.authorization).toBe('NOT_AUTHORIZED');
    expect(report.blockers.map((blocker) => blocker.code)).toContain('TOKEN_ACCOUNTS_PRESENT');
    expect(policyBlockerCodes(report)).toContain('UNEXPECTED_WALLET_ASSETS');
  });
});
