import { describe, expect, it } from 'vitest';
import {
  analyzeAdditionalLiquidity,
  deriveAdditionalLiquidityMarketSignals,
} from '../src/service/addLiquidityAnalysis.js';
import { SOL_MINT } from '../src/poller/jupiter.js';
import type { MeteoraDlmmPoolListing, MeteoraDlmmPoolSource } from '../src/pool/primaryMeteoraSolPool.js';

const TOKEN_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const NOW = Date.UTC(2026, 7, 14, 12, 0, 0);

function listing(overrides: Partial<MeteoraDlmmPoolListing> = {}): MeteoraDlmmPoolListing {
  return {
    address: 'PoolA111111111111111111111111111111111111111',
    name: 'Example / SOL',
    created_at: NOW - 10 * 24 * 3_600_000,
    tvl: 100_000,
    current_price: 0.02,
    volume: { '24h': 80_000 },
    fees: { '24h': 800 },
    pool_config: { bin_step: 25, base_fee_pct: 1 },
    token_x: { address: TOKEN_MINT },
    token_y: { address: SOL_MINT },
    ...overrides,
  };
}

function sourceFor(...listings: MeteoraDlmmPoolListing[]): MeteoraDlmmPoolSource {
  return { findPoolsForToken: async () => listings };
}

describe('additional-liquidity service analysis', () => {
  it('derives descriptive recent movement without treating it as a forecast', () => {
    const signals = deriveAdditionalLiquidityMarketSignals([
      { close: 100 },
      { close: 105 },
      { close: 110 },
    ]);

    expect(signals.priceChange1hPct).toBeCloseTo(110 / 105 * 100 - 100);
    expect(signals.priceChange24hPct).toBeCloseTo(10);
    expect(signals.realizedVolatility24hPct).toBeGreaterThan(0);
    expect(deriveAdditionalLiquidityMarketSignals([{ close: 100 }])).toEqual({
      priceChange1hPct: null,
      priceChange24hPct: null,
      realizedVolatility24hPct: null,
    });
  });

  it('resolves a token mint, ranks only reviewed recipes, and remains read-only', async () => {
    const report = await analyzeAdditionalLiquidity(
      { tokenMint: TOKEN_MINT, budgetUsd: 1_000 },
      {
        poolSource: sourceFor(listing()),
        fetchOhlcv: async () => [
          { timestamp: 1, open: 100, high: 100, low: 100, close: 100, volume: 1 },
          { timestamp: 2, open: 105, high: 105, low: 105, close: 105, volume: 1 },
          { timestamp: 3, open: 110, high: 110, low: 110, close: 110, volume: 1 },
        ],
        now: () => NOW,
      },
    );

    expect(report).toMatchObject({
      status: 'READ_ONLY',
      tokenMint: TOKEN_MINT,
      budgetUsd: 1_000,
      pool: {
        poolName: 'Example / SOL',
        candidateCount: 1,
        baseFeeBps: 100,
      },
    });
    expect(report.analysis.status).toBe('REVIEW_REQUIRED');
    expect(report.analysis.recommendations.map((item) => item.id)).toEqual([
      'CORE_PLUS_DEPTH',
      'CURVE_DEPTH',
      'BROAD_SPOT',
    ]);
    for (const recommendation of report.analysis.recommendations) {
      expect(recommendation.positionPolicy).toMatchObject({
        createsSeparatePositions: true,
        touchesExistingPositions: false,
        automaticWithdrawal: false,
        automaticRebalance: false,
      });
    }
    expect(report.limitations.join(' ')).toMatch(/token-safety/i);
  });

  it('automatically uses the highest-ranked close candidate instead of asking for a pair address', async () => {
    const report = await analyzeAdditionalLiquidity(
      { tokenMint: TOKEN_MINT, budgetUsd: 500 },
      {
        poolSource: sourceFor(
          listing({ address: 'PoolA111111111111111111111111111111111111111' }),
          listing({ address: 'PoolB111111111111111111111111111111111111111' }),
        ),
        fetchOhlcv: async () => [],
        now: () => NOW,
      },
    );

    expect(report.pool.automaticallySelectedFromCloseCandidates).toBe(true);
    expect(report.pool.poolAddress).toBe('PoolA111111111111111111111111111111111111111');
    expect(report.analysis.risks).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'CONCENTRATED_LIQUIDITY' }),
    ]));
    expect(report.limitations.join(' ')).toMatch(/automatically/i);
  });

  it('maps invalid mints and no compatible pool to user-safe service errors', async () => {
    await expect(analyzeAdditionalLiquidity(
      { tokenMint: 'not-a-mint', budgetUsd: 100 },
      { poolSource: sourceFor() },
    )).rejects.toMatchObject({ code: 'TOKEN_NOT_FOUND' });

    await expect(analyzeAdditionalLiquidity(
      { tokenMint: TOKEN_MINT, budgetUsd: 100 },
      { poolSource: sourceFor() },
    )).rejects.toMatchObject({ code: 'NO_SUPPORTED_POOL' });
  });
});
