import { describe, expect, it } from 'vitest';
import {
  compareLiquidityCapitalProfiles,
  RESEARCH_CAPITAL_PROFILE_SOL,
  RESEARCH_ORDER_SOL,
} from '../src/strategy/liquidityCapitalProfiles.js';

const input = {
  referenceTokenAmount: 10_000_000,
  referenceSolAmount: 132,
  tokenSupply: 1_000_000_000,
  tokenDecimals: 6,
  solPriceUsd: 75.89,
  binStepBps: 50,
  baseFeeBps: 30,
  distributionShape: 'SPOT' as const,
  totalBins: 69,
  maxBuyerImpactBps: 100,
  gasReserveSol: 0.05,
};

describe('initial-liquidity capital profiles', () => {
  it('isolates capital depth by preserving launch price and FDV across tiers', () => {
    const profiles = compareLiquidityCapitalProfiles(input);

    expect(profiles.map((profile) => profile.solAmount)).toEqual(
      RESEARCH_CAPITAL_PROFILE_SOL,
    );
    expect(profiles.map((profile) => profile.name)).toEqual(['LEAN', 'STANDARD', 'DEEP']);
    expect(profiles[0]!.tokenAmount).toBeCloseTo(10_000_000 * 15 / 132, 8);
    expect(profiles[1]!.tokenAmount).toBeCloseTo(10_000_000 * 65 / 132, 8);
    expect(profiles[2]!.tokenAmount).toBe(10_000_000);
    expect(new Set(profiles.map((profile) => profile.representedFdvSol.toFixed(8))).size).toBe(1);
    expect(profiles.every((profile) => profile.orderTests.length === RESEARCH_ORDER_SOL.length)).toBe(true);
  });

  it('increases buy, sell, and exhaustion capacity monotonically with capital', () => {
    const profiles = compareLiquidityCapitalProfiles(input);
    const increasing = (values: number[]) => values.every(
      (value, index) => index === 0 || value > values[index - 1]!,
    );

    expect(increasing(profiles.map((profile) => profile.buyCapacitySol[100]))).toBe(true);
    expect(increasing(profiles.map((profile) => profile.sellCapacitySolValue[100]))).toBe(true);
    expect(increasing(profiles.map((profile) => profile.buyExhaustion.quoteRequiredSol))).toBe(true);
    expect(increasing(profiles.map((profile) => profile.sellExhaustion.openingValueSol))).toBe(true);
  });

  it('rejects invalid capital and order scenarios', () => {
    expect(() => compareLiquidityCapitalProfiles(input, [])).toThrow(/capital profile/i);
    expect(() => compareLiquidityCapitalProfiles(input, [0])).toThrow(/capital profile/i);
    expect(() => compareLiquidityCapitalProfiles(input, [15], [-1])).toThrow(/test order/i);
  });
});
