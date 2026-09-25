import { createHash } from 'node:crypto';
import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
} from '../../src/devnet/cappedInitialLiquidityProxyPlan.js';
import {
  issueCappedInitialLiquidityStage0Approval,
} from '../../src/devnet/cappedInitialLiquidityStage0ApprovalState.js';
import type {
  CappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort,
  CappedInitialLiquidityStage0PendingApproval,
  CappedInitialLiquidityStage0TrustedApprovedMessageWork,
} from '../../src/devnet/cappedInitialLiquidityStage0ApprovedMessageRevalidation.js';
import type {
  CappedInitialLiquidityStage0ReadOnlyFactsRpc,
} from '../../src/devnet/cappedInitialLiquidityStage0ReadOnlyFacts.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
  reviewCappedInitialLiquidityStage0,
  type CappedInitialLiquidityStage0ObservedFacts,
} from '../../src/devnet/cappedInitialLiquidityStage0Review.js';
import {
  buildCappedInitialLiquidityStage0ReviewedTransaction,
} from '../../src/devnet/cappedInitialLiquidityStage0ReviewedTransaction.js';
import {
  buildCappedInitialLiquidityTestMintSetupPlan,
  deriveCappedInitialLiquidityTestMintAddress,
  type CappedInitialLiquidityTestMintSetupPlan,
} from '../../src/devnet/cappedInitialLiquidityTestMintPlan.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../../src/devnet/cappedInitialLiquidityPolicy.js';

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

export const fixtureProjectWalletAddress = address(91);
export const fixtureRunId = 'devnet-stage0-run-assessment-fixture-a';
export const fixtureRecentBlockhash = address(102);
export const fixtureProjectWalletId = 'wallet-stage0-run-assessment-fixture';
export const fixtureTenantId = 'tenant-stage0-run-assessment-fixture';
export const fixtureApprovalIssuedAtUnixMs = 1_000_000n;
export const fixtureApprovalExpiresAtUnixMs = fixtureApprovalIssuedAtUnixMs + 240_000n;
export const fixtureMintRentLamports = 1_461_600n;
export const fixtureAtaRentLamports = 2_039_280n;
export const fixtureFeeLamports = 5_000n;

function digestMessage(message: Uint8Array): string {
  return `sha256:${createHash('sha256').update(message).digest('hex')}`;
}

