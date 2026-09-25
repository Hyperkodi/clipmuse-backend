import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
} from '../src/devnet/cappedInitialLiquidityProxyPlan.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
  digestCappedInitialLiquidityStage0Review,
  reviewCappedInitialLiquidityStage0,
  type CappedInitialLiquidityStage0ObservedFacts,
} from '../src/devnet/cappedInitialLiquidityStage0Review.js';
import {
  buildCappedInitialLiquidityTestMintSetupPlan,
  deriveCappedInitialLiquidityTestMintAddress,
  type CappedInitialLiquidityTestMintSetupPlan,
} from '../src/devnet/cappedInitialLiquidityTestMintPlan.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../src/devnet/cappedInitialLiquidityPolicy.js';

const projectWallet = new PublicKey(Uint8Array.from({ length: 32 }, () => 11)).toBase58();
const runId = 'devnet-stage0-review-20260814-a';
const recentBlockhash = new PublicKey(Uint8Array.from({ length: 32 }, () => 12)).toBase58();

function safetyInput(): CappedDevnetInitialLiquidityPolicyInput {
  return {
    expectedWalletAddress: projectWallet,
    actualWalletAddress: projectWallet,
    runId,
    isDevnet: true,
    actions: ['CREATE_POOL', 'OPEN_POSITION'],
    sweepRequested: false,
    state: {
      runIdIsFresh: true,
      hasExistingPoolForRun: false,
      hasExistingPositionForRun: false,
      hasPendingIntentForRun: false,
      hasUnexpectedWalletAssets: false,
    },
    budget: {
      walletBalanceLamports: 5_000_000_000n,
      maxSpendLamports: 2_400_000_000n,
      liquidityLamports: 2_000_000_000n,
      overheadLamports: 400_000_000n,
      minimumReserveLamports: 2_500_000_000n,
    },
  };
}

async function setupPlan(): Promise<CappedInitialLiquidityTestMintSetupPlan> {
  const disposableTokenMint = await deriveCappedInitialLiquidityTestMintAddress(projectWallet, runId);
  const blueprintReport = buildCappedInitialLiquidityProxyPlan({
    safetyReport: assessCappedDevnetInitialLiquiditySafety(safetyInput()),
    launch: {
      tokenAmount: 151_515.151515,
      solAmount: 2,
      tokenSupply: 1_000_000_000,
      tokenDecimals: 6,
      solPriceUsd: null,
      binStepBps: 50,
      baseFeeBps: 30,
      distributionShape: 'SPOT',
      totalBins: 69,
      buyerOrderSol: 0.1,
      maxBuyerImpactBps: 100,
      gasReserveSol: 0.05,
    },
    reviewedOpening: {
      intendedPriceSolPerToken: CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
      expectedActiveBinId: CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
    },
    proxy: {
      cluster: 'devnet',
      targetPoolType: 'CUSTOMIZABLE_PROXY',
      claimsProductionStandard: false,
      projectWalletAddress: projectWallet,
      disposableTokenLifecycle: 'CREATE_FRESH_IN_RUN',
      legs: [
        {
          role: 'DISPOSABLE_TEST_TOKEN',
          mint: disposableTokenMint,
          amountAtomic: 151_515_151_515n,
        },
        {
          role: 'WRAPPED_SOL',
          mint: NATIVE_MINT.toBase58(),
          amountAtomic: 2_000_000_000n,
        },
      ],
    },
    requestedActions: ['CREATE_POOL', 'OPEN_POSITION'],
    cleanupRequested: false,
    sweepRequested: false,
  });
  if (blueprintReport.blueprint === null) throw new Error('expected ready proxy blueprint');
  const planReport = await buildCappedInitialLiquidityTestMintSetupPlan(blueprintReport.blueprint);
  if (planReport.plan === null) throw new Error('expected ready test-mint setup plan');
  return planReport.plan;
}

function observed(plan: CappedInitialLiquidityTestMintSetupPlan): CappedInitialLiquidityStage0ObservedFacts {
  return {
    genesisHash: CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    signerPublicAddress: projectWallet,
    run: {
      runId,
      isFresh: true,
      isClean: true,
    },
    mint: {
      address: plan.mint.address,
      isUnallocated: true,
    },
    projectTokenAta: {
      address: plan.projectTokenAta.address,
      isUnallocated: true,
    },
    walletBalanceLamports: 5_000_000_000n,
    quote: {
      mintAccountRentLamports: 1_461_600n,
      projectTokenAtaRentLamports: 2_039_280n,
      feeLamports: 5_000n,
      blockhash: recentBlockhash,
    },
    recentBlockhash: {
      value: recentBlockhash,
      isRecent: true,
    },
  };
}

