import { describe, expect, it } from 'vitest';
import {
  VOLATILITY_BAND_Z,
  rogersSatchellAnnualVolatility,
} from '../src/strategy/realisedVolatility.js';

/** A flat candle has no intra-period range, so it contributes no variance. */
const flat = (price: number) => ({ open: price, high: price, low: price, close: price });

/** Symmetric wick around a flat open/close. */
const wick = (price: number, spread: number) => ({
  open: price,
  high: price * (1 + spread),
  low: price * (1 - spread),
  close: price,
});

describe('Rogers-Satchell annualised volatility', () => {
  it('cannot estimate from fewer than two candles', () => {
    expect(rogersSatchellAnnualVolatility([])).toBeNull();
    expect(rogersSatchellAnnualVolatility([flat(100)])).toBeNull();
  });

  it('reports zero volatility for candles with no range', () => {
    const result = rogersSatchellAnnualVolatility([flat(100), flat(100), flat(100)]);

    expect(result?.point).toBe(0);
    expect(result?.low).toBe(0);
    expect(result?.high).toBe(0);
  });

  it('rises with the size of the intra-period range', () => {
    const calm = rogersSatchellAnnualVolatility(Array.from({ length: 48 }, () => wick(100, 0.005)));
    const wild = rogersSatchellAnnualVolatility(Array.from({ length: 48 }, () => wick(100, 0.05)));

    expect(calm?.point).toBeGreaterThan(0);
    expect(wild?.point).toBeGreaterThan(calm?.point ?? 0);
  });

  it('widens the band as the sample shrinks', () => {
    const candles = (count: number) => Array.from({ length: count }, () => wick(100, 0.01));
    const many = rogersSatchellAnnualVolatility(candles(168));
    const few = rogersSatchellAnnualVolatility(candles(10));

    const manyWidth = (many?.high ?? 0) - (many?.low ?? 0);
    const fewWidth = (few?.high ?? 0) - (few?.low ?? 0);
    expect(fewWidth).toBeGreaterThan(manyWidth);
  });

  it('uses the chi-squared standard error, reproducing the pinned 168-candle band', () => {
    const result = rogersSatchellAnnualVolatility(
      Array.from({ length: 168 }, () => wick(100, 0.01)),
    );
    const rel = VOLATILITY_BAND_Z * Math.sqrt(2 / 168);
    const point = result?.point ?? 0;

    expect(rel).toBeCloseTo(0.213854, 5);
    expect(result?.low).toBeCloseTo(point * Math.sqrt(1 - rel), 10);
    expect(result?.high).toBeCloseTo(point * Math.sqrt(1 + rel), 10);
    // The published band multipliers for a week of hourly candles.
    expect((result?.low ?? 0) / point).toBeCloseTo(0.88664, 4);
    expect((result?.high ?? 0) / point).toBeCloseTo(1.10175, 4);
  });

  it('floors the lower band so a tiny sample cannot collapse it to zero', () => {
    const result = rogersSatchellAnnualVolatility(Array.from({ length: 2 }, () => wick(100, 0.01)));

    expect(result?.low).toBeCloseTo((result?.point ?? 0) * 0.5, 10);
  });

  it('ignores candles with non-positive or non-finite prices rather than producing NaN', () => {
    const result = rogersSatchellAnnualVolatility([
      wick(100, 0.01),
      wick(100, 0.01),
      { open: 0, high: 0, low: 0, close: 0 },
      { open: 100, high: Number.NaN, low: 99, close: 100 },
    ]);

    expect(result).not.toBeNull();
    expect(Number.isFinite(result?.point ?? Number.NaN)).toBe(true);
    expect(result?.usableCandleCount).toBe(2);
  });

  it('clips a spike that sits inside the tail it winsorises', () => {
    const calm = Array.from({ length: 40 }, () => wick(100, 0.005));
    const allCalm = rogersSatchellAnnualVolatility([...calm, ...calm.slice(0, 2)]);
    // Two violent candles out of 42 is 4.8% -- inside the 5% tail, so the cap
    // absorbs them entirely and the level is set by the other 40.
    const withSpikes = rogersSatchellAnnualVolatility([
      ...calm,
      wick(100, 0.5),
      wick(100, 0.5),
    ]);

    expect(withSpikes?.point).toBeCloseTo(allCalm?.point ?? 0, 10);
  });

  it('still responds when the volatility is the level rather than the tail', () => {
    // Half the sample violent is not a tail, and must move the estimate.
    const calm = Array.from({ length: 20 }, () => wick(100, 0.005));
    const wild = Array.from({ length: 20 }, () => wick(100, 0.05));
    const mixed = rogersSatchellAnnualVolatility([...calm, ...wild]);
    const allCalm = rogersSatchellAnnualVolatility([...calm, ...calm]);

    expect(mixed?.point).toBeGreaterThan((allCalm?.point ?? 0) * 3);
  });
});
