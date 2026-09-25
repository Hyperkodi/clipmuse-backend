/**
 * Does providing liquidity with this token beat not doing it?
 *
 * Pure. No I/O, no clock, no wallet. The measurement half lives in the service
 * layer; this module only judges numbers it is handed.
 *
 * The comparison is loss-versus-rebalancing, sigma^2/8 per year, against the
 * fee income a position would actually keep. It is emphatically NOT a forecast.
 * There is no expected return here, no probability of profit, and no view on
 * price direction -- LVR measures the LP against a value-matched rebalanced
 * basket, not against holding the token, and that distinction is stated in
 * every result rather than buried.
 *
 * Two design choices carry most of the honesty.
 *
 * The verdict is driven by a BAND, not a point. Volatility is estimated from a
 * short window and fee income does not persist, so a single number would imply
 * precision nobody has. CLEARS_BREAK_EVEN requires the pessimistic end to beat
 * the margin; DO_NOT_LP requires the optimistic end to fail outright; anything
 * between is MARGINAL, which is the honest answer far more often than either.
 *
 * INSUFFICIENT_DATA is a first-class verdict and is never rounded toward a
 * usable answer. A confident wrong answer here costs the user real money, so
 * missing volume, an unmeasured fee rate or an unknown pool age all stop the
 * calculation rather than defaulting.
 */

export const LP_BREAK_EVEN_DEFAULT_MARGIN_FACTOR = 2.0;
/** Deliberately pessimistic: understating the protocol cut overstates LP fees. */
export const LP_BREAK_EVEN_ASSUMED_PROTOCOL_SHARE = 0.20;
export const LP_BREAK_EVEN_DEFAULT_CONCENTRATION_BAND = { low: 0.5, high: 3.0 } as const;
export const LP_BREAK_EVEN_DEFAULT_IN_RANGE_SHARE = 0.7;

const MIN_POOL_AGE_HOURS = 24;
const YOUNG_POOL_AGE_HOURS = 168;
const MIN_VOLATILITY_CANDLES = 2;
const LOW_SAMPLE_VOLATILITY_CANDLES = 48;
const VOLUME_BURST_MULTIPLE = 3;
const BUDGET_DOMINANCE_SHARE = 0.5;
const DAYS_PER_YEAR = 365;

export type LpBreakEvenVerdict =
  | 'CLEARS_BREAK_EVEN'
  | 'MARGINAL'
  | 'DO_NOT_LP'
  | 'INSUFFICIENT_DATA';

export type LpBreakEvenDataQualityCode =
  | 'VOLUME_UNAVAILABLE'
  | 'VOLUME_ZERO'
  | 'VOLUME_BURST'
  | 'VOLATILITY_UNAVAILABLE'
  | 'VOLATILITY_LOW_SAMPLE'
  | 'FEE_RATE_UNAVAILABLE'
  | 'FEE_RATE_IMPLAUSIBLE'
  | 'PROTOCOL_SHARE_UNAVAILABLE'
  | 'TVL_UNAVAILABLE'
  | 'BUDGET_DOMINATES_POOL'
  | 'POOL_AGE_UNAVAILABLE'
  | 'POOL_TOO_YOUNG'
  | 'POOL_TOO_NEW_FOR_ANY_VERDICT'
  | 'FIXED_COST_UNAVAILABLE';

export type LpBreakEvenBand = { low: number; point: number; high: number };

export type LpBreakEvenInputProvenance = {
  field: string;
  value: number | null;
  source: 'MEASURED' | 'DEFAULT' | 'MODELLED';
};

export type LpBreakEvenInput = {
  /** fees24hUsd / volume24hUsd. Measured, never modelled from pool config. */
  realisedFeeRate: number | null;
  feeRateBounds: { min: number; max: number } | null;
  /** Daily candles, newest last. Its median is the volume level. */
  dailyVolumeUsdSeries: readonly number[];
  /** Snapshot, used only to detect a burst. Never the level. */
  volume24hUsd: number | null;
  tvlUsd: number | null;
  budgetUsd: number;
  /** Fractions, so 1.85 means 185% annualised. */
  sigmaAnnual: { low: number; point: number; high: number } | null;
  protocolShare: number | null;
  inRangeShare: number;
  concentrationBand: { low: number; high: number };
  fixedCostUsd: number | null;
  refundableRentUsd: number | null;
  poolAgeHours: number | null;
  marginFactor?: number;
  /** Hourly candles behind sigmaAnnual. Drives the low-sample flag. */
  candleCount: number;
};

