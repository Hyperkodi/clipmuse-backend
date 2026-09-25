import type { DistributionShape, InventoryPolicy } from '../types.js';

/**
 * The user-facing reasons for adding a new position.  These are intentionally
 * limited to a small, reviewed set; the scorer ranks these recipes but never
 * invents a live range or strategy.
 */
export const ADD_LIQUIDITY_OBJECTIVES = Object.freeze([
  'BALANCED',
  'DURABILITY',
  'MARKET_DEPTH',
  'FEE_CAPTURE',
] as const);

export type AddLiquidityObjective = (typeof ADD_LIQUIDITY_OBJECTIVES)[number];

export const ADD_LIQUIDITY_STRATEGY_IDS = Object.freeze([
  'BROAD_SPOT',
  'CORE_PLUS_DEPTH',
  'CURVE_DEPTH',
] as const);

export type AddLiquidityStrategyId = (typeof ADD_LIQUIDITY_STRATEGY_IDS)[number];

/**
 * Facts supplied by the token/pool resolver.  Unknown public-market facts are
 * represented as null rather than guessed.  This module deliberately does no
 * network I/O, address lookup, transaction construction, or signing.
 */
export type AddLiquidityPoolScan = {
  tokenMint: string;
  poolAddress: string;
  poolLabel?: string | null;
  isSupported: boolean;
  /** Current pool quote price for the project token; used as a reliability check. */
  currentPrice: number | null;
  tvlUsd: number | null;
  volume24hUsd: number | null;
  fees24hUsd?: number | null;
  depth1PctUsd?: number | null;
  binStepBps: number | null;
  feeBps: number | null;
  poolAgeHours?: number | null;
  priceChange1hPct?: number | null;
  priceChange24hPct?: number | null;
  realizedVolatility24hPct?: number | null;
  /** Resolver or token-screening flags; shown as warnings unless a blocker. */
  riskFlags?: readonly AddLiquidityRiskFlag[];
};

export type AddLiquidityRiskFlag =
  | 'UNSUPPORTED_POOL'
  | 'TOKEN_SAFETY_BLOCKED'
  /** The screen ran and refused, but every refusal is one an operator may accept. */
  | 'TOKEN_SAFETY_OVERRIDABLE'
  /** This build could not read the token. A limitation on our side, not a verdict. */
  | 'TOKEN_SAFETY_UNSUPPORTED'
  /** The screen could not complete, so the token is unchecked. Never advisory. */
  | 'TOKEN_SAFETY_SCREEN_FAILED'
  | 'TOKEN_SAFETY_UNVERIFIED'
  | 'BREAK_EVEN_NOT_MET'
  | 'STALE_MARKET'
  | 'EXTREME_VOLATILITY'
  | 'LOW_LIQUIDITY'
  | 'CONCENTRATED_LIQUIDITY';

export type AddLiquidityRecommendationInput = {
  pool: AddLiquidityPoolScan;
  /** Total market value of token + quote intended for the new position(s). */
  budgetUsd: number;
  objective?: AddLiquidityObjective;
};

export type AddLiquidityRiskLevel = 'LOW' | 'MODERATE' | 'HIGH';
export type AddLiquidityRecommendationStatus =
  | 'READY_FOR_REVIEW'
  | 'REVIEW_REQUIRED'
  | 'NOT_RECOMMENDED';

export type AddLiquidityRisk = {
  severity: 'INFO' | 'WARNING' | 'BLOCKER';
  code: string;
  message: string;
};

export type AddLiquidityMarketSummary = {
  activity: 'UNKNOWN' | 'LOW' | 'MODERATE' | 'HIGH';
  volatility: 'UNKNOWN' | 'LOW' | 'MODERATE' | 'HIGH';
  trend: 'UNKNOWN' | 'DECLINING' | 'NEUTRAL' | 'RALLYING';
  openingDepth: 'UNKNOWN' | 'THIN' | 'ADEQUATE' | 'DEEP';
  poolMaturity: 'UNKNOWN' | 'NEW' | 'EARLY' | 'ESTABLISHED';
  analysisConfidence: 'LOW' | 'MEDIUM' | 'HIGH';
  volumeToTvl24h: number | null;
  budgetToTvl: number | null;
};

