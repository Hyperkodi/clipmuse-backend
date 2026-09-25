import { describe, expect, it } from 'vitest';
import {
  LP_BREAK_EVEN_ASSUMED_PROTOCOL_SHARE,
  LP_BREAK_EVEN_DEFAULT_CONCENTRATION_BAND,
  LP_BREAK_EVEN_DEFAULT_MARGIN_FACTOR,
  evaluateLpBreakEven,
  percentileR7,
  type LpBreakEvenInput,
} from '../src/strategy/lpBreakEven.js';

/**
 * A pool that trades enough to be interesting but not enough to clear the bar:
 * 1% realised fee, $100k median daily volume against $1M TVL, 185% annual vol.
 */
function input(overrides: Partial<LpBreakEvenInput> = {}): LpBreakEvenInput {
  return {
    realisedFeeRate: 0.01,
    feeRateBounds: { min: 0.0001, max: 0.1 },
    dailyVolumeUsdSeries: [100_000, 100_000, 100_000, 100_000, 100_000, 100_000, 100_000],
    volume24hUsd: 100_000,
    tvlUsd: 1_000_000,
    budgetUsd: 10_000,
    sigmaAnnual: { low: 1.64, point: 1.85, high: 2.038 },
    protocolShare: 0.2,
    inRangeShare: 0.7,
    concentrationBand: { ...LP_BREAK_EVEN_DEFAULT_CONCENTRATION_BAND },
    fixedCostUsd: 30,
    refundableRentUsd: 10,
    poolAgeHours: 1000,
    candleCount: 168,
    ...overrides,
  };
}

const codes = (result: { dataQuality: string[] }) => result.dataQuality;

describe('R-7 percentile', () => {
  it('interpolates linearly between neighbouring order statistics', () => {
    const series = [1, 2, 3, 4];

    expect(percentileR7(series, 0)).toBe(1);
    expect(percentileR7(series, 1)).toBe(4);
    expect(percentileR7(series, 0.5)).toBeCloseTo(2.5, 10);
    expect(percentileR7(series, 0.25)).toBeCloseTo(1.75, 10);
    expect(percentileR7(series, 0.75)).toBeCloseTo(3.25, 10);
  });

  it('sorts before selecting, so input order does not matter', () => {
    expect(percentileR7([4, 1, 3, 2], 0.5)).toBeCloseTo(2.5, 10);
  });
});

describe('break-even - refusing to answer', () => {
  it('cannot judge a pool with no TVL', () => {
    for (const tvlUsd of [null, 0, -5]) {
      const result = evaluateLpBreakEven(input({ tvlUsd }));
      expect(result.verdict).toBe('INSUFFICIENT_DATA');
      expect(codes(result)).toContain('TVL_UNAVAILABLE');
    }
  });

  it('cannot judge a position that would dominate the pool it joins', () => {
    const result = evaluateLpBreakEven(input({ budgetUsd: 500_000 }));

    expect(result.verdict).toBe('INSUFFICIENT_DATA');
    expect(codes(result)).toContain('BUDGET_DOMINATES_POOL');
  });

  it('will not guess when the pool age is unknown', () => {
    const result = evaluateLpBreakEven(input({ poolAgeHours: null }));

    expect(result.verdict).toBe('INSUFFICIENT_DATA');
    expect(codes(result)).toContain('POOL_AGE_UNAVAILABLE');
  });

  it('will not judge a pool younger than a day', () => {
    const result = evaluateLpBreakEven(input({ poolAgeHours: 12 }));

    expect(result.verdict).toBe('INSUFFICIENT_DATA');
    expect(codes(result)).toContain('POOL_TOO_NEW_FOR_ANY_VERDICT');
  });

  it('will not model a fee rate it has not measured', () => {
    const result = evaluateLpBreakEven(input({ realisedFeeRate: null }));

    expect(result.verdict).toBe('INSUFFICIENT_DATA');
    expect(codes(result)).toContain('FEE_RATE_UNAVAILABLE');
  });

  it('rejects a measured fee rate outside what the pool could charge', () => {
    const result = evaluateLpBreakEven(input({ realisedFeeRate: 0.5 }));

    expect(result.verdict).toBe('INSUFFICIENT_DATA');
    expect(codes(result)).toContain('FEE_RATE_IMPLAUSIBLE');
  });

  it('cannot judge without a volume history', () => {
    const result = evaluateLpBreakEven(input({ dailyVolumeUsdSeries: [] }));

    expect(result.verdict).toBe('INSUFFICIENT_DATA');
    expect(codes(result)).toContain('VOLUME_UNAVAILABLE');
  });

  it('cannot judge without a volatility estimate', () => {
    expect(evaluateLpBreakEven(input({ sigmaAnnual: null })).verdict).toBe('INSUFFICIENT_DATA');
    expect(codes(evaluateLpBreakEven(input({ candleCount: 1 })))).toContain(
      'VOLATILITY_UNAVAILABLE',
    );
  });
});

