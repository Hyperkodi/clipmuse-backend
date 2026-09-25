/**
 * Service-owned, read-only additional-liquidity analysis.
 *
 * This is intentionally outside execution/: it discovers public pool data and
 * ranks reviewed recipes, but has no wallet, signer, transaction-builder, or
 * position-mutation dependency.
 */
import {
  MeteoraDlmmApiPoolSource,
  MeteoraSolPoolResolutionError,
  resolvePrimaryMeteoraSolPool,
  type MeteoraDlmmPoolSource,
  type PrimaryMeteoraSolPoolResolution,
} from '../pool/primaryMeteoraSolPool.js';
import { SOL_MINT } from '../poller/jupiter.js';
import {
  fetchPoolOhlcv,
  fetchPoolOhlcvRange,
  type OhlcvCandle,
} from '../poller/meteoraApi.js';
import {
  LP_BREAK_EVEN_DEFAULT_CONCENTRATION_BAND,
  LP_BREAK_EVEN_DEFAULT_IN_RANGE_SHARE,
  evaluateLpBreakEven,
  type LpBreakEvenResult,
} from '../strategy/lpBreakEven.js';
import { rogersSatchellAnnualVolatility } from '../strategy/realisedVolatility.js';
import type {
  TokenSafetyRefusalCategory,
  TokenSafetyResult,
} from '../tokenSafety/index.js';
import {
  recommendAddLiquidity,
  type AddLiquidityRiskFlag,
} from '../strategy/addLiquidityRecommendation.js';
import { ServiceError } from './errors.js';
import type {
  AdditionalLiquidityAnalysisReport,
  AdditionalLiquidityAnalysisRequest,
  AdditionalLiquidityTokenSafety,
} from './types.js';

export type AdditionalLiquidityMarketSignals = {
  priceChange1hPct: number | null;
  priceChange24hPct: number | null;
  realizedVolatility24hPct: number | null;
};

/** Both legs of the resolved pair, screened independently. */
export type TokenSafetyPairResult = {
  projectToken: TokenSafetyResult;
  quoteToken: TokenSafetyResult;
  allowed: boolean;
  blockedButOverridable: boolean;
  primaryCategory: TokenSafetyRefusalCategory | null;
};

export type AdditionalLiquidityAnalysisDependencies = {
  /** Injectable only to keep the service orchestration testable without HTTP. */
  poolSource?: MeteoraDlmmPoolSource;
  fetchOhlcv?: typeof fetchPoolOhlcv;
  /** Wider history for the break-even estimate. Separate from fetchOhlcv so
   * widening the volatility window cannot redefine the 24-hour price signals. */
  fetchOhlcvRange?: typeof fetchPoolOhlcvRange;
  now?: () => number;
  /**
   * Screens the resolved pair rather than a bare mint, so widening pool
   * resolution beyond SOL pairs cannot silently leave a leg unscreened.
   * Omitted means no screen is configured for this deployment.
   */
  screenPool?: (input: {
    projectMint: string;
    quoteMint: string;
    projectTokenSide: 'X' | 'Y';
  }) => Promise<TokenSafetyPairResult>;
};