export type AddLiquidityPositionAllocation = {
  label: string;
  shareBps: number;
  notionalUsd: number;
  targetTokenValueUsd: number;
  targetQuoteValueUsd: number;
  distributionShape: DistributionShape;
  totalBins: number;
  inventoryPolicy: InventoryPolicy;
};

export type AddLiquidityStrategyRecommendation = {
  id: AddLiquidityStrategyId;
  rank: number;
  /** Relative fit only; it is not a return forecast or probability. */
  fitScore: number;
  name: string;
  summary: string;
  tradeoff: string;
  rationale: string[];
  riskLevel: AddLiquidityRiskLevel;
  allocations: AddLiquidityPositionAllocation[];
  /** Every candidate opens separate positions and leaves older LP untouched. */
  positionPolicy: {
    createsSeparatePositions: true;
    touchesExistingPositions: false;
    automaticWithdrawal: false;
    automaticRebalance: false;
    requiresExplicitConfirmation: true;
  };
};

export type AddLiquidityRecommendation = {
  status: AddLiquidityRecommendationStatus;
  tokenMint: string;
  poolAddress: string;
  poolLabel: string | null;
  objective: AddLiquidityObjective;
  budgetUsd: number;
  market: AddLiquidityMarketSummary;
  risks: AddLiquidityRisk[];
  recommendations: AddLiquidityStrategyRecommendation[];
  /** A service must still obtain an explicit user confirmation before any add. */
  executionPolicy: AddLiquidityStrategyRecommendation['positionPolicy'];
};

type StrategyDefinition = {
  id: AddLiquidityStrategyId;
  name: string;
  summary: string;
  tradeoff: string;
  allocations: ReadonlyArray<{
    label: string;
    shareBps: number;
    distributionShape: DistributionShape;
    totalBins: number;
    inventoryPolicy: InventoryPolicy;
  }>;
  objectiveScores: Readonly<Record<AddLiquidityObjective, number>>;
};

const BALANCED_INVENTORY: InventoryPolicy = Object.freeze({
  deployedBaseShare: 0.5,
  deployedQuoteShare: 0.5,
});

const STRATEGY_DEFINITIONS: Readonly<Record<AddLiquidityStrategyId, StrategyDefinition>> =
  Object.freeze({
    BROAD_SPOT: Object.freeze({
      id: 'BROAD_SPOT',
      name: 'Conservative broad core',
      summary: 'One broad, balanced Spot position designed to stay active through more price movement.',
      tradeoff: 'It offers less near-price depth and lower fee concentration than the tighter options.',
      allocations: Object.freeze([Object.freeze({
        label: 'Broad Spot core',
        shareBps: 10_000,
        distributionShape: 'SPOT' as const,
        totalBins: 69,
        inventoryPolicy: BALANCED_INVENTORY,
      })]),
      objectiveScores: Object.freeze({
        BALANCED: 70,
        DURABILITY: 100,
        MARKET_DEPTH: 45,
        FEE_CAPTURE: 45,
      }),
    }),
    CORE_PLUS_DEPTH: Object.freeze({
      id: 'CORE_PLUS_DEPTH',
      name: 'Balanced core + depth sleeve',
      summary: 'An 80% broad Spot core plus a 20% narrow Curve sleeve near the current price.',
      tradeoff: 'The Curve sleeve can leave range quickly, and the two positions cost more to open and manage.',
      allocations: Object.freeze([
        Object.freeze({
          label: 'Broad Spot core',
          shareBps: 8_000,
          distributionShape: 'SPOT' as const,
          totalBins: 69,
          inventoryPolicy: BALANCED_INVENTORY,
        }),
        Object.freeze({
          label: 'Near-price Curve sleeve',
          shareBps: 2_000,
          distributionShape: 'CURVE' as const,
          totalBins: 15,
          inventoryPolicy: BALANCED_INVENTORY,
        }),
      ]),
      objectiveScores: Object.freeze({
        BALANCED: 100,
        DURABILITY: 75,
        MARKET_DEPTH: 85,
        FEE_CAPTURE: 70,
      }),
    }),
    CURVE_DEPTH: Object.freeze({
      id: 'CURVE_DEPTH',
      name: 'Depth-focused Curve position',
      summary: 'One concentrated Curve position for maximum near-price depth and fee capture.',
      tradeoff: 'It has the highest range-exit and inventory-conversion risk, so it is not the default.',
      allocations: Object.freeze([Object.freeze({
        label: 'Near-price Curve position',
        shareBps: 10_000,
        distributionShape: 'CURVE' as const,
        totalBins: 15,
        inventoryPolicy: BALANCED_INVENTORY,
      })]),
      objectiveScores: Object.freeze({
        BALANCED: 60,
        DURABILITY: 25,
        MARKET_DEPTH: 100,
        FEE_CAPTURE: 100,
      }),
    }),
  });

