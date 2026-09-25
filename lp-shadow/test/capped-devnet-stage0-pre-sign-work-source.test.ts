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
  issueCappedInitialLiquidityStage0Approval,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalState.js';
import {
  approvalFromCappedInitialLiquidityStage0ReviewedScope,
  prepareCappedInitialLiquidityStage0Approval,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalPreparation.js';
import {
  createCappedInitialLiquidityStage0PreSignReadiness,
  type CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort,
  type CappedInitialLiquidityStage0TrustedPreSignWork,
} from '../src/devnet/cappedInitialLiquidityStage0PreSignReadiness.js';
import {
  createPrismaCappedInitialLiquidityStage0PreSignWorkSource,
  type CappedInitialLiquidityStage0PreSignWorkLocator,
  type CappedInitialLiquidityStage0PreSignWorkReadOnlyQueryPort,
} from '../src/devnet/cappedInitialLiquidityStage0PreSignWorkSource.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
  reviewCappedInitialLiquidityStage0,
  type CappedInitialLiquidityStage0ObservedFacts,
} from '../src/devnet/cappedInitialLiquidityStage0Review.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
  issueCappedInitialLiquidityStage0RunReadiness,
  persistenceForCappedInitialLiquidityStage0RunReadiness,
} from '../src/devnet/cappedInitialLiquidityStage0RunReadiness.js';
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
  digestCappedInitialLiquidityStage0ReviewedCandidateInput,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidatePayload.js';

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

const projectWalletAddress = address(91);
const recentBlockhash = address(102);
const locator: CappedInitialLiquidityStage0PreSignWorkLocator = Object.freeze({
  candidateId: 'candidate_stage0_pre_sign_work_source_test',
  approvalId: 'approval_stage0_pre_sign_work_source_test',
  projectWalletId: 'wallet_stage0_pre_sign_work_source_test',
  tenantId: 'tenant_stage0_pre_sign_work_source_test',
  runId: 'devnet-stage0-pre-sign-work-source-20260815-a',
});
const issuedAtUnixMs = 1_000n;
const databaseNowUnixMs = 2_000n;
const mintRentLamports = 1_461_600n;
const ataRentLamports = 2_039_280n;
const feeLamports = 5_000n;

function date(unixMs: bigint): Date {
  return new Date(Number(unixMs));
}

