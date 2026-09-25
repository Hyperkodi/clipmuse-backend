import { randomUUID } from 'node:crypto';
import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disconnectPrisma, getPrisma } from '../src/ledger/prisma.js';
import {
  createPrismaCappedInitialLiquidityStage0ApprovalService,
  type CappedInitialLiquidityStage0ReviewedApprovalInput,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalStore.js';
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
  buildCappedInitialLiquidityTestMintSetupPlan,
  deriveCappedInitialLiquidityTestMintAddress,
  type CappedInitialLiquidityTestMintSetupPlan,
} from '../src/devnet/cappedInitialLiquidityTestMintPlan.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../src/devnet/cappedInitialLiquidityPolicy.js';
import {
  canRunStage0ApprovalDatabaseIntegrationTests,
  STAGE0_APPROVAL_DATABASE_SCRATCH_MARKER,
} from './helpers/stage0ApprovalDatabaseIntegration.js';

// This suite creates and deletes only rows with its own random IDs. It stays
// skipped unless its strict local-Docker guard accepts a numeric-loopback URL,
// fixed port, exact date-suffixed scratch database, public-schema query, and
// explicit operator opt-in. Merely inheriting DATABASE_URL must never make it
// mutate a database.
const databaseUrl = process.env.DATABASE_URL;
const canMutateExplicitScratchDatabase = canRunStage0ApprovalDatabaseIntegrationTests();

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

// ATA derivation requires an on-curve owner. This fixed, test-only public key
// is deliberately known to be on curve rather than assuming arbitrary 32-byte
// fixtures are valid token-account owners.
const projectWalletAddress = 'HqznL4EpJTbWZmqqetb4sJPftBUN1s6uNdQURBAfAsBr';
const recentBlockhash = address(42);
const changedRecentBlockhash = address(43);
const runId = `stage0-store-${randomUUID().replaceAll('-', '')}`;
const testSuffix = randomUUID().replaceAll('-', '');