function safetyInput(): CappedDevnetInitialLiquidityPolicyInput {
  return {
    expectedWalletAddress: fixtureProjectWalletAddress,
    actualWalletAddress: fixtureProjectWalletAddress,
    runId: fixtureRunId,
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
  const disposableTokenMint = await deriveCappedInitialLiquidityTestMintAddress(
    fixtureProjectWalletAddress,
    fixtureRunId,
  );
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
      projectWalletAddress: fixtureProjectWalletAddress,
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

function observed(plan: CappedInitialLiquidityTestMintSetupPlan): CappedInitialLiquidityStage0ObservedFacts {
  return {
    genesisHash: CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    signerPublicAddress: fixtureProjectWalletAddress,
    run: { runId: fixtureRunId, isFresh: true, isClean: true },
    mint: { address: plan.mint.address, isUnallocated: true },
    projectTokenAta: { address: plan.projectTokenAta.address, isUnallocated: true },
    walletBalanceLamports: 5_000_000_000n,
    quote: {
      mintAccountRentLamports: fixtureMintRentLamports,
      projectTokenAtaRentLamports: fixtureAtaRentLamports,
      feeLamports: fixtureFeeLamports,
      blockhash: fixtureRecentBlockhash,
    },
    recentBlockhash: { value: fixtureRecentBlockhash, isRecent: true },
  };
}

/** Build valid data-only work; no RPC, database, signer, or chain mutation occurs. */
export async function createCappedInitialLiquidityStage0TrustedFixture(): Promise<
  CappedInitialLiquidityStage0TrustedApprovedMessageWork
> {
  const plan = await setupPlan();
  const facts = observed(plan);
  const priorReview = await reviewCappedInitialLiquidityStage0({ plan, observed: facts });
  if (priorReview.status !== 'READY_FOR_HUMAN_REVIEW') throw new Error('expected ready review');
  const reviewed = await buildCappedInitialLiquidityStage0ReviewedTransaction({
    plan,
    observed: facts,
    priorReview,
  });
  if (reviewed.transaction === null || reviewed.verifiedReview === null) {
    throw new Error('expected ready reviewed transaction');
  }
  const approvalId = 'approval-stage0-run-assessment-fixture';
  const issued = issueCappedInitialLiquidityStage0Approval({
    approval: {
      schemaVersion: 1,
      kind: 'CAPPED_DEVNET_STAGE0_SIGN_ONLY_APPROVAL',
      approvalId,
      authorization: 'SIGN_ONLY',
      approved: true,
      stage: 'TEST_MINT_SETUP',
      runId: fixtureRunId,
      projectWalletAddress: fixtureProjectWalletAddress,
      reviewDigest: priorReview.reviewDigest,
      messageSha256: digestMessage(reviewed.transaction.serializeMessage()),
      maxStage0DebitLamports: priorReview.budget.stage0DebitLamports,
      expiresAtUnixMs: fixtureApprovalExpiresAtUnixMs,
    },
    nowUnixMs: fixtureApprovalIssuedAtUnixMs,
  });
  if (issued.status !== 'ISSUED' || issued.record === null) {
    throw new Error('expected issued Stage 0 approval');
  }
  return {
    candidate: {
      candidateId: 'candidate-stage0-run-assessment-fixture',
      projectWalletId: fixtureProjectWalletId,
      approvedByTenantId: fixtureTenantId,
      state: 'ISSUED',
      runId: fixtureRunId,
      projectWalletAddress: fixtureProjectWalletAddress,
      reviewDigest: priorReview.reviewDigest,
      messageSha256: issued.record.approval.messageSha256,
      maxStage0DebitLamports: priorReview.budget.stage0DebitLamports,
      issuedApprovalId: approvalId,
      failureCode: null,
    },
    approval: issued.record as unknown as CappedInitialLiquidityStage0PendingApproval,
    plan,
    observed: facts,
    priorReview,
    durable: {
      projectWalletId: fixtureProjectWalletId,
      tenantId: fixtureTenantId,
      projectWalletAddress: fixtureProjectWalletAddress,
      run: { runId: fixtureRunId, isFresh: true, isClean: true },
    },
  };
}

export function createCappedInitialLiquidityStage0ReadOnlyFactsPort(
): CappedInitialLiquidityStage0ReadOnlyFactsRpc {
  return {
    getGenesisHash: async () => CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    getBalanceLamports: async () => 5_000_000_000n,
    getAccountAllocation: async () => 'UNALLOCATED',
    getLatestBlockhash: async () => ({ value: fixtureRecentBlockhash, isRecent: true }),
    getRentExemptLamports: async (kind) =>
      kind === 'SPL_LEGACY_MINT' ? fixtureMintRentLamports : fixtureAtaRentLamports,
    getFeeLamportsForMessage: async () => fixtureFeeLamports,
  };
}

export function createCappedInitialLiquidityStage0RevalidationPort(
  work: CappedInitialLiquidityStage0TrustedApprovedMessageWork,
  currentUnixMs: bigint,
): CappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort {
  return {
    getCurrentUnixMs: async () => currentUnixMs,
    getGenesisHash: async () => CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    getSignerPublicAddress: async () => work.durable.projectWalletAddress,
    getWalletBalanceLamports: async () => 5_000_000_000n,
    getAccountAllocation: async () => 'UNALLOCATED',
    getRentExemptLamports: async (kind) =>
      kind === 'SPL_LEGACY_MINT' ? fixtureMintRentLamports : fixtureAtaRentLamports,
    getFeeLamportsForMessage: async () => fixtureFeeLamports,
    isBlockhashStillValid: async () => true,
  };
}
