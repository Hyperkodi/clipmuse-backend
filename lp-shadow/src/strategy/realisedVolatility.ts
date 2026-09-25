/**
 * Rogers-Satchell realised volatility from OHLC candles.
 *
 * Rogers-Satchell rather than close-to-close because it uses the whole
 * intra-period range and is drift-independent: a token that grinds steadily in
 * one direction is not thereby volatile, and a close-to-close estimator says
 * it is. For a break-even decision that distinction matters, since the thing
 * being priced is how far price wanders away from where liquidity sits.
 *
 * The result is a BAND, never a single number. It is estimated from at most a
 * week of candles, so the sampling error is large and material -- reporting a
 * point estimate alone would imply precision that is not there. The band comes
 * from the chi-squared standard error of a variance estimate, which is why it
 * is asymmetric: variance is bounded below by zero and unbounded above.
 *
 * Deliberately NOT sourced from src/signals/vol.ts, whose EWMA needs twenty
 * polled samples and is therefore cold for exactly the case that matters -- a
 * token the bot has never seen before.
 */

/** 95% two-sided normal quantile, used for the chi-squared variance band. */
export const VOLATILITY_BAND_Z = 1.96;
const HOURS_PER_YEAR = 8760;
const MIN_CANDLES = 2;
const WINSORISE_PERCENTILE = 0.95;
/** Floors the lower band so a tiny sample cannot collapse it to zero. */
const MIN_VARIANCE_RATIO = 0.25;

export type OhlcBar = {
  open: number;
  high: number;
  low: number;
  close: number;
};

export type RealisedVolatilityBand = {
  low: number;
  point: number;
  high: number;
  usableCandleCount: number;
};

function usable(bar: OhlcBar): boolean {
  return [bar.open, bar.high, bar.low, bar.close].every(
    (value) => typeof value === 'number' && Number.isFinite(value) && value > 0,
  );
}

/** R-7 percentile, matching the convention used across the break-even chain. */
function percentile(sorted: readonly number[], probability: number): number {
  if (sorted.length === 1) return sorted[0] as number;
  const index = probability * (sorted.length - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const low = sorted[lower] as number;
  const high = sorted[upper] as number;
  return low + (index - lower) * (high - low);
}

export function rogersSatchellAnnualVolatility(
  candles: readonly OhlcBar[],
): RealisedVolatilityBand | null {
  const bars = candles.filter(usable);
  if (bars.length < MIN_CANDLES) return null;

  const estimates = bars.map((bar) => {
    const highClose = Math.log(bar.high / bar.close);
    const highOpen = Math.log(bar.high / bar.open);
    const lowClose = Math.log(bar.low / bar.close);
    const lowOpen = Math.log(bar.low / bar.open);
    return highClose * highOpen + lowClose * lowOpen;
  }).map((value) => (Number.isFinite(value) && value > 0 ? value : 0));

  // Cap the tail: one violent candle should raise the estimate, not define it.
  const sorted = [...estimates].sort((left, right) => left - right);
  const cap = percentile(sorted, WINSORISE_PERCENTILE);
  const meanVariance = estimates.reduce((total, value) => total + Math.min(value, cap), 0) /
    estimates.length;

  const point = Math.sqrt(meanVariance * HOURS_PER_YEAR);
  const relative = VOLATILITY_BAND_Z * Math.sqrt(2 / bars.length);
  return {
    low: point * Math.sqrt(Math.max(MIN_VARIANCE_RATIO, 1 - relative)),
    point,
    high: point * Math.sqrt(1 + relative),
    usableCandleCount: bars.length,
  };
}
