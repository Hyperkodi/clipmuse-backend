import { describe, expect, it } from 'vitest';
import {
  LIQUIDITY_STUDY_COHORTS,
  LIQUIDITY_STUDY_DESIGN,
  chronologicalSplitCounts,
  proportionMarginOfError,
  requiredProportionSample,
} from '../src/strategy/liquidityStudyDesign.js';

describe('liquidity study design', () => {
  it('uses a conservative sample larger than the 95% ±3% minimum', () => {
    expect(requiredProportionSample(0.03)).toBe(1_068);
    expect(LIQUIDITY_STUDY_DESIGN.qualifiedTokenTarget).toBeGreaterThan(
      requiredProportionSample(0.03),
    );
    expect(proportionMarginOfError(2_000)).toBeCloseTo(0.021913, 6);
  });

  it('funds four equal cohorts without losing failures or launch mechanisms', () => {
    expect(LIQUIDITY_STUDY_COHORTS).toHaveLength(4);
    expect(
      LIQUIDITY_STUDY_COHORTS.length * LIQUIDITY_STUDY_DESIGN.qualifiedPerCohort,
    ).toBe(LIQUIDITY_STUDY_DESIGN.qualifiedTokenTarget);
    expect(proportionMarginOfError(500)).toBeCloseTo(0.043827, 6);
  });

  it('reserves a chronological validation and untouched holdout set', () => {
    expect(chronologicalSplitCounts(2_000)).toEqual({
      training: 1_200,
      validation: 400,
      holdout: 400,
    });
  });

  it('rejects invalid statistical inputs', () => {
    expect(() => requiredProportionSample(0)).toThrow(/margin/i);
    expect(() => proportionMarginOfError(0)).toThrow(/sample size/i);
    expect(() => chronologicalSplitCounts(1.5)).toThrow(/sample size/i);
  });
});