function blockerCodes(report: Awaited<ReturnType<typeof reviewCappedInitialLiquidityStage0>>) {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet Stage 0 human review gate', () => {
  it('binds a clean test-mint setup plan and fresh public facts without granting execution', async () => {
    const plan = await setupPlan();
    const facts = observed(plan);
    const report = await reviewCappedInitialLiquidityStage0({ plan, observed: facts });

    expect(report.status).toBe('READY_FOR_HUMAN_REVIEW');
    expect(report.executionAuthorization).toBe('NOT_GRANTED');
    expect(report.blockers).toEqual([]);
    expect(report.reviewDigest).toBe(digestCappedInitialLiquidityStage0Review(plan, facts));
    expect(report.budget).toEqual({
      stage0DebitLamports: 3_505_880n,
      futureLiquidityLamports: 2_000_000_000n,
      overallProjectedDebitLamports: 2_003_505_880n,
      walletBalanceLamports: 5_000_000_000n,
      projectedRemainingLamports: 2_996_494_120n,
    });
  });

  it('fails closed for the wrong cluster, signer, stale run, allocated mint or ATA, and stale blockhash', async () => {
    const plan = await setupPlan();
    const facts = observed(plan);
    const report = await reviewCappedInitialLiquidityStage0({
      plan,
      observed: {
        ...facts,
        genesisHash: 'wrong-genesis',
        signerPublicAddress: new PublicKey(Uint8Array.from({ length: 32 }, () => 13)).toBase58(),
        run: { ...facts.run, isFresh: false, isClean: false },
        mint: { ...facts.mint, isUnallocated: false },
        projectTokenAta: { ...facts.projectTokenAta, isUnallocated: false },
        recentBlockhash: { ...facts.recentBlockhash, isRecent: false },
      },
    });

    expect(report.status).toBe('BLOCKED');
    expect(report.executionAuthorization).toBe('NOT_GRANTED');
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'DEVNET_GENESIS_MISMATCH',
      'SIGNER_WALLET_MISMATCH',
      'RUN_NOT_FRESH',
      'RUN_NOT_CLEAN',
      'MINT_ALREADY_ALLOCATED',
      'ATA_ALREADY_ALLOCATED',
      'RECENT_BLOCKHASH_NOT_FRESH',
    ]));
  });

  it('uses bigint math to cap Stage 0 and retain the future 2.5-SOL reserve', async () => {
    const plan = await setupPlan();
    const facts = observed(plan);
    const excessiveQuote = await reviewCappedInitialLiquidityStage0({
      plan,
      observed: {
        ...facts,
        quote: {
          ...facts.quote,
          mintAccountRentLamports: 400_000_001n,
          projectTokenAtaRentLamports: 1n,
          feeLamports: 1n,
        },
      },
    });
    const oneLamportReserveBreach = await reviewCappedInitialLiquidityStage0({
      plan,
      observed: {
        ...facts,
        walletBalanceLamports: 4_503_505_879n,
      },
    });
    const pairedQuoteAndWalletTamper = await reviewCappedInitialLiquidityStage0({
      plan,
      observed: {
        ...facts,
        walletBalanceLamports: facts.walletBalanceLamports + 400_000_001n,
        quote: {
          ...facts.quote,
          mintAccountRentLamports: facts.quote.mintAccountRentLamports + 400_000_001n,
        },
      },
    });

    expect(blockerCodes(excessiveQuote)).toEqual(expect.arrayContaining([
      'STAGE0_OVERHEAD_CAP_EXCEEDED',
      'OVERALL_SPEND_CAP_EXCEEDED',
    ]));
    expect(oneLamportReserveBreach.budget.projectedRemainingLamports).toBe(2_499_999_999n);
    expect(blockerCodes(oneLamportReserveBreach)).toContain('OVERALL_MINIMUM_RESERVE_BREACHED');
    expect(blockerCodes(pairedQuoteAndWalletTamper)).toEqual(expect.arrayContaining([
      'STAGE0_OVERHEAD_CAP_EXCEEDED',
      'OVERALL_SPEND_CAP_EXCEEDED',
    ]));
  });

  it('changes the digest and blocks when a reviewed plan or public fact is tampered', async () => {
    const plan = await setupPlan();
    const facts = observed(plan);
    const clean = await reviewCappedInitialLiquidityStage0({ plan, observed: facts });
    const tamperedPlan = {
      ...plan,
      mint: {
        ...plan.mint,
        supplyAtomic: plan.mint.supplyAtomic + 1n,
      },
    } as CappedInitialLiquidityTestMintSetupPlan;
    const planTamper = await reviewCappedInitialLiquidityStage0({ plan: tamperedPlan, observed: facts });
    const repeatedClean = await reviewCappedInitialLiquidityStage0({ plan, observed: facts });
    const factTamper = await reviewCappedInitialLiquidityStage0({
      plan,
      observed: { ...facts, walletBalanceLamports: facts.walletBalanceLamports - 1n },
    });

    expect(planTamper.status).toBe('BLOCKED');
    expect(blockerCodes(planTamper)).toContain('PLAN_MINT_CONFIGURATION_INVALID');
    expect(planTamper.reviewDigest).not.toBe(clean.reviewDigest);
    expect(factTamper.reviewDigest).not.toBe(clean.reviewDigest);
    expect(repeatedClean.reviewDigest).toBe(clean.reviewDigest);
  });
});
