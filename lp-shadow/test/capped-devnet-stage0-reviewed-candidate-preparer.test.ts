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
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
} from '../src/devnet/cappedInitialLiquidityStage0Review.js';
import {
  createCappedInitialLiquidityStage0ReviewedCandidatePreparer,
  type CappedInitialLiquidityStage0TrustedCandidateCreationService,
  type CappedInitialLiquidityStage0TrustedCandidateSnapshot,
  type CappedInitialLiquidityStage0TrustedCandidateSnapshotSource,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidatePreparer.js';
import type {
  CappedInitialLiquidityStage0ReviewedCandidatePreview,
  CappedInitialLiquidityStage0ReviewedCandidateResult,
  CappedInitialLiquidityStage0TrustedReviewedCandidateInput,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidateStore.js';
import type { CappedInitialLiquidityStage0ReadOnlyFactsRpc } from '../src/devnet/cappedInitialLiquidityStage0ReadOnlyFacts.js';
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

const projectWallet = address(91);
const projectWalletId = 'wallet_stage0_candidate_preparer_test';
const tenantId = 'tenant_stage0_candidate_preparer_test';
const runId = 'devnet-stage0-candidate-preparer-20260815-a';
const recentBlockhash = address(92);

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

function snapshot(plan: CappedInitialLiquidityTestMintSetupPlan): CappedInitialLiquidityStage0TrustedCandidateSnapshot {
  return {
    projectWalletId,
    tenantId,
    plan,
    signerPublicAddress: projectWallet,
    run: { runId, isFresh: true, isClean: true },
  };
}

function fakeSource(
  calls: string[],
  value: unknown,
  options: Readonly<{ throws?: boolean }> = {},
): CappedInitialLiquidityStage0TrustedCandidateSnapshotSource {
  return {
    async loadTrustedStage0CandidateSnapshot() {
      calls.push('loadTrustedStage0CandidateSnapshot');
      if (options.throws === true) throw new Error('fake snapshot source unavailable');
      return value as CappedInitialLiquidityStage0TrustedCandidateSnapshot | null;
    },
  };
}

function fakeRpc(
  calls: string[],
  overrides: Partial<CappedInitialLiquidityStage0ReadOnlyFactsRpc> = {},
): CappedInitialLiquidityStage0ReadOnlyFactsRpc {
  return {
    getGenesisHash: async () => {
      calls.push('getGenesisHash');
      return CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH;
    },
    getBalanceLamports: async () => {
      calls.push('getBalanceLamports');
      return 5_000_000_000n;
    },
    getAccountAllocation: async () => {
      calls.push('getAccountAllocation');
      return 'UNALLOCATED';
    },
    getLatestBlockhash: async () => {
      calls.push('getLatestBlockhash');
      return { value: recentBlockhash, isRecent: true };
    },
    getRentExemptLamports: async (kind) => {
      calls.push(`getRentExemptLamports:${kind}`);
      return kind === 'SPL_LEGACY_MINT' ? 1_461_600n : 2_039_280n;
    },
    getFeeLamportsForMessage: async (message) => {
      calls.push(`getFeeLamportsForMessage:${message.length}`);
      return 5_000n;
    },
    ...overrides,
  };
}

function preview(
  input: CappedInitialLiquidityStage0TrustedReviewedCandidateInput,
  changes: Partial<CappedInitialLiquidityStage0ReviewedCandidatePreview> = {},
): CappedInitialLiquidityStage0ReviewedCandidatePreview {
  const budget = input.priorReview.budget;
  return {
    candidateId: 'candidate_stage0_preparer_test',
    runId: input.plan.runId,
    projectWalletAddress: input.plan.projectWalletAddress,
    reviewDigest: input.priorReview.reviewDigest,
    messageSha256: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    maxStage0DebitLamports: budget.stage0DebitLamports.toString(),
    expiresAt: '2026-08-15T12:00:00.000Z',
    state: 'PENDING_CONFIRMATION',
    createdAt: '2026-08-15T11:55:00.000Z',
    stateChangedAt: '2026-08-15T11:55:00.000Z',
    issuedApprovalId: null,
    failureCode: null,
    reviewedDisplay: {
      deterministicMintAddress: input.plan.mint.address,
      projectTokenAtaAddress: input.plan.projectTokenAta.address,
      tokenSupplyAtomic: input.plan.mint.supplyAtomic.toString(),
      tokenDecimals: input.plan.mint.decimals,
      stage0DebitLamports: budget.stage0DebitLamports.toString(),
      futureLiquidityLamports: budget.futureLiquidityLamports.toString(),
      overallProjectedDebitLamports: budget.overallProjectedDebitLamports.toString(),
      projectedRemainingLamports: budget.projectedRemainingLamports.toString(),
      requiredMinimumReserveLamports: '2500000000',
    },
    ...changes,
  };
}

function fakeCandidateService(
  calls: CappedInitialLiquidityStage0TrustedReviewedCandidateInput[],
  outcome: (
    input: CappedInitialLiquidityStage0TrustedReviewedCandidateInput,
  ) => Promise<CappedInitialLiquidityStage0ReviewedCandidateResult>,
): CappedInitialLiquidityStage0TrustedCandidateCreationService {
  return {
    async createTrustedReviewedCandidate(input) {
      const trusted = input as CappedInitialLiquidityStage0TrustedReviewedCandidateInput;
      calls.push(trusted);
      return outcome(trusted);
    },
  };
}

function createdCandidate(
  input: CappedInitialLiquidityStage0TrustedReviewedCandidateInput,
): CappedInitialLiquidityStage0ReviewedCandidateResult {
  return { status: 'CREATED', candidate: preview(input), blockers: [] };
}

describe('capped Devnet Stage 0 reviewed-candidate preparer', () => {
  it('turns one trusted snapshot plus public facts into one no-authorization durable candidate', async () => {
    const plan = await setupPlan();
    const sourceCalls: string[] = [];
    const rpcCalls: string[] = [];
    const candidateCalls: CappedInitialLiquidityStage0TrustedReviewedCandidateInput[] = [];
    const preparer = createCappedInitialLiquidityStage0ReviewedCandidatePreparer(
      fakeSource(sourceCalls, snapshot(plan)),
      fakeRpc(rpcCalls),
      fakeCandidateService(candidateCalls, async (input) => createdCandidate(input)),
    );

    const result = await preparer.prepareTrustedReviewedCandidate();

    expect(result.status).toBe('CREATED');
    expect(result.executionAuthorization).toBe('NOT_GRANTED');
    expect(result.blockers).toEqual([]);
    expect(result.candidate).toEqual(expect.objectContaining({
      candidateId: 'candidate_stage0_preparer_test',
      runId,
      projectWalletAddress: projectWallet,
      state: 'PENDING_CONFIRMATION',
      issuedApprovalId: null,
      failureCode: null,
    }));
    expect(sourceCalls).toEqual(['loadTrustedStage0CandidateSnapshot']);
    expect(rpcCalls).toEqual(expect.arrayContaining([
      'getGenesisHash',
      'getBalanceLamports',
      'getAccountAllocation',
      'getLatestBlockhash',
      'getRentExemptLamports:SPL_LEGACY_MINT',
      'getRentExemptLamports:SPL_LEGACY_TOKEN_ACCOUNT',
    ]));
    expect(rpcCalls.some((call) => call.startsWith('getFeeLamportsForMessage:'))).toBe(true);
    expect(candidateCalls).toHaveLength(1);
    expect(Object.keys(candidateCalls[0] ?? {}).sort()).toEqual([
      'approvedByTenantId',
      'observed',
      'plan',
      'priorReview',
      'projectWalletId',
    ]);
    expect(candidateCalls[0]).toEqual(expect.objectContaining({
      projectWalletId,
      approvedByTenantId: tenantId,
      plan,
      observed: expect.objectContaining({ signerPublicAddress: projectWallet }),
      priorReview: expect.objectContaining({
        status: 'READY_FOR_HUMAN_REVIEW',
        executionAuthorization: 'NOT_GRANTED',
      }),
    }));
  });

  it('creates no candidate for invalid, absent, unavailable, or unauthorized trusted snapshots', async () => {
    const plan = await setupPlan();
    const cases: ReadonlyArray<Readonly<{
      label: string;
      source: unknown;
      expected: string;
      throws?: boolean;
    }>> = [
      { label: 'invalid source', source: {}, expected: 'SNAPSHOT_SOURCE_INVALID' },
      { label: 'absent snapshot', source: null, expected: 'SNAPSHOT_UNAVAILABLE' },
      { label: 'throwing source', source: snapshot(plan), expected: 'SNAPSHOT_UNAVAILABLE', throws: true },
      {
        label: 'unauthorized plan',
        source: {
          ...snapshot(plan),
          plan: { ...plan, executionAuthorization: 'GRANTED' },
        },
        expected: 'SNAPSHOT_INVALID',
      },
      {
        label: 'mismatched durable run',
        source: { ...snapshot(plan), run: { runId: 'other-run', isFresh: true, isClean: true } },
        expected: 'SNAPSHOT_INVALID',
      },
    ];

    for (const testCase of cases) {
      const sourceCalls: string[] = [];
      const rpcCalls: string[] = [];
      const candidateCalls: CappedInitialLiquidityStage0TrustedReviewedCandidateInput[] = [];
      const source = testCase.label === 'invalid source'
        ? testCase.source
        : fakeSource(sourceCalls, testCase.source, { throws: testCase.throws });
      const preparer = createCappedInitialLiquidityStage0ReviewedCandidatePreparer(
        source,
        fakeRpc(rpcCalls),
        fakeCandidateService(candidateCalls, async (input) => createdCandidate(input)),
      );

      const result = await preparer.prepareTrustedReviewedCandidate();

      expect(result.status, testCase.label).toBe('BLOCKED');
      expect(result.executionAuthorization, testCase.label).toBe('NOT_GRANTED');
      expect(result.candidate, testCase.label).toBeNull();
      expect(result.blockers.map((item) => item.code), testCase.label).toEqual([testCase.expected]);
      expect(candidateCalls, testCase.label).toEqual([]);
      expect(rpcCalls, testCase.label).toEqual([]);
      if (testCase.label === 'invalid source') {
        expect(sourceCalls, testCase.label).toEqual([]);
      } else {
        expect(sourceCalls, testCase.label).toEqual(['loadTrustedStage0CandidateSnapshot']);
      }
    }
  });

  it('creates no candidate when durable freshness or a public fact review is blocked', async () => {
    const plan = await setupPlan();
    const failures: ReadonlyArray<Readonly<{
      label: string;
      sourceValue: CappedInitialLiquidityStage0TrustedCandidateSnapshot;
      rpc: (calls: string[]) => CappedInitialLiquidityStage0ReadOnlyFactsRpc;
      noRpc?: boolean;
    }>> = [
      {
        label: 'stale durable run',
        sourceValue: { ...snapshot(plan), run: { runId, isFresh: false, isClean: true } },
        rpc: fakeRpc,
        noRpc: true,
      },
      {
        label: 'unavailable exact fee quote',
        sourceValue: snapshot(plan),
        rpc: (calls) => fakeRpc(calls, { getFeeLamportsForMessage: async () => null }),
      },
      {
        label: 'allocated deterministic account',
        sourceValue: snapshot(plan),
        rpc: (calls) => fakeRpc(calls, { getAccountAllocation: async () => 'ALLOCATED' }),
      },
    ];

    for (const failure of failures) {
      const rpcCalls: string[] = [];
      const candidateCalls: CappedInitialLiquidityStage0TrustedReviewedCandidateInput[] = [];
      const preparer = createCappedInitialLiquidityStage0ReviewedCandidatePreparer(
        fakeSource([], failure.sourceValue),
        failure.rpc(rpcCalls),
        fakeCandidateService(candidateCalls, async (input) => createdCandidate(input)),
      );

      const result = await preparer.prepareTrustedReviewedCandidate();

      expect(result.status, failure.label).toBe('BLOCKED');
      expect(result.candidate, failure.label).toBeNull();
      expect(result.blockers.map((item) => item.code), failure.label).toEqual(['FACT_COLLECTION_BLOCKED']);
      expect(candidateCalls, failure.label).toEqual([]);
      if (failure.noRpc === true) expect(rpcCalls, failure.label).toEqual([]);
    }
  });

  it('creates no candidate when the durable candidate capability is missing, rejects, throws, or returns a mismatched result', async () => {
    const plan = await setupPlan();
    const sourceCalls: string[] = [];
    const invalidService = createCappedInitialLiquidityStage0ReviewedCandidatePreparer(
      fakeSource(sourceCalls, snapshot(plan)),
      fakeRpc([]),
      {},
    );
    const invalid = await invalidService.prepareTrustedReviewedCandidate();
    expect(invalid.status).toBe('BLOCKED');
    expect(invalid.candidate).toBeNull();
    expect(invalid.blockers.map((item) => item.code)).toEqual(['CANDIDATE_SERVICE_INVALID']);
    expect(sourceCalls).toEqual([]);

    const outcomes: ReadonlyArray<Readonly<{
      label: string;
      expected: string;
      outcome: (
        input: CappedInitialLiquidityStage0TrustedReviewedCandidateInput,
      ) => Promise<CappedInitialLiquidityStage0ReviewedCandidateResult>;
    }>> = [
      {
        label: 'rejection',
        expected: 'CANDIDATE_CREATION_BLOCKED',
        outcome: async () => ({ status: 'BLOCKED', candidate: null, blockers: [] }),
      },
      {
        label: 'throw',
        expected: 'CANDIDATE_CREATION_BLOCKED',
        outcome: async () => {
          throw new Error('fake persistence failure');
        },
      },
      {
        label: 'mismatched candidate',
        expected: 'CANDIDATE_CREATION_INVALID',
        outcome: async (input) => ({
          status: 'CREATED',
          candidate: preview(input, { reviewDigest: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }),
          blockers: [],
        }),
      },
    ];

    for (const testCase of outcomes) {
      const candidateCalls: CappedInitialLiquidityStage0TrustedReviewedCandidateInput[] = [];
      const preparer = createCappedInitialLiquidityStage0ReviewedCandidatePreparer(
        fakeSource([], snapshot(plan)),
        fakeRpc([]),
        fakeCandidateService(candidateCalls, testCase.outcome),
      );
      const result = await preparer.prepareTrustedReviewedCandidate();

      expect(result.status, testCase.label).toBe('BLOCKED');
      expect(result.candidate, testCase.label).toBeNull();
      expect(result.blockers.map((item) => item.code), testCase.label).toEqual([testCase.expected]);
      expect(candidateCalls, testCase.label).toHaveLength(1);
    }
  });

  it('has no bot input, signer, custody, mutable-RPC, database, or submission import', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0ReviewedCandidatePreparer.ts', import.meta.url),
      'utf8',
    );

    expect(source).toContain('prepareTrustedReviewedCandidate():');
    expect(source).not.toMatch(/\b(?:bot\.command|callbackQuery|ctx\.)\b/i);
    expect(source).not.toMatch(/from\s+['"](?:node:|@solana\/)/);
    expect(source).not.toMatch(/from\s+['"](?:.*\/(?:custody|execution)\/|.*\/(?:signer|rpc)\.js)/);
    expect(source).not.toMatch(/\b(?:PrismaClient|createPrisma|Connection|Keypair|signTransaction|partialSign)\b/);
    expect(source).not.toMatch(/\b(?:sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
  });
});