function safetyInput(): CappedDevnetInitialLiquidityPolicyInput {
  return {
    expectedWalletAddress: projectWalletAddress,
    actualWalletAddress: projectWalletAddress,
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
  const disposableTokenMint = await deriveCappedInitialLiquidityTestMintAddress(projectWalletAddress, runId);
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
      projectWalletAddress,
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

function observed(
  plan: CappedInitialLiquidityTestMintSetupPlan,
  blockhash = recentBlockhash,
): CappedInitialLiquidityStage0ObservedFacts {
  return {
    genesisHash: CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    signerPublicAddress: projectWalletAddress,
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

describe('Stage 0 approval-store test fixture', () => {
  it('uses an on-curve wallet that can derive the project token ATA', async () => {
    expect(PublicKey.isOnCurve(new PublicKey(projectWalletAddress).toBytes())).toBe(true);
    await expect(setupPlan()).resolves.toBeDefined();
  });
});

describe.skipIf(!canMutateExplicitScratchDatabase)(
  `Prisma Stage 0 approval store (requires DATABASE_URL at 127.0.0.1:55433, LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS=true, LP_SHADOW_DATABASE_TEST_MARKER=${STAGE0_APPROVAL_DATABASE_SCRATCH_MARKER}, and an exact date-suffixed scratch database)`,
  () => {
    const prisma = getPrisma(databaseUrl ?? '');
    const store = createPrismaCappedInitialLiquidityStage0ApprovalService(prisma);
    const approvalIds: string[] = [];
    let tenantId = '';
    let projectWalletId = '';
    let reviewedInput: CappedInitialLiquidityStage0ReviewedApprovalInput;

    async function cleanupOnlyThisSuiteRows(): Promise<void> {
      await prisma.$transaction(async (transaction) => {
        for (const approvalId of approvalIds) {
          // Parent/child deferred integrity triggers require the pair to be
          // removed in one transaction. Every predicate is a suite-owned ID.
          await transaction.$executeRaw`
            DELETE FROM "CappedDevnetStage0ApprovalConsumption"
            WHERE "approvalId" = ${approvalId}
          `;
          await transaction.$executeRaw`
            DELETE FROM "CappedDevnetStage0Approval"
            WHERE "approvalId" = ${approvalId}
          `;
        }
      });
    }

    beforeAll(async () => {
      const tenant = await prisma.tenant.create({
        data: {
          externalUserId: `stage0-approval-store-user-${testSuffix}`,
          telegramChatId: `stage0-approval-store-chat-${testSuffix}`,
          label: 'Stage 0 Approval Store Scratch Test',
        },
      });
      tenantId = tenant.id;
      const wallet = await prisma.projectWallet.create({
        data: {
          tenantId,
          publicKey: projectWalletAddress,
          withdrawalAddress: 'STAGE0_APPROVAL_STORE_WITHDRAWAL',
          keyCiphertext: Uint8Array.of(1),
          encryptedDataKey: Uint8Array.of(2),
          kmsKeyId: 'test-only-no-signer',
        },
      });
      projectWalletId = wallet.id;
      const plan = await setupPlan();
      const facts = observed(plan);
      reviewedInput = {
        projectWalletId,
        approvedByTenantId: tenantId,
        plan,
        observed: facts,
        priorReview: await readyReview(plan, facts),
      };
    });

    afterAll(async () => {
      try {
        await cleanupOnlyThisSuiteRows();
        if (projectWalletId.length > 0) {
          await prisma.projectWallet.deleteMany({ where: { id: projectWalletId } });
        }
        if (tenantId.length > 0) {
          await prisma.tenant.deleteMany({ where: { id: tenantId } });
        }
      } finally {
        await disconnectPrisma();
      }
    });

    it('blocks changed facts before claim, then recovers a claimed approval after facts change and tenant suspension', async () => {
      const issued = await store.issueReviewed(reviewedInput);
      expect(issued.status).toBe('ISSUED');
      const approvalId = issued.record?.approval.approvalId;
      if (approvalId === undefined) throw new Error('expected a server-generated approval identifier');
      approvalIds.push(approvalId);

      const changedFacts = observed(reviewedInput.plan, changedRecentBlockhash);
      const changedReview = await readyReview(reviewedInput.plan, changedFacts);
      const mismatched = await store.claimReviewed({
        ...reviewedInput,
        approvalId,
        observed: changedFacts,
        priorReview: changedReview,
      });
      expect(mismatched.status).toBe('BLOCKED');
      expect(mismatched.blockers.map((blocker) => blocker.code)).toContain('REVIEWED_APPROVAL_SCOPE_MISMATCH');

      const claims = await Promise.all(
        Array.from({ length: 12 }, () => store.claimReviewed({ ...reviewedInput, approvalId })),
      );
      const claimed = claims.filter((result) => result.status === 'CLAIMED');
      expect(claimed).toHaveLength(1);
      expect(claims.filter((result) => result.status === 'BLOCKED')).toHaveLength(11);

      // The observed message can change after the one-use claim. Re-running
      // claim with it still refuses the altered scope, but terminal recovery
      // below intentionally accepts no plan/facts at all.
      const changedAfterClaim = await store.claimReviewed({
        ...reviewedInput,
        approvalId,
        observed: changedFacts,
        priorReview: changedReview,
      });
      expect(changedAfterClaim.status).toBe('BLOCKED');
      expect(changedAfterClaim.blockers.map((blocker) => blocker.code)).toContain('REVIEWED_APPROVAL_SCOPE_MISMATCH');

      // A suspension must prevent a new issue/claim but must not strand an
      // already claimed approval in CONSUMING. No signer is involved here.
      await prisma.tenant.update({ where: { id: tenantId }, data: { status: 'SUSPENDED' } });
      const terminal = await store.failClaimed({
        projectWalletId,
        approvedByTenantId: tenantId,
        approvalId,
        failureCode: 'WORKER_ABORTED_OR_UNKNOWN',
      });
      expect(terminal.status).toBe('TERMINAL_RECORDED');
      expect(terminal.record).toMatchObject({
        state: 'FAILED',
        revision: 2n,
        failureCode: 'WORKER_ABORTED_OR_UNKNOWN',
      });

      const consumptionRows = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::BIGINT AS "count"
        FROM "CappedDevnetStage0ApprovalConsumption"
        WHERE "approvalId" = ${approvalId}
      `;
      expect(consumptionRows[0]?.count).toBe(1n);
    });
  },
);
