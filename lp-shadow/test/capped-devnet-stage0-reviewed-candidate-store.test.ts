import { randomBytes, randomUUID } from 'node:crypto';
import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createPrismaCappedInitialLiquidityStage0ApprovalService,
  type CappedInitialLiquidityStage0ApprovalService,
  type CappedInitialLiquidityStage0ApprovalStoreResult,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalStore.js';
import {
  createPrismaCappedInitialLiquidityStage0ReviewedCandidateService,
  type CappedInitialLiquidityStage0TrustedReviewedCandidateInput,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidateStore.js';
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
import { disconnectPrisma, getPrisma } from '../src/ledger/prisma.js';
import {
  canRunStage0ReviewedCandidateDatabaseIntegrationTests,
  STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_MARKER,
} from './helpers/stage0ReviewedCandidateDatabaseIntegration.js';

// This suite is deliberately isolated from both the legacy database suites
// and the approval-store integration test. It creates only unique rows, never
// truncates a table, and is skipped unless all three independent guards name
// the numeric-loopback local Docker endpoint, fixed port, public-schema query,
// and exact disposable database. Reviewed candidates are intentionally
// immutable audit evidence, so successful lifecycle rows are left for the
// scratch database to be discarded as a whole.
const databaseUrl = process.env.DATABASE_URL;
const canMutateExplicitScratchDatabase = canRunStage0ReviewedCandidateDatabaseIntegrationTests();

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

function testOnlyOnCurvePublicAddress(): string {
  // A public key is all ATA derivation needs. Keep trying independently random
  // 32-byte values until one is on curve; this never creates or holds a keypair.
  for (let attempt = 0; attempt < 128; attempt += 1) {
    const candidate = randomBytes(32);
    if (PublicKey.isOnCurve(candidate)) return new PublicKey(candidate).toBase58();
  }
  throw new Error('could not create an on-curve public-address test fixture');
}

const recentBlockhash = address(71);
const testSuffix = randomUUID().replaceAll('-', '');

type ScratchFixture = Readonly<{
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  input: CappedInitialLiquidityStage0TrustedReviewedCandidateInput;
}>;

function safetyInput(
  projectWalletAddress: string,
  runId: string,
): CappedDevnetInitialLiquidityPolicyInput {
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

async function setupPlan(
  projectWalletAddress: string,
  runId: string,
): Promise<CappedInitialLiquidityTestMintSetupPlan> {
  const disposableTokenMint = await deriveCappedInitialLiquidityTestMintAddress(projectWalletAddress, runId);
  const blueprintReport = buildCappedInitialLiquidityProxyPlan({
    safetyReport: assessCappedDevnetInitialLiquiditySafety(safetyInput(projectWalletAddress, runId)),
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
  projectWalletAddress: string,
  runId: string,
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

function failClosedApprovalService(onIssue: () => void): CappedInitialLiquidityStage0ApprovalService {
  const blockedResult = (): CappedInitialLiquidityStage0ApprovalStoreResult => Object.freeze({
    status: 'BLOCKED',
    record: null,
    blockers: Object.freeze([Object.freeze({
      code: 'APPROVAL_PERSISTENCE_FAILED',
      message: 'Test-only injected issuer refusal.',
    })]),
  });
  const unexpected = async (): Promise<CappedInitialLiquidityStage0ApprovalStoreResult> => {
    throw new Error('candidate confirmation must not claim, consume, or fail an approval');
  };
  return Object.freeze({
    issueReviewed: async () => {
      onIssue();
      return blockedResult();
    },
    claimReviewed: unexpected,
    consumeClaimed: unexpected,
    failClaimed: unexpected,
  });
}

describe('Stage 0 reviewed-candidate store test fixture', () => {
  it('uses an on-curve public address only as non-signing test data', () => {
    const testOnlyAddress = new PublicKey(testOnlyOnCurvePublicAddress());
    expect(PublicKey.isOnCurve(testOnlyAddress.toBytes())).toBe(true);
  });
});

describe.skipIf(!canMutateExplicitScratchDatabase)(
  `Prisma Stage 0 reviewed-candidate store (requires a loopback DATABASE_URL, LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS=true, LP_SHADOW_DATABASE_TEST_MARKER=${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_MARKER}, and a scratch-named database)`,
  () => {
    let prisma: ReturnType<typeof getPrisma> | null = null;

    function activePrisma(): ReturnType<typeof getPrisma> {
      if (prisma === null) throw new Error('reviewed-candidate scratch Prisma client was not initialized');
      return prisma;
    }

    beforeAll(() => {
      if (databaseUrl === undefined || databaseUrl.length === 0) {
        throw new Error('reviewed-candidate scratch suite requires DATABASE_URL after its safety gate passes');
      }
      // Keep skipped suites client-free. The helper above allows only the
      // disposable loopback Docker database with all explicit opt-ins set.
      prisma = getPrisma(databaseUrl);
    });

    async function createFixture(label: string): Promise<ScratchFixture> {
      const prisma = activePrisma();
      // This creates only a random public-address fixture. The test never
      // signs, sends, queries RPC, or reads a real wallet.
      const projectWalletAddress = testOnlyOnCurvePublicAddress();
      const runId = `candidate-${label}-${randomUUID().replaceAll('-', '')}`;
      const tenant = await prisma.tenant.create({
        data: {
          externalUserId: `stage0-candidate-user-${label}-${testSuffix}`,
          telegramChatId: `stage0-candidate-chat-${label}-${testSuffix}`,
          label: 'Stage 0 Candidate Store Scratch Test',
        },
      });
      const wallet = await prisma.projectWallet.create({
        data: {
          tenantId: tenant.id,
          publicKey: projectWalletAddress,
          withdrawalAddress: `STAGE0_CANDIDATE_WITHDRAWAL_${label}_${testSuffix}`,
          keyCiphertext: Uint8Array.of(1),
          encryptedDataKey: Uint8Array.of(2),
          kmsKeyId: 'test-only-no-signer',
        },
      });
      const plan = await setupPlan(projectWalletAddress, runId);
      const facts = observed(plan, projectWalletAddress, runId);
      return Object.freeze({
        tenantId: tenant.id,
        projectWalletId: wallet.id,
        projectWalletAddress,
        input: Object.freeze({
          projectWalletId: wallet.id,
          approvedByTenantId: tenant.id,
          plan,
          observed: facts,
          priorReview: await readyReview(plan, facts),
        }),
      });
    }

    afterAll(async () => {
      // Do not issue global deletes or attempt to delete reviewed candidates:
      // their database migration intentionally prohibits deletion. All row
      // IDs are unique to this suite and the entire guarded DB is disposable.
      if (prisma !== null) await disconnectPrisma();
    });

    it('creates, lists, gets, confirms, and exactly binds one durable approval', async () => {
      const prisma = activePrisma();
      const fixture = await createFixture('issued');
      const candidates = createPrismaCappedInitialLiquidityStage0ReviewedCandidateService(
        prisma,
        createPrismaCappedInitialLiquidityStage0ApprovalService(prisma),
      );

      const created = await candidates.createTrustedReviewedCandidate(fixture.input);
      expect(created.status).toBe('CREATED');
      expect(created.candidate).toMatchObject({
        projectWalletAddress: fixture.projectWalletAddress,
        state: 'PENDING_CONFIRMATION',
        issuedApprovalId: null,
        failureCode: null,
      });
      if (created.candidate === null) throw new Error('expected a created candidate preview');

      const listed = await candidates.listActiveReviewedCandidates(fixture.tenantId);
      expect(listed.status).toBe('LISTED');
      expect(listed.candidates).toHaveLength(1);
      expect(listed.candidates[0]).toMatchObject({ candidateId: created.candidate.candidateId });

      const fetched = await candidates.getActiveReviewedCandidate({
        tenantId: fixture.tenantId,
        candidateId: created.candidate.candidateId,
      });
      expect(fetched).toMatchObject({ status: 'PENDING_CONFIRMATION', candidate: { candidateId: created.candidate.candidateId } });

      const wrongDigest = await candidates.confirmReviewedCandidate({
        tenantId: fixture.tenantId,
        candidateId: created.candidate.candidateId,
        expectedReviewDigest: `sha256:${'0'.repeat(64)}`,
      });
      expect(wrongDigest.status).toBe('BLOCKED');
      expect(wrongDigest.blockers.map((blocker) => blocker.code)).toContain('CANDIDATE_REVIEW_DIGEST_MISMATCH');

      const confirmed = await candidates.confirmReviewedCandidate({
        tenantId: fixture.tenantId,
        candidateId: created.candidate.candidateId,
        expectedReviewDigest: created.candidate.reviewDigest,
      });
      expect(confirmed.status).toBe('ISSUED');
      expect(confirmed.candidate).toMatchObject({
        candidateId: created.candidate.candidateId,
        state: 'ISSUED',
        reviewDigest: created.candidate.reviewDigest,
        messageSha256: created.candidate.messageSha256,
      });
      if (confirmed.candidate?.issuedApprovalId === null || confirmed.candidate === null) {
        throw new Error('expected the exact issued approval identifier');
      }

      const exactRows = await prisma.$queryRaw<Array<{
        candidateState: string;
        candidateRevision: bigint;
        issuedApprovalId: string | null;
        approvalId: string | null;
        approvalState: string | null;
        candidateProjectWalletId: string;
        approvalProjectWalletId: string | null;
        candidateTenantId: string;
        approvalTenantId: string | null;
        candidateRunId: string;
        approvalRunId: string | null;
        candidateAddress: string;
        approvalAddress: string | null;
        candidateReviewDigest: string;
        approvalReviewDigest: string | null;
        candidateMessageSha256: string;
        approvalMessageSha256: string | null;
        candidateMaxDebit: bigint;
        approvalMaxDebit: bigint | null;
      }>>`
        SELECT
          candidate."state" AS "candidateState",
          candidate."revision" AS "candidateRevision",
          candidate."issuedApprovalId" AS "issuedApprovalId",
          approval."approvalId" AS "approvalId",
          approval."state" AS "approvalState",
          candidate."projectWalletId" AS "candidateProjectWalletId",
          approval."projectWalletId" AS "approvalProjectWalletId",
          candidate."approvedByTenantId" AS "candidateTenantId",
          approval."approvedByTenantId" AS "approvalTenantId",
          candidate."runId" AS "candidateRunId",
          approval."runId" AS "approvalRunId",
          candidate."projectWalletAddress" AS "candidateAddress",
          approval."projectWalletAddress" AS "approvalAddress",
          candidate."reviewDigest" AS "candidateReviewDigest",
          approval."reviewDigest" AS "approvalReviewDigest",
          candidate."messageSha256" AS "candidateMessageSha256",
          approval."messageSha256" AS "approvalMessageSha256",
          candidate."maxStage0DebitLamports" AS "candidateMaxDebit",
          approval."maxStage0DebitLamports" AS "approvalMaxDebit"
        FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
        LEFT JOIN "CappedDevnetStage0Approval" AS approval
          ON approval."approvalId" = candidate."issuedApprovalId"
        WHERE candidate."candidateId" = ${created.candidate.candidateId}
      `;
      expect(exactRows).toHaveLength(1);
      expect(exactRows[0]).toMatchObject({
        candidateState: 'ISSUED',
        candidateRevision: 2n,
        issuedApprovalId: confirmed.candidate.issuedApprovalId,
        approvalId: confirmed.candidate.issuedApprovalId,
        approvalState: 'PENDING',
        candidateProjectWalletId: fixture.projectWalletId,
        approvalProjectWalletId: fixture.projectWalletId,
        candidateTenantId: fixture.tenantId,
        approvalTenantId: fixture.tenantId,
        candidateRunId: created.candidate.runId,
        approvalRunId: created.candidate.runId,
        candidateAddress: fixture.projectWalletAddress,
        approvalAddress: fixture.projectWalletAddress,
        candidateReviewDigest: created.candidate.reviewDigest,
        approvalReviewDigest: created.candidate.reviewDigest,
        candidateMessageSha256: created.candidate.messageSha256,
        approvalMessageSha256: created.candidate.messageSha256,
        candidateMaxDebit: BigInt(created.candidate.maxStage0DebitLamports),
        approvalMaxDebit: BigInt(created.candidate.maxStage0DebitLamports),
      });

      const approvalCount = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::BIGINT AS "count"
        FROM "CappedDevnetStage0Approval"
        WHERE "projectWalletId" = ${fixture.projectWalletId}
          AND "runId" = ${created.candidate.runId}
      `;
      expect(approvalCount[0]?.count).toBe(1n);

      const replay = await candidates.confirmReviewedCandidate({
        tenantId: fixture.tenantId,
        candidateId: created.candidate.candidateId,
        expectedReviewDigest: created.candidate.reviewDigest,
      });
      expect(replay).toMatchObject({ status: 'ISSUED', candidate: { issuedApprovalId: confirmed.candidate.issuedApprovalId } });
      expect((await candidates.listActiveReviewedCandidates(fixture.tenantId)).candidates).toHaveLength(0);
    });

    it('refuses a candidate when any earlier approval already occupies its wallet/run', async () => {
      const prisma = activePrisma();
      const fixture = await createFixture('preapproved');
      // Exercise the availability edge specifically: the historical approval
      // has the same wallet/run but a different fresh review/blockhash scope.
      // The candidate must not be created just because it cannot find an exact
      // matching candidate row for that old approval.
      const differentBlockhash = address(72);
      const earlierFacts: CappedInitialLiquidityStage0ObservedFacts = {
        ...fixture.input.observed,
        quote: { ...fixture.input.observed.quote, blockhash: differentBlockhash },
        recentBlockhash: { value: differentBlockhash, isRecent: true },
      };
      const earlierReview = await readyReview(fixture.input.plan, earlierFacts);
      const approvalService = createPrismaCappedInitialLiquidityStage0ApprovalService(prisma);
      const earlierApproval = await approvalService.issueReviewed({
        ...fixture.input,
        observed: earlierFacts,
        priorReview: earlierReview,
      });
      expect(earlierApproval.status).toBe('ISSUED');
      if (earlierApproval.record === null) throw new Error('expected pre-existing durable approval');
      expect(earlierApproval.record.approval.reviewDigest).not.toBe(fixture.input.priorReview.reviewDigest);

      const candidates = createPrismaCappedInitialLiquidityStage0ReviewedCandidateService(
        prisma,
        approvalService,
      );
      const created = await candidates.createTrustedReviewedCandidate(fixture.input);
      expect(created.status).toBe('BLOCKED');
      expect(created.blockers.map((blocker) => blocker.code)).toContain('CANDIDATE_RUN_ALREADY_APPROVED');

      const candidateCount = await prisma.$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::BIGINT AS "count"
        FROM "CappedDevnetStage0ReviewedCandidate"
        WHERE "projectWalletId" = ${fixture.projectWalletId}
          AND "runId" = ${fixture.input.plan.runId}
      `;
      expect(candidateCount[0]?.count).toBe(0n);
    });

    it('leaves an issuer refusal fail-closed without creating an approval or retrying', async () => {
      const prisma = activePrisma();
      const fixture = await createFixture('failclosed');
      let issueCalls = 0;
      const candidates = createPrismaCappedInitialLiquidityStage0ReviewedCandidateService(
        prisma,
        failClosedApprovalService(() => { issueCalls += 1; }),
      );

      const created = await candidates.createTrustedReviewedCandidate(fixture.input);
      expect(created.status).toBe('CREATED');
      if (created.candidate === null) throw new Error('expected a created candidate preview');

      const firstConfirm = await candidates.confirmReviewedCandidate({
        tenantId: fixture.tenantId,
        candidateId: created.candidate.candidateId,
        expectedReviewDigest: created.candidate.reviewDigest,
      });
      expect(firstConfirm).toMatchObject({
        status: 'ISSUING',
        candidate: { candidateId: created.candidate.candidateId, issuedApprovalId: null },
      });
      expect(issueCalls).toBe(1);

      const replay = await candidates.confirmReviewedCandidate({
        tenantId: fixture.tenantId,
        candidateId: created.candidate.candidateId,
        expectedReviewDigest: created.candidate.reviewDigest,
      });
      expect(replay).toMatchObject({ status: 'ISSUING', candidate: { candidateId: created.candidate.candidateId } });
      expect(issueCalls).toBe(1);

      const rows = await prisma.$queryRaw<Array<{
        state: string;
        issuedApprovalId: string | null;
        approvalCount: bigint;
      }>>`
        SELECT
          candidate."state" AS "state",
          candidate."issuedApprovalId" AS "issuedApprovalId",
          COUNT(approval."approvalId")::BIGINT AS "approvalCount"
        FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
        LEFT JOIN "CappedDevnetStage0Approval" AS approval
          ON approval."projectWalletId" = candidate."projectWalletId"
          AND approval."approvedByTenantId" = candidate."approvedByTenantId"
          AND approval."runId" = candidate."runId"
          AND approval."projectWalletAddress" = candidate."projectWalletAddress"
          AND approval."reviewDigest" = candidate."reviewDigest"
          AND approval."messageSha256" = candidate."messageSha256"
          AND approval."maxStage0DebitLamports" = candidate."maxStage0DebitLamports"
        WHERE candidate."candidateId" = ${created.candidate.candidateId}
        GROUP BY candidate."candidateId", candidate."state", candidate."issuedApprovalId"
      `;
      expect(rows).toEqual([{ state: 'ISSUING', issuedApprovalId: null, approvalCount: 0n }]);
    });
  },
);
