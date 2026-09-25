import {
  planInitialLiquidity,
  type InitialLiquidityLaunchPlan,
  type LaunchPlanInput,
} from './launchPlanner.js';

export const RESEARCH_CAPITAL_PROFILE_SOL = Object.freeze([15, 65, 132]);
export const RESEARCH_ORDER_SOL = Object.freeze([1, 5, 10, 25, 50]);

export type LiquidityCapitalProfile = {
  name: 'LEAN' | 'STANDARD' | 'DEEP' | `CUSTOM_${number}_SOL`;
  solAmount: number;
  tokenAmount: number;
  initialLiquiditySol: number;
  representedFdvSol: number;
  representedFdvUsd: number | null;
  buyCapacitySol: Record<50 | 100 | 200 | 500, number>;
  sellCapacitySolValue: Record<50 | 100 | 200 | 500, number>;
  buyExhaustion: InitialLiquidityLaunchPlan['buyer']['exhaustion'];
  sellExhaustion: InitialLiquidityLaunchPlan['seller']['exhaustion'];
  orderTests: Array<{
    orderSolValue: number;
    buyFillRate: number;
    buyImpactBps: number;
    sellFillRate: number;
    sellImpactBps: number;
    sellQuoteReceivedSol: number;
  }>;
};

export type LiquidityCapitalProfileInput = Omit<
  LaunchPlanInput,
  'tokenAmount' | 'solAmount' | 'buyerOrderSol' | 'sellerOrderSolValue'
> & {
  referenceTokenAmount: number;
  referenceSolAmount: number;
};

function profileName(solAmount: number): LiquidityCapitalProfile['name'] {
  if (solAmount === 15) return 'LEAN';
  if (solAmount === 65) return 'STANDARD';
  if (solAmount === 132) return 'DEEP';
  return `CUSTOM_${solAmount}_SOL`;
}

function capacityMap(
  rows: Array<{ maxAverageImpactBps: number; maxOrderSol: number }>,
): LiquidityCapitalProfile['buyCapacitySol'] {
  return Object.fromEntries(
    rows
      .filter((row) => [50, 100, 200, 500].includes(row.maxAverageImpactBps))
      .map((row) => [row.maxAverageImpactBps, row.maxOrderSol]),
  ) as LiquidityCapitalProfile['buyCapacitySol'];
}

function sellerCapacityMap(
  rows: Array<{ maxAverageImpactBps: number; maxOrderSolValue: number }>,
): LiquidityCapitalProfile['sellCapacitySolValue'] {
  return Object.fromEntries(
    rows
      .filter((row) => [50, 100, 200, 500].includes(row.maxAverageImpactBps))
      .map((row) => [row.maxAverageImpactBps, row.maxOrderSolValue]),
  ) as LiquidityCapitalProfile['sellCapacitySolValue'];
}

/**
 * Compares capital tiers while holding the intended launch price, FDV, shape,
 * range, and fee settings constant. Token inventory scales with SOL so the
 * result isolates liquidity depth instead of accidentally testing valuations.
 */
export function compareLiquidityCapitalProfiles(
  input: LiquidityCapitalProfileInput,
  solTiers: readonly number[] = RESEARCH_CAPITAL_PROFILE_SOL,
  orderSolValues: readonly number[] = RESEARCH_ORDER_SOL,
): LiquidityCapitalProfile[] {
  if (!(input.referenceTokenAmount > 0) || !(input.referenceSolAmount > 0)) {
    throw new Error('reference token and SOL amounts must be positive');
  }
  if (solTiers.length === 0 || solTiers.some((amount) => !Number.isFinite(amount) || amount <= 0)) {
    throw new Error('capital profile SOL amounts must be finite and positive');
  }
  if (orderSolValues.some((amount) => !Number.isFinite(amount) || amount < 0)) {
    throw new Error('test order SOL values must be finite and non-negative');
  }

  return solTiers.map((solAmount) => {
    const tokenAmount = input.referenceTokenAmount * solAmount / input.referenceSolAmount;
    const baseInput: LaunchPlanInput = {
      ...input,
      tokenAmount,
      solAmount,
      buyerOrderSol: 0,
      sellerOrderSolValue: 0,
    };
    const plan = planInitialLiquidity(baseInput);
    const orderTests = orderSolValues.map((orderSolValue) => {
      const orderPlan = planInitialLiquidity({
        ...baseInput,
        buyerOrderSol: orderSolValue,
        sellerOrderSolValue: orderSolValue,
      });
      return {
        orderSolValue,
        buyFillRate: orderPlan.buyer.fillRate,
        buyImpactBps: orderPlan.buyer.priceImpactBps,
        sellFillRate: orderPlan.seller.fillRate,
        sellImpactBps: orderPlan.seller.priceImpactBps,
        sellQuoteReceivedSol: orderPlan.seller.quoteReceivedSol,
      };
    });

    return {
      name: profileName(solAmount),
      solAmount,
      tokenAmount,
      initialLiquiditySol: plan.deposit.initialLiquidityValueSol,
      representedFdvSol: plan.price.representedFdvSol,
      representedFdvUsd: plan.price.representedFdvUsd,
      buyCapacitySol: capacityMap(plan.buyer.averageImpactCapacity),
      sellCapacitySolValue: sellerCapacityMap(plan.seller.averageImpactCapacity),
      buyExhaustion: plan.buyer.exhaustion,
      sellExhaustion: plan.seller.exhaustion,
      orderTests,
    };
  });
}
