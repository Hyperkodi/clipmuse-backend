import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { SOL_MINT } from '../src/poller/jupiter.js';
import {
  MeteoraDlmmApiPoolSource,
  MeteoraSolPoolResolutionError,
  rankEligibleMeteoraSolPools,
  resolvePrimaryMeteoraSolPool,
  type MeteoraDlmmPoolListing,
  type MeteoraDlmmPoolSource,
} from '../src/pool/primaryMeteoraSolPool.js';

const TOKEN = new PublicKey(Uint8Array.from({ length: 32 }, () => 7)).toBase58();

function listing(
  address: string,
  overrides: Partial<MeteoraDlmmPoolListing> = {},
): MeteoraDlmmPoolListing {
  return {
    address,
    name: `${address} / SOL`,
    created_at: 1_700_000_000_000,
    tvl: 10_000,
    current_price: 0.0000132,
    is_blacklisted: false,
    volume: { '24h': 5_000 },
    fees: { '24h': 30 },
    pool_config: { bin_step: 50, base_fee_pct: 0.3 },
    token_x: { address: TOKEN, symbol: 'TEST', decimals: 6 },
    token_y: { address: SOL_MINT, symbol: 'SOL', decimals: 9 },
    ...overrides,
  };
}

class Source implements MeteoraDlmmPoolSource {
  constructor(private readonly listings: readonly MeteoraDlmmPoolListing[]) {}

  async findPoolsForToken(tokenMint: string): Promise<readonly MeteoraDlmmPoolListing[]> {
    expect(tokenMint).toBe(TOKEN);
    return this.listings;
  }
}

