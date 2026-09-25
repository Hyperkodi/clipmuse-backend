import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey, SystemInstruction } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
} from '../src/devnet/cappedInitialLiquidityProxyPlan.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
  reviewCappedInitialLiquidityStage0,
  type CappedInitialLiquidityStage0ObservedFacts,
  type CappedInitialLiquidityStage0ReviewReport,
} from '../src/devnet/cappedInitialLiquidityStage0Review.js';
import {
  buildCappedInitialLiquidityStage0ReviewedTransaction,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedTransaction.js';
import {
  buildCappedInitialLiquidityTestMintSetupPlan,
  deriveCappedInitialLiquidityTestMintAddress,
  type CappedInitialLiquidityTestMintSetupPlan,
} from '../src/devnet/cappedInitialLiquidityTestMintPlan.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../src/devnet/cappedInitialLiquidityPolicy.js';

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

const projectWallet = address(11);
const runId = 'devnet-stage0-reviewed-20260814-a';
const recentBlockhash = address(22);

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
          amountAtomic: CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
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
    run: { runId, isFresh: true, isClean: true },
    mint: { address: plan.mint.address, isUnallocated: true },
    projectTokenAta: { address: plan.projectTokenAta.address, isUnallocated: true },
    walletBalanceLamports: 5_000_000_000n,
    quote: {
      mintAccountRentLamports: 1_461_600n,
      projectTokenAtaRentLamports: 2_039_280n,
      feeLamports: 5_000n,
      blockhash: recentBlockhash,
    },
    recentBlockhash: { value: recentBlockhash, isRecent: true },
  };
}

async function readyReview(
  plan: CappedInitialLiquidityTestMintSetupPlan,
  facts: CappedInitialLiquidityStage0ObservedFacts,
): Promise<CappedInitialLiquidityStage0ReviewReport> {
  const review = await reviewCappedInitialLiquidityStage0({ plan, observed: facts });
  if (review.status !== 'READY_FOR_HUMAN_REVIEW') {
    throw new Error(`expected ready review: ${JSON.stringify(review.blockers)}`);
  }
  return review;
}

function blockerCodes(
  report: Awaited<ReturnType<typeof buildCappedInitialLiquidityStage0ReviewedTransaction>>,
) {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet Stage 0 reviewed unsigned transaction', () => {
  it('binds a ready review to the exact observed blockhash, rent, and project-wallet payer', async () => {
    const plan = await setupPlan();
    const facts = observed(plan);
    const priorReview = await readyReview(plan, facts);
    const result = await buildCappedInitialLiquidityStage0ReviewedTransaction({
      plan,
      observed: facts,
      priorReview,
    });

    expect(result).toMatchObject({
      status: 'READY_FOR_HUMAN_REVIEW',
      executionAuthorization: 'NOT_GRANTED',
      reviewDigest: priorReview.reviewDigest,
      blockers: [],
      requiredSignerAddress: projectWallet,
    });
    expect(result.verifiedReview).toEqual(priorReview);
    const transaction = result.transaction;
    if (transaction === null) throw new Error('expected reviewed unsigned transaction');
    expect(transaction.feePayer?.toBase58()).toBe(projectWallet);
    expect(transaction.recentBlockhash).toBe(facts.recentBlockhash.value);
    expect(transaction.instructions).toHaveLength(4);
    const createMint = transaction.instructions[0];
    if (!createMint) throw new Error('expected create-mint instruction');
    expect(SystemInstruction.decodeCreateWithSeed(createMint).lamports)
      .toBe(Number(facts.quote.mintAccountRentLamports));
    expect(transaction.compileMessage().header.numRequiredSignatures).toBe(1);
  });

  it('rejects a forged or tampered prior review before constructing a transaction', async () => {
    const plan = await setupPlan();
    const facts = observed(plan);
    const priorReview = await readyReview(plan, facts);
    const forgedReview = {
      ...priorReview,
      budget: {
        ...priorReview.budget,
        stage0DebitLamports: priorReview.budget.stage0DebitLamports + 1n,
      },
    } as CappedInitialLiquidityStage0ReviewReport;
    const result = await buildCappedInitialLiquidityStage0ReviewedTransaction({
      plan,
      observed: facts,
      priorReview: forgedReview,
    });

    expect(result.status).toBe('BLOCKED');
    expect(result.transaction).toBeNull();
    expect(blockerCodes(result)).toContain('PRIOR_REVIEW_MISMATCH');
  });

  it('rejects a replayed review after the observed blockhash and quote have changed', async () => {
    const plan = await setupPlan();
    const oldFacts = observed(plan);
    const priorReview = await readyReview(plan, oldFacts);
    const newBlockhash = address(23);
    const currentFacts: CappedInitialLiquidityStage0ObservedFacts = {
      ...oldFacts,
      quote: { ...oldFacts.quote, blockhash: newBlockhash },
      recentBlockhash: { value: newBlockhash, isRecent: true },
    };
    const result = await buildCappedInitialLiquidityStage0ReviewedTransaction({
      plan,
      observed: currentFacts,
      priorReview,
    });

    expect(result.status).toBe('BLOCKED');
    expect(result.transaction).toBeNull();
    expect(blockerCodes(result)).toContain('PRIOR_REVIEW_MISMATCH');
  });

  it('rejects a previously produced blocked review and never falls through to construction', async () => {
    const plan = await setupPlan();
    const staleFacts: CappedInitialLiquidityStage0ObservedFacts = {
      ...observed(plan),
      recentBlockhash: { value: recentBlockhash, isRecent: false },
    };
    const priorReview = await reviewCappedInitialLiquidityStage0({ plan, observed: staleFacts });
    expect(priorReview.status).toBe('BLOCKED');
    const result = await buildCappedInitialLiquidityStage0ReviewedTransaction({
      plan,
      observed: staleFacts,
      priorReview,
    });

    expect(result.status).toBe('BLOCKED');
    expect(result.transaction).toBeNull();
    expect(blockerCodes(result)).toContain('RECOMPUTED_REVIEW_BLOCKED');
  });
});