function safetyInput(): CappedDevnetInitialLiquidityPolicyInput {
  return {
    expectedWalletAddress: projectWalletAddress,
    actualWalletAddress: projectWalletAddress,
    runId: locator.runId,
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
    projectWalletAddress,
    locator.runId,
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
      projectWalletAddress,
      disposableTokenLifecycle: 'CREATE_FRESH_IN_RUN',
      legs: [
        {
          role: 'DISPOSABLE_TEST_TOKEN',
          mint: disposableTokenMint,
          amountAtomic: CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
        },
        { role: 'WRAPPED_SOL', mint: NATIVE_MINT.toBase58(), amountAtomic: 2_000_000_000n },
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
    signerPublicAddress: projectWalletAddress,
    run: { runId: locator.runId, isFresh: true, isClean: true },
    mint: { address: plan.mint.address, isUnallocated: true },
    projectTokenAta: { address: plan.projectTokenAta.address, isUnallocated: true },
    walletBalanceLamports: 5_000_000_000n,
    quote: {
      mintAccountRentLamports: mintRentLamports,
      projectTokenAtaRentLamports: ataRentLamports,
      feeLamports,
      blockhash: recentBlockhash,
    },
    recentBlockhash: { value: recentBlockhash, isRecent: true },
  };
}

async function buildFixture() {
  const plan = await setupPlan();
  const facts = observed(plan);
  const priorReview = await reviewCappedInitialLiquidityStage0({ plan, observed: facts });
  if (priorReview.status !== 'READY_FOR_HUMAN_REVIEW') throw new Error('expected ready review');
  const input = { plan, observed: facts, priorReview };
  const prepared = await prepareCappedInitialLiquidityStage0Approval(input);
  if (prepared.status !== 'READY' || prepared.scope === null) throw new Error('expected prepared approval scope');
  const reviewedInputJson = serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  const reviewedInputDigest = digestCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  if (reviewedInputJson === null || reviewedInputDigest === null) throw new Error('expected canonical candidate input');

  const approvalPayload = approvalFromCappedInitialLiquidityStage0ReviewedScope(
    prepared.scope,
    locator.approvalId,
    issuedAtUnixMs + 60_000n,
  );
  if (approvalPayload === null) throw new Error('expected approval payload');
  const issuedApproval = issueCappedInitialLiquidityStage0Approval({
    approval: approvalPayload,
    nowUnixMs: issuedAtUnixMs,
  });
  if (issuedApproval.status !== 'ISSUED' || issuedApproval.record === null) {
    throw new Error('expected issued approval');
  }

  const issuedReadiness = issueCappedInitialLiquidityStage0RunReadiness({
    evidence: {
      schemaVersion: 1,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
      readinessId: 'readiness_stage0_pre_sign_work_source_test',
      tenantId: locator.tenantId,
      projectWalletId: locator.projectWalletId,
      projectWalletAddress,
      runId: locator.runId,
      freshAtAssessment: true,
      cleanAtAssessment: true,
      assessmentDigest: `sha256:${'a'.repeat(64)}`,
      assessedAtUnixMs: issuedAtUnixMs,
      issuedAtUnixMs,
      expiresAtUnixMs: issuedAtUnixMs + 120_000n,
    },
    nowUnixMs: issuedAtUnixMs,
  });
  if (issuedReadiness.status !== 'READY' || issuedReadiness.record === null) {
    throw new Error('expected issued readiness');
  }
  const readiness = persistenceForCappedInitialLiquidityStage0RunReadiness(issuedReadiness.record);
  if (readiness === null) throw new Error('expected readiness persistence shape');

  const row = {
    databaseNow: date(databaseNowUnixMs),

    candidateId: locator.candidateId,
    candidateSchemaVersion: 1,
    candidateProjectWalletId: locator.projectWalletId,
    candidateTenantId: locator.tenantId,
    candidateReviewedInputDigest: reviewedInputDigest,
    candidateReviewedInputJson: reviewedInputJson,
    candidateRunId: locator.runId,
    candidateProjectWalletAddress: projectWalletAddress,
    candidateReviewDigest: prepared.scope.reviewDigest,
    candidateMessageSha256: prepared.scope.messageSha256,
    candidateMaxStage0DebitLamports: prepared.scope.maxStage0DebitLamports,
    candidateExpiresAt: date(issuedAtUnixMs + 300_000n),
    candidateState: 'ISSUED',
    candidateRevision: 2n,
    candidateCreatedAt: date(issuedAtUnixMs),
    candidateStateChangedAt: date(issuedAtUnixMs + 1n),
    candidateIssuanceAttemptId: 'issuance_stage0_pre_sign_work_source_test',
    candidateIssuedApprovalId: locator.approvalId,
    candidateFailureCode: null,

    approvalId: locator.approvalId,
    approvalSchemaVersion: 1,
    approvalProjectWalletId: locator.projectWalletId,
    approvalTenantId: locator.tenantId,
    approvalDigest: issuedApproval.record.approvalDigest,
    approvalRunId: locator.runId,
    approvalProjectWalletAddress: projectWalletAddress,
    approvalReviewDigest: prepared.scope.reviewDigest,
    approvalMessageSha256: prepared.scope.messageSha256,
    approvalMaxStage0DebitLamports: prepared.scope.maxStage0DebitLamports,
    approvalExpiresAt: date(issuedAtUnixMs + 60_000n),
    approvalState: 'PENDING',
    approvalRevision: 0n,
    approvalIssuedAt: date(issuedAtUnixMs),
    approvalStateChangedAt: date(issuedAtUnixMs),
    approvalConsumptionId: null,
    approvalFailureCode: null,

    readinessId: readiness.readinessId,
    readinessSchemaVersion: readiness.schemaVersion,
    readinessProjectWalletId: readiness.projectWalletId,
    readinessTenantId: readiness.tenantId,
    readinessAssessmentDigest: readiness.assessmentDigest,
    readinessEvidenceCanonicalJson: readiness.evidenceCanonicalJson,
    readinessEvidenceDigest: readiness.evidenceDigest,
    readinessRunId: readiness.runId,
    readinessProjectWalletAddress: readiness.projectWalletAddress,
    readinessAssessedAt: date(readiness.assessedAtUnixMs),
    readinessIssuedAt: date(readiness.issuedAtUnixMs),
    readinessExpiresAt: date(readiness.expiresAtUnixMs),
    readinessState: readiness.state,
    readinessRevision: readiness.revision,
    readinessStateChangedAt: date(readiness.stateChangedAtUnixMs),
    readinessRevocationCode: readiness.revocationCode,

    walletId: locator.projectWalletId,
    walletTenantId: locator.tenantId,
    walletPublicAddress: projectWalletAddress,
    activeTenantId: locator.tenantId,
    activeTenantStatus: 'ACTIVE',
  };
  return { row, plan, facts, priorReview };
}

type QueryCall = Readonly<{
  strings: readonly string[];
  values: readonly unknown[];
}>;

function queryPortFor(
  rows: readonly unknown[],
  calls: QueryCall[],
  error: Error | null = null,
): CappedInitialLiquidityStage0PreSignWorkReadOnlyQueryPort {
  return {
    async $queryRaw<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T> {
      calls.push(Object.freeze({ strings: Object.freeze([...strings]), values: Object.freeze([...values]) }));
      if (error !== null) throw error;
      return rows as T;
    },
  } as unknown as CappedInitialLiquidityStage0PreSignWorkReadOnlyQueryPort;
}

function revalidationPort(): CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort {
  return {
    getCurrentUnixMs: async () => databaseNowUnixMs,
    getGenesisHash: async () => CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    getSignerPublicAddress: async () => projectWalletAddress,
    getWalletBalanceLamports: async () => 5_000_000_000n,
    getAccountAllocation: async () => 'UNALLOCATED',
    getRentExemptLamports: async (kind) => kind === 'SPL_LEGACY_MINT' ? mintRentLamports : ataRentLamports,
    getFeeLamportsForMessage: async () => feeLamports,
    isBlockhashStillValid: async () => true,
  };
}

describe('private Stage 0 pre-sign work source', () => {
  it('loads one exact durable tuple, exposes only trusted-work fields, and hands valid work to the pure readiness gate', async () => {
    const fixture = await buildFixture();
    const calls: QueryCall[] = [];
    const source = createPrismaCappedInitialLiquidityStage0PreSignWorkSource(
      locator,
      queryPortFor([fixture.row], calls),
    );

    const work = await source.loadTrustedStage0PreSignWork();

    expect(work).not.toBeNull();
    expect(Object.keys(work ?? {}).sort()).toEqual([
      'approval', 'candidate', 'durable', 'observed', 'plan', 'priorReview',
    ]);
    expect(work).toMatchObject({
      candidate: {
        candidateId: locator.candidateId,
        issuedApprovalId: locator.approvalId,
        projectWalletId: locator.projectWalletId,
        approvedByTenantId: locator.tenantId,
        runId: locator.runId,
        state: 'ISSUED',
      },
      approval: { state: 'PENDING', revision: 0n, consumptionId: null, failureCode: null },
      durable: {
        projectWalletId: locator.projectWalletId,
        tenantId: locator.tenantId,
        projectWalletAddress,
        run: { runId: locator.runId, isFresh: true, isClean: true },
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.values).toEqual([
      locator.candidateId,
      locator.projectWalletId,
      locator.tenantId,
      locator.runId,
      locator.approvalId,
      locator.approvalId,
    ]);
    expect(calls[0]?.strings.join('')).toContain('LIMIT 2');

    const gate = createCappedInitialLiquidityStage0PreSignReadiness(source, revalidationPort());
    await expect(gate.assessTrustedPreSignReadiness()).resolves.toEqual({
      status: 'READY_FOR_FUTURE_SIGNER',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      blockers: [],
    });
  });

  it('does not treat an ISSUED candidate review-card expiry as the approval or readiness expiry', async () => {
    const fixture = await buildFixture();
    const calls: QueryCall[] = [];
    const source = createPrismaCappedInitialLiquidityStage0PreSignWorkSource(
      locator,
      queryPortFor([{ ...fixture.row, candidateExpiresAt: date(1_500n) }], calls),
    );

    await expect(source.loadTrustedStage0PreSignWork()).resolves.not.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('fails closed for noncanonical candidate data, state/expiry/scope mismatches, inactive ownership, and readiness corruption', async () => {
    const fixture = await buildFixture();
    const invalidDigest = `sha256:${'b'.repeat(64)}`;
    const cases: ReadonlyArray<Readonly<{ label: string; row: Record<string, unknown> }>> = [
      { label: 'candidate state', row: { ...fixture.row, candidateState: 'ISSUING' } },
      { label: 'candidate revision', row: { ...fixture.row, candidateRevision: 1n } },
      { label: 'candidate issued link', row: { ...fixture.row, candidateIssuedApprovalId: 'approval_other' } },
      { label: 'candidate canonical JSON', row: { ...fixture.row, candidateReviewedInputJson: `${fixture.row.candidateReviewedInputJson} ` } },
      { label: 'candidate input digest', row: { ...fixture.row, candidateReviewedInputDigest: invalidDigest } },
      { label: 'candidate reconstructed scope', row: { ...fixture.row, candidateMaxStage0DebitLamports: fixture.row.candidateMaxStage0DebitLamports + 1n } },
      { label: 'approval state', row: { ...fixture.row, approvalState: 'CONSUMING' } },
      { label: 'approval consumed field', row: { ...fixture.row, approvalConsumptionId: 'consumption_other' } },
      { label: 'approval expiry', row: { ...fixture.row, approvalExpiresAt: date(databaseNowUnixMs) } },
      { label: 'approval scope', row: { ...fixture.row, approvalReviewDigest: invalidDigest } },
      { label: 'readiness state', row: { ...fixture.row, readinessState: 'REVOKED' } },
      { label: 'readiness expiry', row: { ...fixture.row, readinessExpiresAt: date(databaseNowUnixMs) } },
      { label: 'readiness shorter than approval', row: { ...fixture.row, readinessExpiresAt: date(issuedAtUnixMs + 59_999n) } },
      { label: 'readiness canonical evidence', row: { ...fixture.row, readinessEvidenceCanonicalJson: '{}' } },
      { label: 'readiness evidence digest', row: { ...fixture.row, readinessEvidenceDigest: invalidDigest } },
      { label: 'wallet public address', row: { ...fixture.row, walletPublicAddress: address(33) } },
      { label: 'inactive tenant', row: { ...fixture.row, activeTenantStatus: 'SUSPENDED' } },
      { label: 'wrong tenant scope', row: { ...fixture.row, readinessTenantId: 'tenant_other' } },
    ];

    for (const testCase of cases) {
      const source = createPrismaCappedInitialLiquidityStage0PreSignWorkSource(
        locator,
        queryPortFor([testCase.row], []),
      );
      await expect(source.loadTrustedStage0PreSignWork(), testCase.label).resolves.toBeNull();
    }
  });

  it('fails closed for no row, ambiguous rows, query errors, invalid factory inputs, and arbitrary runtime arguments', async () => {
    const fixture = await buildFixture();
    const noRow = createPrismaCappedInitialLiquidityStage0PreSignWorkSource(locator, queryPortFor([], []));
    const ambiguous = createPrismaCappedInitialLiquidityStage0PreSignWorkSource(
      locator,
      queryPortFor([fixture.row, fixture.row], []),
    );
    const unavailable = createPrismaCappedInitialLiquidityStage0PreSignWorkSource(
      locator,
      queryPortFor([], [], new Error('read-only query failed')),
    );
    const invalidLocator = createPrismaCappedInitialLiquidityStage0PreSignWorkSource(
      { ...locator, extra: 'not allowed' },
      queryPortFor([fixture.row], []),
    );
    const invalidPort = createPrismaCappedInitialLiquidityStage0PreSignWorkSource(locator, {});
    const calls: QueryCall[] = [];
    const fixedScope = createPrismaCappedInitialLiquidityStage0PreSignWorkSource(
      locator,
      queryPortFor([fixture.row], calls),
    );

    await expect(noRow.loadTrustedStage0PreSignWork()).resolves.toBeNull();
    await expect(ambiguous.loadTrustedStage0PreSignWork()).resolves.toBeNull();
    await expect(unavailable.loadTrustedStage0PreSignWork()).resolves.toBeNull();
    await expect(invalidLocator.loadTrustedStage0PreSignWork()).resolves.toBeNull();
    await expect(invalidPort.loadTrustedStage0PreSignWork()).resolves.toBeNull();
    await expect((fixedScope.loadTrustedStage0PreSignWork as unknown as (value: unknown) => Promise<CappedInitialLiquidityStage0TrustedPreSignWork | null>)({
      candidateId: 'candidate_other',
      approvalId: 'approval_other',
    })).resolves.not.toBeNull();
    expect(calls[0]?.values).toEqual([
      locator.candidateId,
      locator.projectWalletId,
      locator.tenantId,
      locator.runId,
      locator.approvalId,
      locator.approvalId,
    ]);
  });
});
