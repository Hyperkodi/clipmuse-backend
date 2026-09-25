import {
  compareLiquidityCapitalProfiles,
  RESEARCH_CAPITAL_PROFILE_SOL,
  RESEARCH_ORDER_SOL,
} from '../src/strategy/liquidityCapitalProfiles.js';

const profiles = compareLiquidityCapitalProfiles({
  referenceTokenAmount: 10_000_000,
  referenceSolAmount: 132,
  tokenSupply: 1_000_000_000,
  tokenDecimals: 6,
  solPriceUsd: 75.89,
  binStepBps: 50,
  baseFeeBps: 30,
  distributionShape: 'SPOT',
  totalBins: 69,
  maxBuyerImpactBps: 100,
  gasReserveSol: 0.05,
});

const number = (value: number, digits = 2) => value.toLocaleString('en-US', {
  maximumFractionDigits: digits,
});
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify({
    assumptions: {
      solTiers: RESEARCH_CAPITAL_PROFILE_SOL,
      orderSolValues: RESEARCH_ORDER_SOL,
      referenceTokenAmount: 10_000_000,
      referenceSolAmount: 132,
      tokenSupply: 1_000_000_000,
      solPriceUsd: 75.89,
      shape: 'SPOT',
      bins: 69,
      binStepBps: 50,
      baseFeeBps: 30,
      priceHeldConstant: true,
      permanentInitialPosition: true,
    },
    profiles,
  }, null, 2)}\n`);
  process.exit(0);
}

process.stdout.write('Permanent initial-liquidity capital profile test (read-only)\n\n');
process.stdout.write('The opening price and FDV are held constant by scaling the token side with SOL.\n');
process.stdout.write('Configuration: Spot / 69 funded bins / 50 bps bin step / 30 bps base fee.\n');
process.stdout.write('No team withdrawal, compounding, rebalance, or later top-up is modeled.\n\n');

process.stdout.write('Opening capacity (maximum order value at average price impact)\n');
process.stdout.write('profile    SOL      tokens      TVL SOL   buy@1%   sell@1%  buy exhaustion  sell exhaustion\n');
process.stdout.write('-------  -----  ----------  -----------  -------  --------  --------------  ---------------\n');
for (const profile of profiles) {
  process.stdout.write(
    `${profile.name.padEnd(8)} ${number(profile.solAmount, 0).padStart(5)}  ` +
    `${number(profile.tokenAmount, 0).padStart(10)}  ` +
    `${number(profile.initialLiquiditySol).padStart(11)}  ` +
    `${number(profile.buyCapacitySol[100]).padStart(7)}  ` +
    `${number(profile.sellCapacitySolValue[100]).padStart(8)}  ` +
    `${number(profile.buyExhaustion.quoteRequiredSol).padStart(14)}  ` +
    `${number(profile.sellExhaustion.openingValueSol).padStart(15)}\n`,
  );
}

process.stdout.write('\nSymmetric buy/sell order tests (order is valued at opening price)\n');
for (const profile of profiles) {
  process.stdout.write(`\n${profile.name} - ${profile.solAmount} SOL + ${number(profile.tokenAmount, 0)} tokens\n`);
  process.stdout.write('order SOL  buy fill  buy impact  sell fill  sell impact  SOL paid to seller\n');
  process.stdout.write('---------  --------  ----------  ---------  -----------  ------------------\n');
  for (const row of profile.orderTests) {
    process.stdout.write(
      `${number(row.orderSolValue, 0).padStart(9)}  ` +
      `${percent(row.buyFillRate).padStart(8)}  ` +
      `${`${row.buyImpactBps.toFixed(1)} bps`.padStart(10)}  ` +
      `${percent(row.sellFillRate).padStart(9)}  ` +
      `${`${row.sellImpactBps.toFixed(1)} bps`.padStart(11)}  ` +
      `${number(row.sellQuoteReceivedSol, 4).padStart(18)}\n`,
    );
  }
}

process.stdout.write('\nThese figures measure only the permanent initial position. Other LPs, routing, dynamic fees, and market reaction are excluded.\n');