function finite(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function positive(value: number | null | undefined): value is number {
  return finite(value) && value > 0;
}

function percentageChange(start: number, end: number): number | null {
  if (!positive(start) || !positive(end)) return null;
  return (end / start - 1) * 100;
}

/**
 * Derive only descriptive market signals from valid hourly candles. This does
 * not predict returns or build a range; unavailable/corrupt observations stay
 * null so the pure scorer can lower its confidence rather than invent data.
 */
export function deriveAdditionalLiquidityMarketSignals(
  candles: readonly Pick<OhlcvCandle, 'close'>[],
): AdditionalLiquidityMarketSignals {
  const closes = candles
    .map((candle) => candle.close)
    .filter((close): close is number => positive(close));
  if (closes.length < 2) {
    return {
      priceChange1hPct: null,
      priceChange24hPct: null,
      realizedVolatility24hPct: null,
    };
  }

  const first = closes[0]!;
  const last = closes.at(-1)!;
  const prior = closes.at(-2)!;
  const logReturns: number[] = [];
  for (let index = 1; index < closes.length; index += 1) {
    const previous = closes[index - 1]!;
    const current = closes[index]!;
    const logReturn = Math.log(current / previous);
    if (Number.isFinite(logReturn)) logReturns.push(logReturn);
  }
  // Square-root realized movement across the retrieved (up to 24h) window.
  // It is deliberately not annualized: a person needs the recent pool move,
  // not a volatility forecast with a false precision label.
  const realizedVolatility24hPct = logReturns.length > 0
    ? Math.sqrt(logReturns.reduce((sum, value) => sum + value * value, 0)) * 100
    : null;

  return {
    priceChange1hPct: percentageChange(prior, last),
    priceChange24hPct: percentageChange(first, last),
    realizedVolatility24hPct,
  };
}

function baseFeeBps(baseFeePct: number | null): number | null {
  if (!finite(baseFeePct) || baseFeePct < 0) return null;
  const value = Math.round(baseFeePct * 100);
  return value <= 10_000 ? value : null;
}

function ageHours(createdAtMs: number | null, nowMs: number): number | null {
  if (!finite(createdAtMs) || createdAtMs < 0 || !finite(nowMs) || createdAtMs > nowMs) {
    return null;
  }
  return (nowMs - createdAtMs) / 3_600_000;
}

function selectCloseCandidate(error: MeteoraSolPoolResolutionError): PrimaryMeteoraSolPoolResolution | null {
  const selected = error.candidates[0];
  if (!selected) return null;
  const runnerUp = error.candidates[1];
  const closeScore = runnerUp
    ? ` The next candidate was only ${(selected.selectionScore - runnerUp.selectionScore).toFixed(1)} points behind.`
    : '';
  return {
    tokenMint: error.tokenMint,
    selected,
    candidateCount: error.candidates.length,
    selectionReason:
      `Several active supported SOL pools were close, so the analyzer automatically selected the highest-ranked pool ` +
      `by liquidity, 24-hour volume, and fees.${closeScore}`,
    candidates: error.candidates,
    rejected: error.rejected,
  };
}

async function resolvePool(
  tokenMint: string,
  source: MeteoraDlmmPoolSource,
): Promise<{ resolution: PrimaryMeteoraSolPoolResolution; closeCandidates: boolean }> {
  try {
    return {
      resolution: await resolvePrimaryMeteoraSolPool(tokenMint, source),
      closeCandidates: false,
    };
  } catch (error) {
    if (!(error instanceof MeteoraSolPoolResolutionError)) {
      throw new ServiceError(
        'POOL_UNREACHABLE',
        "I couldn't retrieve Meteora pool data right now. Please try the token again in a moment.",
      );
    }

    switch (error.code) {
      case 'INVALID_TOKEN_MINT':
        throw new ServiceError('TOKEN_NOT_FOUND', "That doesn't look like a token mint I can analyze - check the address.");
      case 'UNSUPPORTED_TOKEN_MINT':
      case 'NO_ELIGIBLE_METEORA_SOL_POOL':
        throw new ServiceError(
          'NO_SUPPORTED_POOL',
          "I couldn't find an active supported SOL liquidity pool for that token yet.",
        );
      case 'AMBIGUOUS_METEORA_SOL_POOL': {
        const resolution = selectCloseCandidate(error);
        if (resolution) return { resolution, closeCandidates: true };
        throw new ServiceError(
          'NO_SUPPORTED_POOL',
          "I couldn't find an active supported SOL liquidity pool for that token yet.",
        );
      }
    }
  }
}

function validateRequest(input: AdditionalLiquidityAnalysisRequest): void {
  if (!input.tokenMint.trim()) {
    throw new ServiceError('TOKEN_NOT_FOUND', "That doesn't look like a token mint I can analyze - check the address.");
  }
  if (!finite(input.budgetUsd) || input.budgetUsd <= 0) {
    throw new ServiceError('INVALID_INPUT', 'Send a positive USD amount to analyze.');
  }
}

/**
 * Discover the primary compatible SOL pool and rank the fixed add-on recipes.
 * There is deliberately no execution path from this function.
 */
export async function analyzeAdditionalLiquidity(
  input: AdditionalLiquidityAnalysisRequest,
  dependencies: AdditionalLiquidityAnalysisDependencies = {},
): Promise<AdditionalLiquidityAnalysisReport> {
  validateRequest(input);
  const source = dependencies.poolSource ?? new MeteoraDlmmApiPoolSource();
  const nowMs = (dependencies.now ?? Date.now)();
  const { resolution, closeCandidates } = await resolvePool(input.tokenMint, source);
  const selected = resolution.selected;
  const fetchOhlcv = dependencies.fetchOhlcv ?? fetchPoolOhlcv;
  const endTimeSec = Math.floor(nowMs / 1_000);
  const startTimeSec = endTimeSec - 26 * 3_600;

  // Candle history enriches the recommendation but is never a reason to hide
  // an otherwise valid pool. Failed/incomplete history is shown as a limit.
  const candles = await fetchOhlcv(selected.poolAddress, '1h', startTimeSec, endTimeSec)
    .catch((): OhlcvCandle[] => []);
  const marketSignals = deriveAdditionalLiquidityMarketSignals(candles);

  // Break-even needs a wider window than the price signals: a week of hourly
  // candles for volatility, and daily candles so the volume LEVEL comes from a
  // median rather than a single day that may have caught a burst.
  const fetchRange = dependencies.fetchOhlcvRange ?? fetchPoolOhlcvRange;
  const [volatilityCandles, dailyCandles] = await Promise.all([
    fetchRange(selected.poolAddress, '1h', endTimeSec - 168 * 3_600, endTimeSec)
      .catch((): OhlcvCandle[] => []),
    fetchRange(selected.poolAddress, '24h', endTimeSec - 7 * 86_400, endTimeSec)
      .catch((): OhlcvCandle[] => []),
  ]);
  const sigma = rogersSatchellAnnualVolatility(volatilityCandles);
  const feesUsd = selected.metrics.fees24hUsd;
  const volumeUsd = selected.metrics.volume24hUsd;
  const breakEven: LpBreakEvenResult = evaluateLpBreakEven({
    realisedFeeRate: finite(feesUsd) && positive(volumeUsd) ? feesUsd / volumeUsd : null,
    feeRateBounds: { min: 0, max: 0.1 },
    dailyVolumeUsdSeries: dailyCandles
      .map((candle) => candle.volume)
      .filter((volume): volume is number => finite(volume) && volume >= 0),
    volume24hUsd: finite(volumeUsd) ? volumeUsd : null,
    tvlUsd: finite(selected.metrics.tvlUsd) ? selected.metrics.tvlUsd : null,
    budgetUsd: input.budgetUsd,
    sigmaAnnual: sigma === null
      ? null
      : { low: sigma.low, point: sigma.point, high: sigma.high },
    // Not exposed by the public pool feed; the calculator assumes and says so.
    protocolShare: null,
    inRangeShare: LP_BREAK_EVEN_DEFAULT_IN_RANGE_SHARE,
    concentrationBand: { ...LP_BREAK_EVEN_DEFAULT_CONCENTRATION_BAND },
    fixedCostUsd: null,
    refundableRentUsd: null,
    poolAgeHours: ageHours(selected.metrics.createdAtMs, nowMs),
    candleCount: sigma?.usableCandleCount ?? 0,
  });
  // A failed screen is a blocker, never a warning: an RPC hiccup must not
  // downgrade an unchecked token to advisory text.
  const riskFlags: AddLiquidityRiskFlag[] = [];
  let tokenSafety: AdditionalLiquidityTokenSafety | null = null;
  if (dependencies.screenPool === undefined) {
    riskFlags.push('TOKEN_SAFETY_UNVERIFIED');
  } else {
    try {
      const screened = await dependencies.screenPool({
        projectMint: resolution.tokenMint,
        quoteMint: SOL_MINT,
        projectTokenSide: selected.projectTokenSide,
      });
      tokenSafety = {
        observedAtSlot: screened.projectToken.observedAtSlot,
        projectToken: screened.projectToken,
        quoteToken: screened.quoteToken,
      };
      if (!screened.allowed) {
        if (screened.blockedButOverridable) {
          riskFlags.push('TOKEN_SAFETY_OVERRIDABLE');
        } else {
          if (
            screened.primaryCategory === 'MINT_UNREADABLE' ||
            screened.primaryCategory === 'TOKEN_TYPE_UNSUPPORTED'
          ) {
            riskFlags.push('TOKEN_SAFETY_UNSUPPORTED');
          }
          riskFlags.push('TOKEN_SAFETY_BLOCKED');
        }
      }
    } catch {
      riskFlags.push('TOKEN_SAFETY_SCREEN_FAILED');
    }
  }
  if (breakEven.verdict === 'DO_NOT_LP') riskFlags.push('BREAK_EVEN_NOT_MET');
  if (closeCandidates) riskFlags.push('CONCENTRATED_LIQUIDITY');

  const analysis = recommendAddLiquidity({
    pool: {
      tokenMint: resolution.tokenMint,
      poolAddress: selected.poolAddress,
      poolLabel: selected.poolName,
      isSupported: true,
      currentPrice: selected.metrics.currentPrice,
      tvlUsd: selected.metrics.tvlUsd,
      volume24hUsd: selected.metrics.volume24hUsd,
      fees24hUsd: selected.metrics.fees24hUsd,
      // Public list data cannot safely expose executable one-percent depth;
      // null is more honest than reverse-engineering it from TVL.
      depth1PctUsd: null,
      binStepBps: selected.metrics.binStepBps,
      feeBps: baseFeeBps(selected.metrics.baseFeePct),
      poolAgeHours: ageHours(selected.metrics.createdAtMs, nowMs),
      ...marketSignals,
      riskFlags,
    },
    budgetUsd: input.budgetUsd,
    objective: input.objective,
  });

  const limitations = [
    'One-percent executable depth is not available from the public pool feed, so depth is not estimated from TVL.',
  ];
  if (tokenSafety === null) {
    limitations.push('This preview does not yet perform a full token-safety screen; review the token before any future deposit.');
  }
  if (candles.length < 2) {
    limitations.push('Recent hourly price history was unavailable, so the volatility and price-trend signals are limited.');
  }
  if (closeCandidates) {
    limitations.push('More than one similarly active pool was found; the highest-ranked supported SOL pool was selected automatically.');
  }

  return {
    status: 'READ_ONLY',
    tokenMint: resolution.tokenMint,
    budgetUsd: input.budgetUsd,
    pool: {
      poolAddress: selected.poolAddress,
      poolName: selected.poolName,
      projectTokenSide: selected.projectTokenSide,
      candidateCount: resolution.candidateCount,
      selectedBecause: resolution.selectionReason,
      automaticallySelectedFromCloseCandidates: closeCandidates,
      tvlUsd: selected.metrics.tvlUsd,
      volume24hUsd: selected.metrics.volume24hUsd,
      fees24hUsd: selected.metrics.fees24hUsd,
      binStepBps: selected.metrics.binStepBps,
      baseFeeBps: baseFeeBps(selected.metrics.baseFeePct),
      poolAgeHours: ageHours(selected.metrics.createdAtMs, nowMs),
    },
    analysis,
    tokenSafety,
    breakEven,
    limitations,
  };
}