const SEPARATE_POSITION_POLICY = Object.freeze({
  createsSeparatePositions: true as const,
  touchesExistingPositions: false as const,
  automaticWithdrawal: false as const,
  automaticRebalance: false as const,
  requiresExplicitConfirmation: true as const,
});

function finite(value: number, label: string): void {
  if (!Number.isFinite(value)) throw new Error(`${label} must be finite`);
}

function optionalNonNegative(value: number | null | undefined, label: string): void {
  if (value === null || value === undefined) return;
  finite(value, label);
  if (value < 0) throw new Error(`${label} must be non-negative when supplied`);
}

function optionalFinite(value: number | null | undefined, label: string): void {
  if (value === null || value === undefined) return;
  finite(value, label);
}

function validateInput(input: AddLiquidityRecommendationInput): void {
  if (!input.pool.tokenMint.trim()) throw new Error('token mint is required');
  if (!input.pool.poolAddress.trim()) throw new Error('pool address is required');
  finite(input.budgetUsd, 'budget');
  if (input.budgetUsd <= 0) throw new Error('budget must be positive');
  if (input.pool.currentPrice !== null && input.pool.currentPrice <= 0) {
    throw new Error('price must be positive when supplied');
  }
  optionalNonNegative(input.pool.tvlUsd, 'pool TVL');
  optionalNonNegative(input.pool.volume24hUsd, '24h volume');
  optionalNonNegative(input.pool.fees24hUsd, '24h fees');
  optionalNonNegative(input.pool.depth1PctUsd, 'one-percent depth');
  optionalNonNegative(input.pool.poolAgeHours, 'pool age');
  optionalFinite(input.pool.priceChange1hPct, 'one-hour price change');
  optionalFinite(input.pool.priceChange24hPct, '24-hour price change');
  optionalNonNegative(input.pool.realizedVolatility24hPct, 'realized volatility');
  if (input.pool.binStepBps !== null &&
    (!Number.isInteger(input.pool.binStepBps) || input.pool.binStepBps <= 0)) {
    throw new Error('bin step must be a positive integer when supplied');
  }
  if (input.pool.feeBps !== null &&
    (!Number.isInteger(input.pool.feeBps) || input.pool.feeBps < 0 || input.pool.feeBps > 10_000)) {
    throw new Error('fee must be an integer from 0 to 10,000 basis points when supplied');
  }
  if (input.objective && !ADD_LIQUIDITY_OBJECTIVES.includes(input.objective)) {
    throw new Error('objective must be BALANCED, DURABILITY, MARKET_DEPTH, or FEE_CAPTURE');
  }
}

function activityFromRatio(ratio: number | null): AddLiquidityMarketSummary['activity'] {
  if (ratio === null) return 'UNKNOWN';
  if (ratio < 0.05) return 'LOW';
  if (ratio < 0.35) return 'MODERATE';
  return 'HIGH';
}

