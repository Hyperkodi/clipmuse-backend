export const LIQUIDITY_STUDY_COHORTS = Object.freeze([
  'MANUAL_CONCENTRATED',
  'MANUAL_CONSTANT_PRODUCT',
  'GRADUATED_BONDING_CURVE',
  'NON_GRADUATED_BONDING_CURVE',
] as const);

export type LiquidityStudyCohort = typeof LIQUIDITY_STUDY_COHORTS[number];

export const LIQUIDITY_STUDY_DESIGN = Object.freeze({
  rawDiscoveryTarget: 15_000,
  qualifiedTokenTarget: 2_000,
  qualifiedPerCohort: 500,
  minimumHistoryDays: 30,
  discoveryLookbackDays: 120,
  trainingShare: 0.6,
  validationShare: 0.2,
  holdoutShare: 0.2,
  observationHours: Object.freeze([0, 1, 6, 24, 168, 720]),
});

/** Conservative sample size for a population proportion (Cochran formula). */
export function requiredProportionSample(
  marginOfError: number,
  confidenceZ = 1.96,
  expectedProportion = 0.5,
): number {
  if (!(marginOfError > 0 && marginOfError < 1)) {
    throw new Error('margin of error must be between zero and one');
  }
  if (!(confidenceZ > 0) || !Number.isFinite(confidenceZ)) {
    throw new Error('confidence Z score must be finite and positive');
  }
  if (!(expectedProportion > 0 && expectedProportion < 1)) {
    throw new Error('expected proportion must be between zero and one');
  }
  return Math.ceil(
    confidenceZ ** 2 * expectedProportion * (1 - expectedProportion) /
      marginOfError ** 2,
  );
}

export function proportionMarginOfError(
  sampleSize: number,
  confidenceZ = 1.96,
  expectedProportion = 0.5,
): number {
  if (!Number.isInteger(sampleSize) || sampleSize <= 0) {
    throw new Error('sample size must be a positive integer');
  }
  if (!(confidenceZ > 0) || !Number.isFinite(confidenceZ)) {
    throw new Error('confidence Z score must be finite and positive');
  }
  if (!(expectedProportion > 0 && expectedProportion < 1)) {
    throw new Error('expected proportion must be between zero and one');
  }
  return confidenceZ * Math.sqrt(
    expectedProportion * (1 - expectedProportion) / sampleSize,
  );
}

export function chronologicalSplitCounts(sampleSize: number): {
  training: number;
  validation: number;
  holdout: number;
} {
  if (!Number.isInteger(sampleSize) || sampleSize <= 0) {
    throw new Error('sample size must be a positive integer');
  }
  const training = Math.floor(sampleSize * LIQUIDITY_STUDY_DESIGN.trainingShare);
  const validation = Math.floor(sampleSize * LIQUIDITY_STUDY_DESIGN.validationShare);
  return {
    training,
    validation,
    holdout: sampleSize - training - validation,
  };
}
