import { describe, expect, it } from 'vitest';
import {
  recommendAddLiquidity,
  type AddLiquidityPoolScan,
} from '../src/strategy/addLiquidityRecommendation.js';

const healthyPool: AddLiquidityPoolScan = {
  tokenMint: 'ExampleTokenMint1111111111111111111111111111111',
  poolAddress: 'ExamplePoolAddress1111111111111111111111111111',
  poolLabel: 'Example / SOL',
  isSupported: true,
  currentPrice: 0.02,
  tvlUsd: 100_000,
  volume24hUsd: 80_000,
  fees24hUsd: 800,
  depth1PctUsd: 1_000,
  binStepBps: 25,
  feeBps: 100,
  poolAgeHours: 480,
  priceChange1hPct: 1,
  priceChange24hPct: 4,
  realizedVolatility24hPct: 6,
};

describe('add-liquidity recommendations', () => {
  it('ranks fixed, separate-position recipes and allocates the supplied budget', () => {
    const result = recommendAddLiquidity({
      pool: healthyPool,
      budgetUsd: 1_000,
      objective: 'BALANCED',
    });

    expect(result.status).toBe('READY_FOR_REVIEW');
    expect(result.market).toMatchObject({
      activity: 'HIGH',
      volatility: 'LOW',
      trend: 'NEUTRAL',
      openingDepth: 'DEEP',
      poolMaturity: 'ESTABLISHED',
      analysisConfidence: 'HIGH',
    });
    expect(result.recommendations.map((recommendation) => recommendation.id)).toEqual([
      'CORE_PLUS_DEPTH',
      'CURVE_DEPTH',
      'BROAD_SPOT',
    ]);
    expect(result.recommendations.map((recommendation) => recommendation.rank)).toEqual([1, 2, 3]);
    const top = result.recommendations[0]!;
    expect(top.allocations).toEqual([
      expect.objectContaining({
        label: 'Broad Spot core',
        shareBps: 8_000,
        notionalUsd: 800,
        targetTokenValueUsd: 400,
        targetQuoteValueUsd: 400,
        distributionShape: 'SPOT',
        totalBins: 69,
      }),
      expect.objectContaining({
        label: 'Near-price Curve sleeve',
        shareBps: 2_000,
        notionalUsd: 200,
        targetTokenValueUsd: 100,
        targetQuoteValueUsd: 100,
        distributionShape: 'CURVE',
        totalBins: 15,
      }),
    ]);
    expect(top.positionPolicy).toEqual({
      createsSeparatePositions: true,
      touchesExistingPositions: false,
      automaticWithdrawal: false,
      automaticRebalance: false,
      requiresExplicitConfirmation: true,
    });
  });

  it('moves a volatile new, low-activity pool toward the broad durable recipe', () => {
    const result = recommendAddLiquidity({
      pool: {
        ...healthyPool,
        tvlUsd: 20_000,
        volume24hUsd: 500,
        depth1PctUsd: 100,
        poolAgeHours: 6,
        priceChange1hPct: -18,
        priceChange24hPct: -42,
        realizedVolatility24hPct: 50,
      },
      budgetUsd: 1_000,
      objective: 'BALANCED',
    });

    expect(result.status).toBe('REVIEW_REQUIRED');
    expect(result.market).toMatchObject({
      activity: 'LOW',
      volatility: 'HIGH',
      trend: 'DECLINING',
      openingDepth: 'THIN',
      poolMaturity: 'NEW',
    });
    expect(result.recommendations[0]).toMatchObject({
      id: 'BROAD_SPOT',
      rank: 1,
      riskLevel: 'HIGH',
    });
    expect(result.risks.map((risk) => risk.code)).toEqual(expect.arrayContaining([
      'HIGH_VOLATILITY',
      'THIN_DEPTH',
      'NEW_POOL',
    ]));
  });

  it('honors a depth objective when activity supports concentrated liquidity', () => {
    const result = recommendAddLiquidity({
      pool: healthyPool,
      budgetUsd: 1_000,
      objective: 'MARKET_DEPTH',
    });

    expect(result.recommendations[0]).toMatchObject({
      id: 'CURVE_DEPTH',
      rank: 1,
    });
    expect(result.recommendations[0]!.rationale).toEqual(expect.arrayContaining([
      expect.stringMatching(/stated objective favors more liquidity/i),
      expect.stringMatching(/High volume/i),
    ]));
  });

  it('blocks a preview with unsupported or unsafe pool facts instead of returning a deposit recipe', () => {
    const result = recommendAddLiquidity({
      pool: {
        ...healthyPool,
        isSupported: false,
        currentPrice: null,
        binStepBps: null,
        riskFlags: ['TOKEN_SAFETY_BLOCKED'],
      },
      budgetUsd: 1_000,
    });

    expect(result.status).toBe('NOT_RECOMMENDED');
    expect(result.recommendations).toEqual([]);
    expect(result.risks).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'BLOCKER', code: 'UNSUPPORTED_POOL' }),
      expect.objectContaining({ severity: 'BLOCKER', code: 'MISSING_PRICE' }),
      expect.objectContaining({ severity: 'BLOCKER', code: 'MISSING_BIN_STEP' }),
      expect.objectContaining({ severity: 'BLOCKER', code: 'TOKEN_SAFETY_BLOCKED' }),
    ]));
  });

  it('rejects invalid money and pool values rather than silently inventing a preview', () => {
    expect(() => recommendAddLiquidity({ pool: healthyPool, budgetUsd: 0 })).toThrow(/budget must be positive/i);
    expect(() => recommendAddLiquidity({
      pool: { ...healthyPool, binStepBps: 1.5 },
      budgetUsd: 100,
    })).toThrow(/bin step/i);
    expect(() => recommendAddLiquidity({
      pool: { ...healthyPool, currentPrice: -1 },
      budgetUsd: 100,
    })).toThrow(/price/i);
  });
});