function volatilityFromScan(scan: AddLiquidityPoolScan): AddLiquidityMarketSummary['volatility'] {
  const movement = Math.max(
    Math.abs(scan.priceChange1hPct ?? 0) * 2,
    Math.abs(scan.priceChange24hPct ?? 0),
    scan.realizedVolatility24hPct ?? 0,
  );
  const hasData = scan.priceChange1hPct !== null && scan.priceChange1hPct !== undefined ||
    scan.priceChange24hPct !== null && scan.priceChange24hPct !== undefined ||
    scan.realizedVolatility24hPct !== null && scan.realizedVolatility24hPct !== undefined;
  if (!hasData) return 'UNKNOWN';
  if (movement < 8) return 'LOW';
  if (movement < 25) return 'MODERATE';
  return 'HIGH';
}

function trendFromScan(scan: AddLiquidityPoolScan): AddLiquidityMarketSummary['trend'] {
  const change = scan.priceChange24hPct;
  if (change === null || change === undefined) return 'UNKNOWN';
  if (change <= -12) return 'DECLINING';
  if (change >= 12) return 'RALLYING';
  return 'NEUTRAL';
}

function depthFromScan(
  depth1PctUsd: number | null | undefined,
  budgetUsd: number,
): AddLiquidityMarketSummary['openingDepth'] {
  if (depth1PctUsd === null || depth1PctUsd === undefined) return 'UNKNOWN';
  if (depth1PctUsd < budgetUsd * 0.25) return 'THIN';
  if (depth1PctUsd < budgetUsd) return 'ADEQUATE';
  return 'DEEP';
}

function maturityFromScan(poolAgeHours: number | null | undefined): AddLiquidityMarketSummary['poolMaturity'] {
  if (poolAgeHours === null || poolAgeHours === undefined) return 'UNKNOWN';
  if (poolAgeHours < 24) return 'NEW';
  if (poolAgeHours < 24 * 7) return 'EARLY';
  return 'ESTABLISHED';
}

function confidenceFromScan(scan: AddLiquidityPoolScan): AddLiquidityMarketSummary['analysisConfidence'] {
  const known = [
    scan.currentPrice,
    scan.tvlUsd,
    scan.volume24hUsd,
    scan.depth1PctUsd,
    scan.poolAgeHours,
    scan.priceChange24hPct ?? scan.realizedVolatility24hPct,
  ].filter((value) => value !== null && value !== undefined).length;
  if (known >= 5) return 'HIGH';
  if (known >= 3) return 'MEDIUM';
  return 'LOW';
}

function marketSummary(scan: AddLiquidityPoolScan, budgetUsd: number): AddLiquidityMarketSummary {
  const volumeToTvl24h = scan.volume24hUsd !== null && scan.volume24hUsd !== undefined &&
    scan.tvlUsd !== null && scan.tvlUsd !== undefined && scan.tvlUsd > 0
    ? scan.volume24hUsd / scan.tvlUsd
    : null;
  return {
    activity: activityFromRatio(volumeToTvl24h),
    volatility: volatilityFromScan(scan),
    trend: trendFromScan(scan),
    openingDepth: depthFromScan(scan.depth1PctUsd, budgetUsd),
    poolMaturity: maturityFromScan(scan.poolAgeHours),
    analysisConfidence: confidenceFromScan(scan),
    volumeToTvl24h,
    budgetToTvl: scan.tvlUsd !== null && scan.tvlUsd !== undefined && scan.tvlUsd > 0
      ? budgetUsd / scan.tvlUsd
      : null,
  };
}