describe('break-even - verdicts', () => {
  it('says do not LP a pool that does not trade', () => {
    const result = evaluateLpBreakEven(input({ dailyVolumeUsdSeries: [0, 0, 0, 0, 0, 0, 0] }));

    expect(result.verdict).toBe('DO_NOT_LP');
    expect(codes(result)).toContain('VOLUME_ZERO');
  });

  it('says do not LP when even the optimistic case fails to cover divergence', () => {
    const result = evaluateLpBreakEven(input({
      dailyVolumeUsdSeries: Array.from({ length: 7 }, () => 30_000),
    }));

    expect(result.verdict).toBe('DO_NOT_LP');
    expect(result.coverageRatio?.high).toBeLessThan(1);
  });

  it('clears break-even only when the pessimistic case beats the margin', () => {
    const result = evaluateLpBreakEven(input({
      dailyVolumeUsdSeries: Array.from({ length: 7 }, () => 200_000),
      sigmaAnnual: { low: 0.4, point: 0.5, high: 0.6 },
    }));

    expect(result.verdict).toBe('CLEARS_BREAK_EVEN');
    expect(result.coverageRatio?.low).toBeGreaterThanOrEqual(LP_BREAK_EVEN_DEFAULT_MARGIN_FACTOR);
  });

  it('calls the middle ground marginal rather than rounding it to a yes', () => {
    const result = evaluateLpBreakEven(input());

    expect(result.verdict).toBe('MARGINAL');
    expect(result.coverageRatio?.high).toBeGreaterThanOrEqual(1);
    expect(result.coverageRatio?.low).toBeLessThan(LP_BREAK_EVEN_DEFAULT_MARGIN_FACTOR);
  });

  it('caps a young pool at marginal however good its numbers look', () => {
    const result = evaluateLpBreakEven(input({
      poolAgeHours: 48,
      dailyVolumeUsdSeries: Array.from({ length: 7 }, () => 200_000),
      sigmaAnnual: { low: 0.4, point: 0.5, high: 0.6 },
    }));

    expect(result.verdict).toBe('MARGINAL');
    expect(codes(result)).toContain('POOL_TOO_YOUNG');
  });
});

describe('break-even - arithmetic', () => {
  it('uses the median of the series, not the latest snapshot', () => {
    const spiky = evaluateLpBreakEven(input({
      dailyVolumeUsdSeries: [30_000, 30_000, 30_000, 30_000, 30_000, 30_000, 900_000],
      volume24hUsd: 900_000,
    }));
    const flat = evaluateLpBreakEven(input({
      dailyVolumeUsdSeries: Array.from({ length: 7 }, () => 30_000),
      volume24hUsd: 30_000,
    }));

    expect(spiky.verdict).toBe(flat.verdict);
    expect(spiky.observedDailyVolumeToTvl).toBeCloseTo(flat.observedDailyVolumeToTvl ?? 0, 10);
  });

  it('flags a burst without letting it move the verdict', () => {
    const result = evaluateLpBreakEven(input({ volume24hUsd: 900_000 }));

    expect(codes(result)).toContain('VOLUME_BURST');
    expect(result.verdict).toBe('MARGINAL');
  });

  it('haircuts the gross fee APR for protocol share, in-range time and dilution', () => {
    const result = evaluateLpBreakEven(input());
    // gross = 0.01 * 100000 * 365 / 1_000_000 = 0.365
    // haircut = 0.7 in-range * (1e6 / 1.01e6) dilution * 0.8 lp share
    const dilution = 1_000_000 / 1_010_000;
    expect(result.feeAprEffective?.point).toBeCloseTo(0.365 * 0.7 * dilution * 0.8, 8);
  });

  it('derives required volume from volatility, matching the APR form exactly', () => {
    const result = evaluateLpBreakEven(input());
    const sigmaDaily = 1.85 / Math.sqrt(365);

    expect(result.requiredDailyVolumeToTvl).toBeCloseTo(sigmaDaily ** 2 / (8 * 0.01), 10);
    // u* * 365f is exactly sigmaAnnual^2 / 8, so the fee rate cancels.
    expect((result.requiredDailyVolumeToTvl ?? 0) * 365 * 0.01).toBeCloseTo(1.85 ** 2 / 8, 10);
  });

  it('scales the supportable volatility with the configured margin, not a hardcoded two', () => {
    const strict = evaluateLpBreakEven(input({ marginFactor: 4 }));
    const loose = evaluateLpBreakEven(input({ marginFactor: 1 }));

    expect(strict.maxSupportedAnnualVolPct).toBeCloseTo(
      (loose.maxSupportedAnnualVolPct ?? 0) / 2,
      6,
    );
    expect(loose.maxSupportedAnnualVolPctNoMargin).toBeCloseTo(
      loose.maxSupportedAnnualVolPct ?? 0,
      6,
    );
  });

  it('reports no recovery period rather than an infinite one when the edge is negative', () => {
    const result = evaluateLpBreakEven(input({
      dailyVolumeUsdSeries: Array.from({ length: 7 }, () => 30_000),
    }));

    expect(result.netEdgeApr).toBeLessThan(0);
    expect(result.daysToRecoverFixedCosts).toBeNull();
  });

  it('computes a recovery period when the edge is positive', () => {
    const result = evaluateLpBreakEven(input({
      dailyVolumeUsdSeries: Array.from({ length: 7 }, () => 200_000),
      sigmaAnnual: { low: 0.4, point: 0.5, high: 0.6 },
    }));

    expect(result.daysToRecoverFixedCosts).toBeGreaterThan(0);
  });
});

