import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
} from '../src/devnet/cappedInitialLiquidityProxyPlan.js';
import {
  prepareCappedInitialLiquidityStage0Approval,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalPreparation.js';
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

const projectWallet = address(51);
const runId = 'devnet-stage0-approval-preparation-20260814-a';
const recentBlockhash = address(52);
const changedBlockhash = address(53);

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
  const blueprint = buildCappedInitialLiquidityProxyPlan({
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
  if (blueprint.blueprint === null) throw new Error('expected ready proxy blueprint');
  const setup = await buildCappedInitialLiquidityTestMintSetupPlan(blueprint.blueprint);
  if (setup.plan === null) throw new Error('expected ready test-mint plan');
  return setup.plan;
}

function observed(
  plan: CappedInitialLiquidityTestMintSetupPlan,
  blockhash = recentBlockhash,
): CappedInitialLiquidityStage0ObservedFacts {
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
      blockhash,
    },
    recentBlockhash: { value: blockhash, isRecent: true },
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

function messageDigest(message: Uint8Array): string {
  return `sha256:${createHash('sha256').update(message).digest('hex')}`;
}

function blockerCodes(
  report: Awaited<ReturnType<typeof prepareCappedInitialLiquidityStage0Approval>>,
): string[] {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet Stage 0 durable-approval preparation', () => {
  it('derives the exact immutable scope from a fresh reviewed unsigned message', async () => {
    const plan = await setupPlan();
    const facts = observed(plan);
    const priorReview = await readyReview(plan, facts);
    const prepared = await prepareCappedInitialLiquidityStage0Approval({ plan, observed: facts, priorReview });
    const reviewed = await buildCappedInitialLiquidityStage0ReviewedTransaction({ plan, observed: facts, priorReview });

    expect(prepared.status, JSON.stringify(prepared.blockers)).toBe('READY');
    expect(prepared.blockers).toEqual([]);
    const scope = prepared.scope;
    const transaction = reviewed.transaction;
    if (scope === null || transaction === null) throw new Error('expected ready derived scope and transaction');
    // web3.js adds a null signature slot when the message is compiled, so
    // establish the initial unsigned state before serializing for its digest.
    const wasInitiallyUnsigned = transaction.signatures.length === 0 && transaction.signature === null;
    const expectedMessageSha256 = messageDigest(transaction.serializeMessage());
    expect(scope).toEqual({
      runId,
      projectWalletAddress: projectWallet,
      reviewDigest: priorReview.reviewDigest,
      messageSha256: expectedMessageSha256,
      maxStage0DebitLamports: priorReview.budget.stage0DebitLamports,
    });
    expect(Object.isFrozen(scope)).toBe(true);
    expect(wasInitiallyUnsigned).toBe(true);
    expect(transaction.compileMessage().header.numRequiredSignatures).toBe(1);
  });

  it('rejects an old review when the observed blockhash and quoted facts have changed', async () => {
    const plan = await setupPlan();
    const oldFacts = observed(plan);
    const oldReview = await readyReview(plan, oldFacts);
    const changedFacts = observed(plan, changedBlockhash);

    const prepared = await prepareCappedInitialLiquidityStage0Approval({
      plan,
      observed: changedFacts,
      priorReview: oldReview,
    });

    expect(prepared.status).toBe('BLOCKED');
    expect(prepared.scope).toBeNull();
    expect(blockerCodes(prepared)).toContain('REVIEWED_TRANSACTION_BLOCKED');
  });

  it('rejects a forged review before it can derive an approval scope', async () => {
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

    const prepared = await prepareCappedInitialLiquidityStage0Approval({
      plan,
      observed: facts,
      priorReview: forgedReview,
    });

    expect(prepared.status).toBe('BLOCKED');
    expect(prepared.scope).toBeNull();
    expect(blockerCodes(prepared)).toContain('REVIEWED_TRANSACTION_BLOCKED');
  });

  it('keeps preparation free of network, signer, custody, and submission dependencies', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0ApprovalPreparation.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/\b(?:Connection|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
    expect(source).not.toMatch(/\b(?:createPrismaCustodySigner|signTransaction|ExecutionPipeline|DevnetRpc|Keypair)\b/);
    expect(source).not.toMatch(/\b(?:fetch|axios)\b/i);
    expect(source).not.toMatch(/from\s+['"](?:@prisma\/|.*\/custody\/|.*\/execution\/|.*\/rpc\.js)/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
  });
});