function flagRisks(scan: AddLiquidityPoolScan, market: AddLiquidityMarketSummary): AddLiquidityRisk[] {
  const flags = new Set(scan.riskFlags ?? []);
  const risks: AddLiquidityRisk[] = [];
  const add = (severity: AddLiquidityRisk['severity'], code: string, message: string): void => {
    if (!risks.some((risk) => risk.code === code)) risks.push({ severity, code, message });
  };

  if (!scan.isSupported || flags.has('UNSUPPORTED_POOL')) {
    add('BLOCKER', 'UNSUPPORTED_POOL', 'This pool is not a supported DLMM pool for the add-liquidity flow.');
  }
  if (scan.currentPrice === null || scan.currentPrice === undefined) {
    add('BLOCKER', 'MISSING_PRICE', 'No reliable current token price is available, so the deposit cannot be sized safely.');
  }
  if (scan.binStepBps === null || scan.binStepBps === undefined) {
    add('BLOCKER', 'MISSING_BIN_STEP', 'The pool bin step is unavailable, so a range cannot be reviewed safely.');
  }
  if (flags.has('TOKEN_SAFETY_BLOCKED')) {
    add('BLOCKER', 'TOKEN_SAFETY_BLOCKED', 'The token-safety screen refused this token.');
  }
  if (flags.has('TOKEN_SAFETY_SCREEN_FAILED')) {
    add('BLOCKER', 'TOKEN_SAFETY_SCREEN_FAILED', 'The token-safety screen could not complete, so this token has not been checked.');
  }
  if (flags.has('TOKEN_SAFETY_OVERRIDABLE')) {
    add('BLOCKER', 'TOKEN_SAFETY_OVERRIDABLE', 'The token-safety screen found risks you can review and accept before any deposit.');
  }
  if (flags.has('BREAK_EVEN_NOT_MET')) {
    add('BLOCKER', 'BREAK_EVEN_NOT_MET', "At this pool's fee income and this token's volatility, the position does not clear its break-even threshold.");
  }
  if (flags.has('STALE_MARKET')) {
    add('BLOCKER', 'STALE_MARKET', 'The market data is stale; refresh the token scan before considering a deposit.');
  }
  if (flags.has('TOKEN_SAFETY_UNVERIFIED')) {
    add('WARNING', 'TOKEN_SAFETY_UNVERIFIED', 'No on-chain token-safety screen is configured for this deployment; review the token before depositing.');
  }
  if (flags.has('TOKEN_SAFETY_UNSUPPORTED')) {
    add('WARNING', 'TOKEN_SAFETY_UNSUPPORTED', "This build can't fully evaluate this token's extensions; that is not a judgement about the token.");
  }
  if (flags.has('EXTREME_VOLATILITY') || market.volatility === 'HIGH') {
    add('WARNING', 'HIGH_VOLATILITY', 'Recent price movement is high; narrow positions may leave range quickly.');
  }
  if (flags.has('LOW_LIQUIDITY') || market.openingDepth === 'THIN') {
    add('WARNING', 'THIN_DEPTH', 'Existing one-percent depth is small relative to this proposed addition.');
  }
  if (flags.has('CONCENTRATED_LIQUIDITY')) {
    add('WARNING', 'CONCENTRATED_LIQUIDITY', 'Liquidity is concentrated; verify that the selected pool is the intended market.');
  }
  if (market.poolMaturity === 'NEW') {
    add('WARNING', 'NEW_POOL', 'This pool is under 24 hours old, so its observed market conditions are not yet durable.');
  }
  if (market.analysisConfidence === 'LOW') {
    add('WARNING', 'LIMITED_MARKET_DATA', 'Several market inputs are unavailable; treat this as a provisional recommendation.');
  }
  if (market.budgetToTvl !== null && market.budgetToTvl >= 0.1) {
    add(
      'WARNING',
      'LARGE_RELATIVE_ADDITION',
      `The proposed addition is ${(market.budgetToTvl * 100).toFixed(1)}% of current pool TVL and may materially change the market.`,
    );
  }
  return risks;
}