export type LpBreakEvenResult = {
  verdict: LpBreakEvenVerdict;
  marginFactor: number;
  feeAprEffective: LpBreakEvenBand | null;
  lvrAprRequired: LpBreakEvenBand | null;
  coverageRatio: LpBreakEvenBand | null;
  netEdgeApr: number | null;
  requiredDailyVolumeToTvl: number | null;
  observedDailyVolumeToTvl: number | null;
  requiredVolumeMultiple: number | null;
  maxSupportedAnnualVolPct: number | null;
  maxSupportedAnnualVolPctNoMargin: number | null;
  fixedCostUsd: number | null;
  lockedRefundableRentUsd: number | null;
  /** null renders as "never" -- deliberately not Infinity. */
  daysToRecoverFixedCosts: number | null;
  whatWouldHaveToBeTrue: string;
  inputs: LpBreakEvenInputProvenance[];
  dataQuality: LpBreakEvenDataQualityCode[];
  assumptions: string[];
  notForecast: true;
};

/** R-7 linear interpolation, matching the convention the spec pins. */
export function percentileR7(series: readonly number[], probability: number): number {
  if (series.length === 0) throw new Error('percentile of an empty series is undefined');
  const sorted = [...series].sort((left, right) => left - right);
  if (sorted.length === 1) return sorted[0] as number;
  const index = probability * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const low = sorted[lower] as number;
  const high = sorted[upper] as number;
  return low + (index - lower) * (high - low);
}

function provenanceFor(
  input: LpBreakEvenInput,
  resolvedProtocolShare: number,
  protocolShareMeasured: boolean,
  medianVolume: number | null,
  marginFactor: number,
): LpBreakEvenInputProvenance[] {
  const measured = (field: string, value: number | null): LpBreakEvenInputProvenance => ({
    field,
    value,
    source: value === null ? 'DEFAULT' : 'MEASURED',
  });
  const defaulted = (
    field: string,
    value: number,
    isDefault: boolean,
  ): LpBreakEvenInputProvenance => ({
    field,
    value,
    source: isDefault ? 'DEFAULT' : 'MEASURED',
  });
  return [
    measured('realisedFeeRate', input.realisedFeeRate),
    measured('dailyVolumeUsd.point', medianVolume),
    measured('volume24hUsd', input.volume24hUsd),
    measured('tvlUsd', input.tvlUsd),
    measured('budgetUsd', input.budgetUsd),
    measured('poolAgeHours', input.poolAgeHours),
    {
      field: 'protocolShare',
      value: resolvedProtocolShare,
      source: protocolShareMeasured ? 'MEASURED' : 'DEFAULT',
    },
    defaulted(
      'inRangeShare',
      input.inRangeShare,
      input.inRangeShare === LP_BREAK_EVEN_DEFAULT_IN_RANGE_SHARE,
    ),
    defaulted(
      'concentrationBand.low',
      input.concentrationBand.low,
      input.concentrationBand.low === LP_BREAK_EVEN_DEFAULT_CONCENTRATION_BAND.low,
    ),
    defaulted(
      'concentrationBand.high',
      input.concentrationBand.high,
      input.concentrationBand.high === LP_BREAK_EVEN_DEFAULT_CONCENTRATION_BAND.high,
    ),
    defaulted('marginFactor', marginFactor, marginFactor === LP_BREAK_EVEN_DEFAULT_MARGIN_FACTOR),
    { field: 'sigmaAnnual.low', value: input.sigmaAnnual?.low ?? null, source: 'MODELLED' },
    { field: 'sigmaAnnual.point', value: input.sigmaAnnual?.point ?? null, source: 'MODELLED' },
    { field: 'sigmaAnnual.high', value: input.sigmaAnnual?.high ?? null, source: 'MODELLED' },
    measured('fixedCostUsd', input.fixedCostUsd),
    measured('refundableRentUsd', input.refundableRentUsd),
  ];
}

const ASSUMPTIONS: string[] = [
  'Divergence loss is compared against a value-matched rebalanced basket, not against holding 100% of the token.',
  'Loss-versus-rebalancing is an upper bound: arbitrageurs only close mispricings that exceed the fee band.',
  'Fee income is measured from recent trading and is not assumed to persist.',
  'Volatility is estimated from a short recent window and is reported as a band, not a number.',
];