describe('primary Meteora SOL pool selection', () => {
  it('selects the dominant active SOL pool and returns service-ready metrics', async () => {
    const result = await resolvePrimaryMeteoraSolPool(TOKEN, new Source([
      listing('pool-small', { tvl: 1_000, volume: { '24h': 100 }, fees: { '24h': 1 } }),
      listing('pool-primary'),
    ]));

    expect(result).toMatchObject({
      tokenMint: TOKEN,
      candidateCount: 2,
      selected: {
        poolAddress: 'pool-primary',
        poolName: 'pool-primary / SOL',
        projectTokenSide: 'X',
        metrics: {
          tvlUsd: 10_000,
          volume24hUsd: 5_000,
          fees24hUsd: 30,
          binStepBps: 50,
          currentPrice: 0.0000132,
          createdAtMs: 1_700_000_000_000,
          baseFeePct: 0.3,
        },
      },
    });
    expect(result.selected.selectionScore).toBeGreaterThan(90);
    expect(result.selectionReason).toMatch(/liquidity, 24-hour volume, and fee activity/i);
    expect(result.candidates.map((candidate) => candidate.poolAddress)).toEqual([
      'pool-primary',
      'pool-small',
    ]);
  });

  it('accepts a project token on either DLMM token side and de-duplicates the API result', () => {
    const tokenOnY = listing('pool-y', {
      token_x: { address: SOL_MINT, symbol: 'SOL', decimals: 9 },
      token_y: { address: TOKEN, symbol: 'TEST', decimals: 6 },
    });
    const result = rankEligibleMeteoraSolPools(TOKEN, [tokenOnY, tokenOnY]);

    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      poolAddress: 'pool-y',
      projectTokenSide: 'Y',
      selectionScore: 100,
    });
    expect(result.rejected).toContainEqual({ poolAddress: 'pool-y', reason: 'DUPLICATE' });
  });

  it('filters non-SOL, blacklisted, invalid, inactive, and under-TVL listings', () => {
    const nonSol = listing('not-sol', {
      token_y: { address: new PublicKey(Uint8Array.from({ length: 32 }, () => 8)).toBase58() },
    });
    const blacklisted = listing('blacklisted', { is_blacklisted: true });
    const badConfig = listing('bad-config', { pool_config: { bin_step: 0 } });
    const noPrice = listing('no-price', { current_price: 0 });
    const inactive = listing('inactive', { volume: { '24h': 0 } });
    const small = listing('small', { tvl: 99 });
    const result = rankEligibleMeteoraSolPools(
      TOKEN,
      [nonSol, blacklisted, badConfig, noPrice, inactive, small],
      { minimumTvlUsd: 100, minimumVolume24hUsd: 1 },
    );

    expect(result.candidates).toEqual([]);
    expect(result.rejected).toEqual(expect.arrayContaining([
      { poolAddress: 'not-sol', reason: 'NOT_SOL_PAIR' },
      { poolAddress: 'blacklisted', reason: 'BLACKLISTED' },
      { poolAddress: 'bad-config', reason: 'INVALID_POOL_CONFIG' },
      { poolAddress: 'no-price', reason: 'NO_RELIABLE_PRICE' },
      { poolAddress: 'inactive', reason: 'INACTIVE_24H' },
      { poolAddress: 'small', reason: 'INSUFFICIENT_TVL' },
    ]));
  });

  it('reports no eligible pool with inspectable rejection facts', async () => {
    try {
      await resolvePrimaryMeteoraSolPool(TOKEN, new Source([listing('inactive', { volume: { '24h': 0 } })]));
      throw new Error('expected resolver to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(MeteoraSolPoolResolutionError);
      const resolution = error as MeteoraSolPoolResolutionError;
      expect(resolution.code).toBe('NO_ELIGIBLE_METEORA_SOL_POOL');
      expect(resolution.tokenMint).toBe(TOKEN);
      expect(resolution.rejected).toContainEqual({ poolAddress: 'inactive', reason: 'INACTIVE_24H' });
    }
  });

  it('does not silently guess between similarly active pools', async () => {
    try {
      await resolvePrimaryMeteoraSolPool(TOKEN, new Source([
        listing('pool-a'),
        listing('pool-b'),
      ]));
      throw new Error('expected resolver to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(MeteoraSolPoolResolutionError);
      const resolution = error as MeteoraSolPoolResolutionError;
      expect(resolution.code).toBe('AMBIGUOUS_METEORA_SOL_POOL');
      expect(resolution.candidates.map((candidate) => candidate.poolAddress)).toEqual(['pool-a', 'pool-b']);
      expect(resolution.candidates.map((candidate) => candidate.selectionScore)).toEqual([50, 50]);
    }
  });

  it('rejects malformed mints and SOL itself before calling the data source', async () => {
    const source: MeteoraDlmmPoolSource = {
      async findPoolsForToken(): Promise<readonly MeteoraDlmmPoolListing[]> {
        throw new Error('source should not be called');
      },
    };
    await expect(resolvePrimaryMeteoraSolPool('not-base58', source)).rejects.toMatchObject({
      code: 'INVALID_TOKEN_MINT',
    });
    await expect(resolvePrimaryMeteoraSolPool(SOL_MINT, source)).rejects.toMatchObject({
      code: 'UNSUPPORTED_TOKEN_MINT',
    });
  });
});

describe('Meteora DLMM pool-list source', () => {
  it('uses exact token_x and token_y filters so orientation is not guessed', async () => {
    const urls: string[] = [];
    const source = new MeteoraDlmmApiPoolSource(async <T>(url: string): Promise<T> => {
      urls.push(url);
      return { data: [], pages: 1 } as T;
    }, 'https://example.test');

    await expect(source.findPoolsForToken(TOKEN)).resolves.toEqual([]);
    expect(urls).toHaveLength(2);
    expect(urls.map((url) => new URL(url).searchParams.get('filter_by')).sort()).toEqual([
      `token_x=${TOKEN}`,
      `token_y=${TOKEN}`,
    ]);
    expect(urls.map((url) => new URL(url).searchParams.get('page_size'))).toEqual(['1000', '1000']);
  });
});