function marketAdjustment(
  strategy: AddLiquidityStrategyId,
  market: AddLiquidityMarketSummary,
  feeBps: number | null,
): number {
  let adjustment = 0;
  if (market.activity === 'HIGH') {
    adjustment += strategy === 'CURVE_DEPTH' ? 20 : strategy === 'CORE_PLUS_DEPTH' ? 10 : -5;
  } else if (market.activity === 'MODERATE') {
    adjustment += strategy === 'CURVE_DEPTH' ? 5 : strategy === 'CORE_PLUS_DEPTH' ? 5 : 0;
  } else if (market.activity === 'LOW') {
    adjustment += strategy === 'BROAD_SPOT' ? 10 : strategy === 'CORE_PLUS_DEPTH' ? -10 : -30;
  }

  if (market.volatility === 'HIGH') {
    adjustment += strategy === 'BROAD_SPOT' ? 20 : strategy === 'CORE_PLUS_DEPTH' ? 5 : -25;
  } else if (market.volatility === 'MODERATE') {
    adjustment += strategy === 'BROAD_SPOT' ? 8 : strategy === 'CORE_PLUS_DEPTH' ? 4 : -8;
  }

  if (market.poolMaturity === 'NEW') {
    adjustment += strategy === 'BROAD_SPOT' ? 15 : strategy === 'CORE_PLUS_DEPTH' ? -3 : -15;
  } else if (market.poolMaturity === 'EARLY') {
    adjustment += strategy === 'BROAD_SPOT' ? 5 : strategy === 'CURVE_DEPTH' ? -5 : 0;
  }

  if (market.openingDepth === 'THIN') {
    adjustment += strategy === 'CORE_PLUS_DEPTH' ? 12 : strategy === 'CURVE_DEPTH' ? 8 : 0;
  } else if (market.openingDepth === 'DEEP') {
    adjustment += strategy === 'BROAD_SPOT' ? 10 : strategy === 'CORE_PLUS_DEPTH' ? 3 : -5;
  }

  if (market.trend === 'DECLINING' || market.trend === 'RALLYING') {
    adjustment += strategy === 'BROAD_SPOT' ? 10 : strategy === 'CORE_PLUS_DEPTH' ? -3 : -15;
  }

  if (feeBps !== null && feeBps >= 100) {
    adjustment += strategy === 'CURVE_DEPTH' ? 5 : strategy === 'CORE_PLUS_DEPTH' ? 3 : 0;
  } else if (feeBps !== null && feeBps <= 10) {
    adjustment += strategy === 'CURVE_DEPTH' ? -8 : 0;
  }
  if (market.budgetToTvl !== null && market.budgetToTvl >= 0.1) {
    adjustment += strategy === 'BROAD_SPOT' ? 8 : strategy === 'CORE_PLUS_DEPTH' ? 2 : -10;
  }
  return adjustment;
}

function rationaleFor(
  strategy: AddLiquidityStrategyId,
  objective: AddLiquidityObjective,
  market: AddLiquidityMarketSummary,
): string[] {
  const definition = STRATEGY_DEFINITIONS[strategy];
  const rationale = [definition.summary];
  if (objective === 'DURABILITY' && strategy === 'BROAD_SPOT') {
    rationale.push('Your stated objective favors coverage through price movement over concentrated fee capture.');
  }
  if (objective === 'MARKET_DEPTH' && strategy !== 'BROAD_SPOT') {
    rationale.push('Your stated objective favors more liquidity close to the current price.');
  }
  if (objective === 'FEE_CAPTURE' && strategy === 'CURVE_DEPTH') {
    rationale.push('Your stated objective favors concentrated liquidity where active trading can earn more fees.');
  }
  if (market.activity === 'HIGH' && strategy !== 'BROAD_SPOT') {
    rationale.push('High volume relative to TVL supports allocating some capital close to the active price.');
  }
  if (market.activity === 'LOW' && strategy === 'BROAD_SPOT') {
    rationale.push('Low volume relative to TVL makes concentrated fee capture less compelling.');
  }
  if (market.volatility === 'HIGH' && strategy === 'BROAD_SPOT') {
    rationale.push('High volatility favors a wider range that is less likely to leave range immediately.');
  }
  if (market.openingDepth === 'THIN' && strategy === 'CORE_PLUS_DEPTH') {
    rationale.push('The depth sleeve is intended to improve execution near the current price without putting all capital in a narrow range.');
  }
  if (market.poolMaturity === 'NEW' && strategy === 'BROAD_SPOT') {
    rationale.push('The pool is new, so the conservative recipe limits dependence on a short market history.');
  }
  return rationale;
}