describe('break-even - provenance and honesty', () => {
  it('assumes a pessimistic protocol share when none was measured, and says so', () => {
    const result = evaluateLpBreakEven(input({ protocolShare: null }));
    const provenance = result.inputs.find((item) => item.field === 'protocolShare');

    expect(codes(result)).toContain('PROTOCOL_SHARE_UNAVAILABLE');
    expect(provenance?.source).toBe('DEFAULT');
    expect(provenance?.value).toBe(LP_BREAK_EVEN_ASSUMED_PROTOCOL_SHARE);
  });

  it('marks volatility as modelled rather than measured', () => {
    const result = evaluateLpBreakEven(input());

    expect(result.inputs.find((item) => item.field === 'sigmaAnnual.point')?.source).toBe('MODELLED');
    expect(result.inputs.find((item) => item.field === 'tvlUsd')?.source).toBe('MEASURED');
  });

  it('flags a thin volatility sample without hiding the verdict', () => {
    const result = evaluateLpBreakEven(input({ candleCount: 20 }));

    expect(codes(result)).toContain('VOLATILITY_LOW_SAMPLE');
    expect(result.verdict).toBe('MARGINAL');
  });

  it('states that the comparison is against a rebalanced basket, not against holding', () => {
    const result = evaluateLpBreakEven(input());
    const text = result.assumptions.join(' ').toLowerCase();

    expect(text).toContain('basket');
    expect(result.notForecast).toBe(true);
  });

  it('never presents itself as a forecast or a safety claim', () => {
    const result = evaluateLpBreakEven(input({
      dailyVolumeUsdSeries: Array.from({ length: 7 }, () => 200_000),
      sigmaAnnual: { low: 0.4, point: 0.5, high: 0.6 },
    }));
    const rendered = JSON.stringify(result).toLowerCase();

    expect(result.verdict).toBe('CLEARS_BREAK_EVEN');
    for (const banned of ['safe', 'expected apr', 'projected', 'probability of profit']) {
      expect(rendered).not.toContain(banned);
    }
  });

  it('always states what would have to change for the answer to differ', () => {
    for (const result of [
      evaluateLpBreakEven(input()),
      evaluateLpBreakEven(input({ tvlUsd: null })),
      evaluateLpBreakEven(input({ dailyVolumeUsdSeries: Array.from({ length: 7 }, () => 30_000) })),
    ]) {
      expect(result.whatWouldHaveToBeTrue.length).toBeGreaterThan(0);
    }
  });

  it('never reports a point estimate without the band around it', () => {
    const result = evaluateLpBreakEven(input());

    for (const band of [result.feeAprEffective, result.lvrAprRequired, result.coverageRatio]) {
      expect(band).not.toBeNull();
      expect(band?.low).toBeLessThanOrEqual(band?.point ?? 0);
      expect(band?.point).toBeLessThanOrEqual(band?.high ?? 0);
    }
  });
});
