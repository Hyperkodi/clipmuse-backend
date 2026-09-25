import { describe, expect, it } from 'vitest';
import { analyzeAdditionalLiquidity } from '../src/service/addLiquidityAnalysis.js';
import { SOL_MINT } from '../src/poller/jupiter.js';
import type { OhlcvCandle } from '../src/poller/meteoraApi.js';
import type {
  MeteoraDlmmPoolListing,
  MeteoraDlmmPoolSource,
} from '../src/pool/primaryMeteoraSolPool.js';

const TOKEN_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const NOW = Date.UTC(2026, 7, 14, 12, 0, 0);

function listing(overrides: Partial<MeteoraDlmmPoolListing> = {}): MeteoraDlmmPoolListing {
  return {
    address: 'PoolA111111111111111111111111111111111111111',
    name: 'Example / SOL',
    created_at: NOW - 30 * 24 * 3_600_000,
    tvl: 1_000_000,
    current_price: 0.02,
    volume: { '24h': 100_000 },
    fees: { '24h': 1_000 },
    pool_config: { bin_step: 25, base_fee_pct: 1 },
    token_x: { address: TOKEN_MINT },
    token_y: { address: SOL_MINT },
    ...overrides,
  };
}

function source(overrides: Partial<MeteoraDlmmPoolListing> = {}): MeteoraDlmmPoolSource {
  return { findPoolsForToken: async () => [listing(overrides)] };
}

/** Hourly candles with a controllable intra-hour range. */
function hourly(count: number, spread: number): OhlcvCandle[] {
  return Array.from({ length: count }, (_unused, index) => ({
    timestamp: Math.floor(NOW / 1_000) - (count - index) * 3_600,
    open: 100,
    high: 100 * (1 + spread),
    low: 100 * (1 - spread),
    close: 100,
    volume: 1_000,
  }));
}

function daily(volumes: number[]): OhlcvCandle[] {
  return volumes.map((volume, index) => ({
    timestamp: Math.floor(NOW / 1_000) - (volumes.length - index) * 86_400,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume,
  }));
}

async function analyze(options: {
  hourlySpread?: number;
  dailyVolumes?: number[];
  rangeThrows?: boolean;
  poolOverrides?: Partial<MeteoraDlmmPoolListing>;
} = {}) {
  const hourlySpread = options.hourlySpread ?? 0.002;
  const dailyVolumes = options.dailyVolumes ?? Array.from({ length: 7 }, () => 100_000);
  return analyzeAdditionalLiquidity(
    { tokenMint: TOKEN_MINT, budgetUsd: 1_000 },
    {
      poolSource: source(options.poolOverrides),
      fetchOhlcv: async () => hourly(24, hourlySpread),
      fetchOhlcvRange: async (_pool: string, timeframe: string) => {
        if (options.rangeThrows) throw new Error('range fetch failed');
        return timeframe === '24h' ? daily(dailyVolumes) : hourly(168, hourlySpread);
      },
      now: () => NOW,
    },
  );
}

const codes = (report: { analysis: { risks: readonly { code: string }[] } }) =>
  report.analysis.risks.map((risk) => risk.code);

describe('break-even wiring into the liquidity analysis', () => {
  it('surfaces the full break-even result on the report', async () => {
    const report = await analyze();

    expect(report.breakEven).not.toBeNull();
    expect(report.breakEven?.notForecast).toBe(true);
    expect(report.breakEven?.assumptions.join(' ')).toMatch(/basket/i);
  });

  it('blocks the recommendation when the position cannot clear break-even', async () => {
    // Violent hourly ranges against modest volume: divergence swamps fees.
    const report = await analyze({ hourlySpread: 0.08 });

    expect(report.breakEven?.verdict).toBe('DO_NOT_LP');
    expect(codes(report)).toContain('BREAK_EVEN_NOT_MET');
    expect(report.analysis.recommendations).toHaveLength(0);
  });

  it('does not block a pool whose fees plausibly cover divergence', async () => {
    const report = await analyze({
      hourlySpread: 0.0005,
      dailyVolumes: Array.from({ length: 7 }, () => 900_000),
    });

    expect(report.breakEven?.verdict).not.toBe('DO_NOT_LP');
    expect(codes(report)).not.toContain('BREAK_EVEN_NOT_MET');
  });

  it('says it cannot judge, rather than crashing, when history is unavailable', async () => {
    const report = await analyze({ rangeThrows: true });

    expect(report.breakEven?.verdict).toBe('INSUFFICIENT_DATA');
    expect(codes(report)).not.toContain('BREAK_EVEN_NOT_MET');
  });

  it('refuses a verdict on a pool too young to have a history', async () => {
    const report = await analyze({
      poolOverrides: { created_at: NOW - 6 * 3_600_000 },
    });

    expect(report.breakEven?.verdict).toBe('INSUFFICIENT_DATA');
    expect(report.breakEven?.dataQuality).toContain('POOL_TOO_NEW_FOR_ANY_VERDICT');
  });

  it('uses the median of the daily series rather than the 24h snapshot', async () => {
    const spiky = await analyze({
      dailyVolumes: [20_000, 20_000, 20_000, 20_000, 20_000, 20_000, 2_000_000],
    });
    const flat = await analyze({
      dailyVolumes: Array.from({ length: 7 }, () => 20_000),
    });

    expect(spiky.breakEven?.observedDailyVolumeToTvl)
      .toBeCloseTo(flat.breakEven?.observedDailyVolumeToTvl ?? 0, 10);
  });

  it('keeps the volatility window separate from the 24-hour signal window', async () => {
    // Widening the existing fetch would have silently redefined
    // priceChange24hPct as a weekly change, since it uses the first close as
    // its reference. So the wider history is fetched separately.
    const windows: { timeframe: string; spanHours: number }[] = [];
    await analyzeAdditionalLiquidity(
      { tokenMint: TOKEN_MINT, budgetUsd: 1_000 },
      {
        poolSource: source(),
        fetchOhlcv: async (_pool, timeframe, from, to) => {
          windows.push({ timeframe, spanHours: (to - from) / 3_600 });
          return hourly(24, 0.002);
        },
        fetchOhlcvRange: async (_pool, timeframe, from, to) => {
          windows.push({ timeframe, spanHours: (to - from) / 3_600 });
          return timeframe === '24h'
            ? daily(Array.from({ length: 7 }, () => 100_000))
            : hourly(168, 0.002);
        },
        now: () => NOW,
      },
    );

    const signalWindow = windows.find((entry) => entry.spanHours === 26);
    const volatilityWindow = windows.find((entry) => entry.spanHours === 168);
    expect(signalWindow?.timeframe).toBe('1h');
    expect(volatilityWindow?.timeframe).toBe('1h');
    expect(windows.some((entry) => entry.timeframe === '24h')).toBe(true);
  });
});