function riskLevelFor(
  strategy: AddLiquidityStrategyId,
  market: AddLiquidityMarketSummary,
  risks: readonly AddLiquidityRisk[],
): AddLiquidityRiskLevel {
  if (risks.some((risk) => risk.severity === 'BLOCKER')) return 'HIGH';
  let value = strategy === 'CURVE_DEPTH' ? 2 : strategy === 'CORE_PLUS_DEPTH' ? 1 : 0;
  if (market.volatility === 'HIGH') value += 2;
  if (market.poolMaturity === 'NEW') value += 1;
  if (market.trend === 'DECLINING' || market.trend === 'RALLYING') value += 1;
  if (market.budgetToTvl !== null && market.budgetToTvl >= 0.1) value += 1;
  return value >= 3 ? 'HIGH' : value >= 1 ? 'MODERATE' : 'LOW';
}

function allocationsFor(
  definition: StrategyDefinition,
  budgetUsd: number,
): AddLiquidityPositionAllocation[] {
  return definition.allocations.map((allocation) => {
    const notionalUsd = budgetUsd * allocation.shareBps / 10_000;
    return {
      label: allocation.label,
      shareBps: allocation.shareBps,
      notionalUsd,
      targetTokenValueUsd: notionalUsd * allocation.inventoryPolicy.deployedBaseShare,
      targetQuoteValueUsd: notionalUsd * allocation.inventoryPolicy.deployedQuoteShare,
      distributionShape: allocation.distributionShape,
      totalBins: allocation.totalBins,
      inventoryPolicy: allocation.inventoryPolicy,
    };
  });
}

/**
 * Ranks reviewed add-liquidity recipes from public pool facts and a stated
 * budget/objective.  It is intentionally read-only: its output is a preview,
 * never a transaction or authorization to alter an existing position.
 */
export function recommendAddLiquidity(
  input: AddLiquidityRecommendationInput,
): AddLiquidityRecommendation {
  validateInput(input);
  const objective = input.objective ?? 'BALANCED';
  const market = marketSummary(input.pool, input.budgetUsd);
  const risks = flagRisks(input.pool, market);
  const hasBlocker = risks.some((risk) => risk.severity === 'BLOCKER');
  const status: AddLiquidityRecommendationStatus = hasBlocker
    ? 'NOT_RECOMMENDED'
    : risks.some((risk) => risk.severity === 'WARNING')
      ? 'REVIEW_REQUIRED'
      : 'READY_FOR_REVIEW';

  const recommendations = hasBlocker
    ? []
    : ADD_LIQUIDITY_STRATEGY_IDS
      .map((id) => {
        const definition = STRATEGY_DEFINITIONS[id];
        const rawScore = definition.objectiveScores[objective] + marketAdjustment(id, market, input.pool.feeBps);
        return {
          id,
          rawScore,
          name: definition.name,
          summary: definition.summary,
          tradeoff: definition.tradeoff,
          rationale: rationaleFor(id, objective, market),
          riskLevel: riskLevelFor(id, market, risks),
          allocations: allocationsFor(definition, input.budgetUsd),
          positionPolicy: SEPARATE_POSITION_POLICY,
        };
      })
      .sort((a, b) => b.rawScore - a.rawScore || a.id.localeCompare(b.id))
      .map(({ rawScore: _rawScore, ...recommendation }, index) => ({
        ...recommendation,
        rank: index + 1,
        fitScore: Math.max(0, Math.min(100, Math.round(_rawScore))),
      }));

  return {
    status,
    tokenMint: input.pool.tokenMint,
    poolAddress: input.pool.poolAddress,
    poolLabel: input.pool.poolLabel?.trim() || null,
    objective,
    budgetUsd: input.budgetUsd,
    market,
    risks,
    recommendations,
    executionPolicy: SEPARATE_POSITION_POLICY,
  };
}