function shell(
  input: LpBreakEvenInput,
  marginFactor: number,
  verdict: LpBreakEvenVerdict,
  dataQuality: LpBreakEvenDataQualityCode[],
  whatWouldHaveToBeTrue: string,
  provenance: LpBreakEvenInputProvenance[],
): LpBreakEvenResult {
  return {
    verdict,
    marginFactor,
    feeAprEffective: null,
    lvrAprRequired: null,
    coverageRatio: null,
    netEdgeApr: null,
    requiredDailyVolumeToTvl: null,
    observedDailyVolumeToTvl: null,
    requiredVolumeMultiple: null,
    maxSupportedAnnualVolPct: null,
    maxSupportedAnnualVolPctNoMargin: null,
    fixedCostUsd: input.fixedCostUsd,
    lockedRefundableRentUsd: input.refundableRentUsd,
    daysToRecoverFixedCosts: null,
    whatWouldHaveToBeTrue,
    inputs: provenance,
    dataQuality,
    assumptions: [...ASSUMPTIONS],
    notForecast: true,
  };
}

export function evaluateLpBreakEven(input: LpBreakEvenInput): LpBreakEvenResult {
  const marginFactor = input.marginFactor ?? LP_BREAK_EVEN_DEFAULT_MARGIN_FACTOR;
  const dataQuality: LpBreakEvenDataQualityCode[] = [];

  const protocolShareMeasured = input.protocolShare !== null;
  const protocolShare = input.protocolShare ?? LP_BREAK_EVEN_ASSUMED_PROTOCOL_SHARE;
  if (!protocolShareMeasured) dataQuality.push('PROTOCOL_SHARE_UNAVAILABLE');
  if (input.fixedCostUsd === null) dataQuality.push('FIXED_COST_UNAVAILABLE');

  const medianVolume = input.dailyVolumeUsdSeries.length > 0
    ? percentileR7(input.dailyVolumeUsdSeries, 0.5)
    : null;
  const provenance = provenanceFor(
    input,
    protocolShare,
    protocolShareMeasured,
    medianVolume,
    marginFactor,
  );
  const stop = (
    verdict: LpBreakEvenVerdict,
    code: LpBreakEvenDataQualityCode,
    explanation: string,
  ): LpBreakEvenResult =>
    shell(input, marginFactor, verdict, [...dataQuality, code], explanation, provenance);

  // 1-9. Everything that stops the calculation, in order.
  if (input.tvlUsd === null || input.tvlUsd <= 0) {
    return stop('INSUFFICIENT_DATA', 'TVL_UNAVAILABLE', 'The pool would need reported liquidity before this can be judged.');
  }
  if (input.budgetUsd / input.tvlUsd >= BUDGET_DOMINANCE_SHARE) {
    return stop('INSUFFICIENT_DATA', 'BUDGET_DOMINATES_POOL', 'The position would be at least half the pool, so past trading says nothing about what it would earn.');
  }
  if (input.poolAgeHours === null) {
    return stop('INSUFFICIENT_DATA', 'POOL_AGE_UNAVAILABLE', 'The pool creation time would need to be known before this can be judged.');
  }
  if (input.poolAgeHours < MIN_POOL_AGE_HOURS) {
    return stop('INSUFFICIENT_DATA', 'POOL_TOO_NEW_FOR_ANY_VERDICT', 'The pool would need at least a day of trading before any verdict is meaningful.');
  }
  if (input.realisedFeeRate === null) {
    return stop('INSUFFICIENT_DATA', 'FEE_RATE_UNAVAILABLE', 'Measured fees and volume would both be needed to know what this pool actually charges.');
  }
  if (
    input.feeRateBounds !== null &&
    (input.realisedFeeRate < input.feeRateBounds.min || input.realisedFeeRate > input.feeRateBounds.max)
  ) {
    return stop('INSUFFICIENT_DATA', 'FEE_RATE_IMPLAUSIBLE', 'The measured fee rate is outside what this pool can charge, so the reported figures do not agree.');
  }
  if (medianVolume === null) {
    return stop('INSUFFICIENT_DATA', 'VOLUME_UNAVAILABLE', 'A week of daily volume would be needed to establish a level rather than a snapshot.');
  }
  if (medianVolume === 0) {
    return stop('DO_NOT_LP', 'VOLUME_ZERO', 'The pool would have to trade at all. On a typical day it does not.');
  }
  if (input.sigmaAnnual === null || input.candleCount < MIN_VOLATILITY_CANDLES) {
    return stop('INSUFFICIENT_DATA', 'VOLATILITY_UNAVAILABLE', 'Enough price history would be needed to estimate volatility.');
  }

  // Non-verdict-changing observations.
  if (input.volume24hUsd !== null && input.volume24hUsd > VOLUME_BURST_MULTIPLE * medianVolume) {
    dataQuality.push('VOLUME_BURST');
  }
  if (input.candleCount < LOW_SAMPLE_VOLATILITY_CANDLES) {
    dataQuality.push('VOLATILITY_LOW_SAMPLE');
  }
  const young = input.poolAgeHours < YOUNG_POOL_AGE_HOURS;
  if (young) dataQuality.push('POOL_TOO_YOUNG');

  const volume = {
    low: percentileR7(input.dailyVolumeUsdSeries, 0.25),
    point: medianVolume,
    high: percentileR7(input.dailyVolumeUsdSeries, 0.75),
  };
  const dilution = input.tvlUsd / (input.tvlUsd + input.budgetUsd);
  const haircut = input.inRangeShare * dilution * (1 - protocolShare);
  const grossApr = (level: number) =>
    (input.realisedFeeRate as number) * level * DAYS_PER_YEAR / (input.tvlUsd as number);

  const feeAprEffective: LpBreakEvenBand = {
    low: grossApr(volume.low) * haircut * input.concentrationBand.low,
    point: grossApr(volume.point) * haircut,
    high: grossApr(volume.high) * haircut * input.concentrationBand.high,
  };
  const lvrAprRequired: LpBreakEvenBand = {
    low: input.sigmaAnnual.low ** 2 / 8,
    point: input.sigmaAnnual.point ** 2 / 8,
    high: input.sigmaAnnual.high ** 2 / 8,
  };
  // Pessimistic coverage pairs the weakest fees with the harshest divergence.
  const coverageRatio: LpBreakEvenBand = {
    low: feeAprEffective.low / lvrAprRequired.high,
    point: feeAprEffective.point / lvrAprRequired.point,
    high: feeAprEffective.high / lvrAprRequired.low,
  };

  const netEdgeApr = feeAprEffective.point - lvrAprRequired.point;
  const sigmaDaily = input.sigmaAnnual.point / Math.sqrt(DAYS_PER_YEAR);
  const requiredDailyVolumeToTvl = sigmaDaily ** 2 / (8 * input.realisedFeeRate);
  const observedDailyVolumeToTvl = volume.point / input.tvlUsd;
  const requiredVolumeMultiple = feeAprEffective.point > 0
    ? (marginFactor * lvrAprRequired.point) / feeAprEffective.point
    : null;
  const maxSupportedAnnualVolPct = Math.sqrt(8 * feeAprEffective.point / marginFactor) * 100;
  const maxSupportedAnnualVolPctNoMargin = Math.sqrt(8 * feeAprEffective.point) * 100;
  const daysToRecoverFixedCosts = netEdgeApr > 0 && input.fixedCostUsd !== null
    ? input.fixedCostUsd / (input.budgetUsd * netEdgeApr / DAYS_PER_YEAR)
    : null;

  let verdict: LpBreakEvenVerdict;
  let whatWouldHaveToBeTrue: string;
  if (coverageRatio.high < 1) {
    verdict = 'DO_NOT_LP';
    whatWouldHaveToBeTrue = `Daily volume would have to be about ${
      (requiredVolumeMultiple ?? 0).toFixed(1)
    }x its current level, or volatility below ${
      maxSupportedAnnualVolPct.toFixed(0)
    }% a year, before fees covered divergence.`;
  } else if (coverageRatio.low >= marginFactor) {
    verdict = 'CLEARS_BREAK_EVEN';
    whatWouldHaveToBeTrue = `This holds while volatility stays under about ${
      maxSupportedAnnualVolPct.toFixed(0)
    }% a year and volume stays near its recent level.`;
  } else {
    verdict = 'MARGINAL';
    whatWouldHaveToBeTrue = `Fees cover divergence in the optimistic case but not the pessimistic one. Volume around ${
      (requiredVolumeMultiple ?? 0).toFixed(1)
    }x its current level would clear the margin.`;
  }
  // A young pool has too little history to support a confident yes.
  if (verdict === 'CLEARS_BREAK_EVEN' && young) {
    verdict = 'MARGINAL';
    whatWouldHaveToBeTrue = `The numbers clear the margin, but the pool is under a week old, so there is not enough history to rely on them yet.`;
  }

  return {
    verdict,
    marginFactor,
    feeAprEffective,
    lvrAprRequired,
    coverageRatio,
    netEdgeApr,
    requiredDailyVolumeToTvl,
    observedDailyVolumeToTvl,
    requiredVolumeMultiple,
    maxSupportedAnnualVolPct,
    maxSupportedAnnualVolPctNoMargin,
    fixedCostUsd: input.fixedCostUsd,
    lockedRefundableRentUsd: input.refundableRentUsd,
    daysToRecoverFixedCosts,
    whatWouldHaveToBeTrue,
    inputs: provenance,
    dataQuality,
    assumptions: [...ASSUMPTIONS],
    notForecast: true,
  };
}
