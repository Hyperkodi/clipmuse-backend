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
  issueCappedInitialLiquidityStage0Approval,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalState.js';
import {
  createCappedInitialLiquidityStage0PreSignReadiness,
  type CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort,
  type CappedInitialLiquidityStage0TrustedPreSignWork,
  type CappedInitialLiquidityStage0TrustedPreSignWorkSource,
} from '../src/devnet/cappedInitialLiquidityStage0PreSignReadiness.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof,
  createCappedInitialLiquidityStage0ApprovedMessageRevalidation,
  digestCappedInitialLiquidityStage0ApprovedMessageRevalidationProof,
  serializeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovedMessageRevalidation.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
  reviewCappedInitialLiquidityStage0,
  type CappedInitialLiquidityStage0ObservedFacts,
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

const projectWallet = address(91);
const runId = 'devnet-stage0-pre-sign-readiness-20260815-a';
const recentBlockhash = address(102);
const projectWalletId = 'wallet_stage0_pre_sign_readiness_test';
const tenantId = 'tenant_stage0_pre_sign_readiness_test';
const nowUnixMs = 1_000n;
const mintRentLamports = 1_461_600n;
const ataRentLamports = 2_039_280n;
const feeLamports = 5_000n;

function digestMessage(message: Uint8Array): string {
  return `sha256:${createHash('sha256').update(message).digest('hex')}`;
}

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

function observed(plan: CappedInitialLiquidityTestMintSetupPlan): CappedInitialLiquidityStage0ObservedFacts {
  return {
    genesisHash: CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    signerPublicAddress: projectWallet,
    run: { runId, isFresh: true, isClean: true },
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

async function fixture(): Promise<CappedInitialLiquidityStage0TrustedPreSignWork> {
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
  const approvalId = 'approval_stage0_pre_sign_readiness_test';
  const issued = issueCappedInitialLiquidityStage0Approval({
    approval: {
      schemaVersion: 1,
      kind: 'CAPPED_DEVNET_STAGE0_SIGN_ONLY_APPROVAL',
      approvalId,
      authorization: 'SIGN_ONLY',
      approved: true,
      stage: 'TEST_MINT_SETUP',
      runId,
      projectWalletAddress: projectWallet,
      reviewDigest: priorReview.reviewDigest,
      messageSha256: digestMessage(reviewed.transaction.serializeMessage()),
      maxStage0DebitLamports: priorReview.budget.stage0DebitLamports,
      expiresAtUnixMs: nowUnixMs + 60_000n,
    },
    nowUnixMs,
  });
  if (issued.status !== 'ISSUED' || issued.record === null) throw new Error('expected issued approval');
  return {
    candidate: {
      candidateId: 'candidate_stage0_pre_sign_readiness_test',
      projectWalletId,
      approvedByTenantId: tenantId,
      state: 'ISSUED',
      runId,
      projectWalletAddress: projectWallet,
      reviewDigest: priorReview.reviewDigest,
      messageSha256: issued.record.approval.messageSha256,
      maxStage0DebitLamports: priorReview.budget.stage0DebitLamports,
      issuedApprovalId: approvalId,
      failureCode: null,
    },
    approval: issued.record as unknown as CappedInitialLiquidityStage0TrustedPreSignWork['approval'],
    plan,
    observed: facts,
    priorReview,
    durable: {
      projectWalletId,
      tenantId,
      projectWalletAddress: projectWallet,
      run: { runId, isFresh: true, isClean: true },
    },
  };
}

function fakeSource(
  calls: string[],
  work: CappedInitialLiquidityStage0TrustedPreSignWork | null,
  throws = false,
): CappedInitialLiquidityStage0TrustedPreSignWorkSource {
  return {
    async loadTrustedStage0PreSignWork() {
      calls.push('loadTrustedStage0PreSignWork');
      if (throws) throw new Error('fake trusted work source failure');
      return work;
    },
  };
}

function fakePort(
  calls: string[],
  messages: Uint8Array[],
  overrides: Partial<CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort> = {},
): CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort {
  return {
    getCurrentUnixMs: async () => {
      calls.push('getCurrentUnixMs');
      return nowUnixMs;
    },
    getGenesisHash: async () => {
      calls.push('getGenesisHash');
      return CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH;
    },
    getSignerPublicAddress: async () => {
      calls.push('getSignerPublicAddress');
      return projectWallet;
    },
    getWalletBalanceLamports: async (publicAddress) => {
      calls.push(`getWalletBalanceLamports:${publicAddress}`);
      return 5_000_000_000n;
    },
    getAccountAllocation: async (publicAddress) => {
      calls.push(`getAccountAllocation:${publicAddress}`);
      return 'UNALLOCATED';
    },
    getRentExemptLamports: async (kind) => {
      calls.push(`getRentExemptLamports:${kind}`);
      return kind === 'SPL_LEGACY_MINT' ? mintRentLamports : ataRentLamports;
    },
    getFeeLamportsForMessage: async (message) => {
      calls.push(`getFeeLamportsForMessage:${message.length}`);
      messages.push(Uint8Array.from(message));
      return feeLamports;
    },
    isBlockhashStillValid: async (blockhash) => {
      calls.push(`isBlockhashStillValid:${blockhash}`);
      return true;
    },
    ...overrides,
  };
}

function revalidationProof(work: CappedInitialLiquidityStage0TrustedPreSignWork): Record<string, unknown> {
  return {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVED_MESSAGE_REVALIDATION_PROOF_KIND,
    tenantId: work.durable.tenantId,
    projectWalletId: work.durable.projectWalletId,
    projectWalletAddress: work.durable.projectWalletAddress,
    runId: work.durable.run.runId,
    candidateId: work.candidate.candidateId,
    approvalId: work.approval.approval.approvalId,
    approvalDigest: work.approval.approvalDigest,
    approvalIssuedAtUnixMs: work.approval.issuedAtUnixMs,
    approvalExpiresAtUnixMs: work.approval.approval.expiresAtUnixMs,
    reviewDigest: work.candidate.reviewDigest,
    messageSha256: work.candidate.messageSha256,
    maxStage0DebitLamports: work.candidate.maxStage0DebitLamports,
    originalBlockhash: recentBlockhash,
    originalMintRentLamports: mintRentLamports,
    originalAtaRentLamports: ataRentLamports,
    originalFeeLamports: feeLamports,
    revalidatedGenesisHash: CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    revalidatedSignerPublicAddress: projectWallet,
    revalidatedWalletBalanceLamports: 5_000_000_000n,
    mintIsUnallocated: true,
    projectTokenAtaIsUnallocated: true,
    revalidatedMintRentLamports: mintRentLamports,
    revalidatedAtaRentLamports: ataRentLamports,
    revalidatedFeeLamports: feeLamports,
    originalBlockhashStillValid: true,
    firstCheckedAtUnixMs: nowUnixMs,
    finalCheckedAtUnixMs: nowUnixMs,
  };
}

function blockerCodes(
  result: Awaited<ReturnType<ReturnType<typeof createCappedInitialLiquidityStage0PreSignReadiness>['assessTrustedPreSignReadiness']>>,
): string[] {
  return result.blockers.map((item) => item.code);
}

describe('capped Devnet Stage 0 pre-sign readiness', () => {
  it('revalidates the exact issued candidate and pending approval through injected reads, then returns only a sanitized non-authorization result', async () => {
    const work = await fixture();
    const sourceCalls: string[] = [];
    const portCalls: string[] = [];
    const feeMessages: Uint8Array[] = [];
    const readiness = createCappedInitialLiquidityStage0PreSignReadiness(
      fakeSource(sourceCalls, work),
      fakePort(portCalls, feeMessages),
    );

    const result = await readiness.assessTrustedPreSignReadiness();

    expect(result).toEqual({
      status: 'READY_FOR_FUTURE_SIGNER',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      blockers: [],
    });
    expect(Object.keys(result).sort()).toEqual([
      'blockers',
      'broadcastAuthorization',
      'executionAuthorization',
      'signingAuthorization',
      'status',
    ]);
    expect(sourceCalls).toEqual(['loadTrustedStage0PreSignWork']);
    expect(portCalls).toEqual([
      'getCurrentUnixMs',
      'getGenesisHash',
      'getSignerPublicAddress',
      `getWalletBalanceLamports:${projectWallet}`,
      `getAccountAllocation:${work.plan.mint.address}`,
      `getAccountAllocation:${work.plan.projectTokenAta.address}`,
      'getRentExemptLamports:SPL_LEGACY_MINT',
      'getRentExemptLamports:SPL_LEGACY_TOKEN_ACCOUNT',
      expect.stringMatching(/^getFeeLamportsForMessage:\d+$/),
      `isBlockhashStillValid:${recentBlockhash}`,
      'getCurrentUnixMs',
    ]);
    expect(feeMessages).toHaveLength(1);
    expect(digestMessage(feeMessages[0] ?? new Uint8Array())).toBe(work.candidate.messageSha256);
  });

  it('exposes a digest-only original-message proof for the private readiness assessor without changing the pre-sign facade result', async () => {
    const work = await fixture();
    const calls: string[] = [];
    const result = await createCappedInitialLiquidityStage0ApprovedMessageRevalidation(
      work,
      fakePort(calls, []),
    ).revalidateTrustedApprovedMessage();
    const expectedDigest = digestCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(
      revalidationProof(work),
    );

    expect(result).toEqual({
      status: 'READY',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      proofDigest: expectedDigest,
      revalidatedAtUnixMs: nowUnixMs,
      blockers: [],
    });
    expect(Object.keys(result).sort()).toEqual([
      'blockers',
      'broadcastAuthorization',
      'executionAuthorization',
      'proofDigest',
      'revalidatedAtUnixMs',
      'signingAuthorization',
      'status',
    ]);
    expect(result.proofDigest).not.toBe(work.candidate.reviewDigest);
    expect(calls.at(-1)).toBe('getCurrentUnixMs');
  });

  it('uses a strict, stable canonical proof codec that does not accept a caller-supplied altered fact', async () => {
    const work = await fixture();
    const proof = revalidationProof(work);
    const canonical = canonicalizeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(proof);
    const serialized = serializeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(proof);
    const digest = digestCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(proof);
    const reordered = Object.fromEntries(Object.entries(proof).reverse());
    const differentBalance = {
      ...proof,
      revalidatedWalletBalanceLamports: 5_000_000_001n,
    };

    expect(canonical).not.toBeNull();
    expect(serialized).not.toBeNull();
    expect(digest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(serializeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(reordered)).toBe(serialized);
    expect(digestCappedInitialLiquidityStage0ApprovedMessageRevalidationProof(differentBalance)).not.toBe(digest);
    expect(canonicalizeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof({
      ...proof,
      unexpected: true,
    })).toBeNull();
    expect(canonicalizeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof({
      ...proof,
      revalidatedFeeLamports: feeLamports + 1n,
    })).toBeNull();
    expect(canonicalizeCappedInitialLiquidityStage0ApprovedMessageRevalidationProof({
      ...proof,
      approvalIssuedAtUnixMs: nowUnixMs + 1n,
    })).toBeNull();
  });

  it('does not read chain or identity facts when the source, durable context, candidate, or approval state is not ready', async () => {
    const work = await fixture();
    const cases: ReadonlyArray<Readonly<{
      label: string;
      expected: string;
      sourceKind: 'INVALID' | 'UNAVAILABLE' | 'UNCLEAN' | 'NOT_ISSUED' | 'LINK_MISMATCH';
    }>> = [
      { label: 'invalid source', expected: 'WORK_SOURCE_INVALID', sourceKind: 'INVALID' },
      { label: 'invalid port', expected: 'REVALIDATION_PORT_INVALID', sourceKind: 'UNAVAILABLE' },
      { label: 'unavailable work', expected: 'TRUSTED_WORK_UNAVAILABLE', sourceKind: 'UNAVAILABLE' },
      { label: 'unclean durable run', expected: 'DURABLE_CONTEXT_MISMATCH', sourceKind: 'UNCLEAN' },
      { label: 'not issued candidate', expected: 'TRUSTED_WORK_INVALID', sourceKind: 'NOT_ISSUED' },
      { label: 'candidate approval mismatch', expected: 'CANDIDATE_APPROVAL_LINK_INVALID', sourceKind: 'LINK_MISMATCH' },
    ];

    for (const testCase of cases) {
      const sourceCalls: string[] = [];
      const portCalls: string[] = [];
      const source = testCase.sourceKind === 'INVALID'
        ? {}
        : testCase.sourceKind === 'UNAVAILABLE'
          ? fakeSource(sourceCalls, null)
          : testCase.sourceKind === 'UNCLEAN'
            ? fakeSource(sourceCalls, {
              ...work,
              durable: { ...work.durable, run: { ...work.durable.run, isClean: false } },
            })
            : testCase.sourceKind === 'NOT_ISSUED'
              ? fakeSource(sourceCalls, {
                ...work,
                candidate: { ...work.candidate, state: 'PENDING' } as unknown as typeof work.candidate,
              })
              : fakeSource(sourceCalls, {
                ...work,
                candidate: { ...work.candidate, issuedApprovalId: 'approval_stage0_mismatch_test' },
              });
      const readiness = createCappedInitialLiquidityStage0PreSignReadiness(
        source,
        testCase.label === 'invalid port' ? {} : fakePort(portCalls, []),
      );

      const result = await readiness.assessTrustedPreSignReadiness();

      expect(blockerCodes(result), testCase.label).toEqual([testCase.expected]);
      expect(sourceCalls, testCase.label).toEqual(
        testCase.label === 'invalid source' || testCase.label === 'invalid port'
          ? []
          : ['loadTrustedStage0PreSignWork'],
      );
      expect(portCalls, testCase.label).toEqual([]);
    }
  });

  it('blocks an already expired approval before any chain or identity read, then rechecks expiry immediately before READY', async () => {
    const work = await fixture();
    const expiredCalls: string[] = [];
    const expired = createCappedInitialLiquidityStage0PreSignReadiness(
      fakeSource([], work),
      fakePort(expiredCalls, [], {
        getCurrentUnixMs: async () => {
          expiredCalls.push('getCurrentUnixMs');
          return work.approval.approval.expiresAtUnixMs;
        },
      }),
    );
    const expiredResult = await expired.assessTrustedPreSignReadiness();
    expect(blockerCodes(expiredResult)).toEqual(['APPROVAL_EXPIRED']);
    expect(expiredCalls).toEqual(['getCurrentUnixMs']);

    const finalExpiryCalls: string[] = [];
    let clockReads = 0;
    const finalExpiry = createCappedInitialLiquidityStage0PreSignReadiness(
      fakeSource([], work),
      fakePort(finalExpiryCalls, [], {
        getCurrentUnixMs: async () => {
          finalExpiryCalls.push('getCurrentUnixMs');
          clockReads += 1;
          return clockReads === 1 ? nowUnixMs : work.approval.approval.expiresAtUnixMs;
        },
      }),
    );
    const finalExpiryResult = await finalExpiry.assessTrustedPreSignReadiness();

    expect(blockerCodes(finalExpiryResult)).toEqual(['APPROVAL_EXPIRED']);
    expect(finalExpiryCalls.filter((call) => call === 'getCurrentUnixMs')).toHaveLength(2);
    expect(finalExpiryCalls.at(-1)).toBe('getCurrentUnixMs');
    expect(finalExpiryCalls.some((call) => call.startsWith('isBlockhashStillValid:'))).toBe(true);
  });

  it('blocks a pre-issuance trusted clock before any dynamic chain or identity read', async () => {
    const work = await fixture();
    const calls: string[] = [];
    const result = await createCappedInitialLiquidityStage0ApprovedMessageRevalidation(
      work,
      fakePort(calls, [], {
        getCurrentUnixMs: async () => {
          calls.push('getCurrentUnixMs');
          return work.approval.issuedAtUnixMs - 1n;
        },
      }),
    ).revalidateTrustedApprovedMessage();

    expect(result.status).toBe('BLOCKED');
    expect(result.blockers.map((item) => item.code)).toEqual(['APPROVAL_NOT_LIVE']);
    expect(calls).toEqual(['getCurrentUnixMs']);
  });

  it('fails closed at the first mismatched revalidation fact and never invokes a later injected read', async () => {
    const work = await fixture();
    const cases: ReadonlyArray<Readonly<{
      label: string;
      expected: string;
      overrides: Partial<CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort>;
      absentCall: string;
    }>> = [
      {
        label: 'wrong public identity',
        expected: 'SIGNER_PUBLIC_IDENTITY_MISMATCH',
        overrides: { getSignerPublicAddress: async () => address(103) },
        absentCall: 'getWalletBalanceLamports:',
      },
      {
        label: 'insufficient reserve',
        expected: 'MINIMUM_RESERVE_BREACHED',
        overrides: { getWalletBalanceLamports: async () => 2_400_000_000n },
        absentCall: 'getAccountAllocation:',
      },
      {
        label: 'allocated mint',
        expected: 'MINT_ALREADY_ALLOCATED',
        overrides: { getAccountAllocation: async () => 'ALLOCATED' },
        absentCall: 'getRentExemptLamports:',
      },
      {
        label: 'changed exact fee',
        expected: 'FEE_QUOTE_MISMATCH',
        overrides: { getFeeLamportsForMessage: async () => feeLamports + 1n },
        absentCall: 'isBlockhashStillValid:',
      },
      {
        label: 'expired original blockhash',
        expected: 'ORIGINAL_BLOCKHASH_INVALID',
        overrides: { isBlockhashStillValid: async () => false },
        absentCall: 'state-changing-operation',
      },
    ];

    for (const testCase of cases) {
      const portCalls: string[] = [];
      const readiness = createCappedInitialLiquidityStage0PreSignReadiness(
        fakeSource([], work),
        fakePort(portCalls, [], testCase.overrides),
      );
      const result = await readiness.assessTrustedPreSignReadiness();

      expect(result.status, testCase.label).toBe('BLOCKED');
      expect(result.executionAuthorization, testCase.label).toBe('NOT_GRANTED');
      expect(result.signingAuthorization, testCase.label).toBe('NOT_GRANTED');
      expect(result.broadcastAuthorization, testCase.label).toBe('NOT_GRANTED');
      expect(blockerCodes(result), testCase.label).toEqual([testCase.expected]);
      if (testCase.absentCall !== 'state-changing-operation') {
        expect(portCalls.some((call) => call.startsWith(testCase.absentCall)), testCase.label).toBe(false);
      }
    }
  });

  it('keeps the pre-sign boundary free of concrete database, network-client, custody, signer, and state-change dependencies', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0PreSignReadiness.ts', import.meta.url),
      'utf8',
    );

    expect(source).toContain('assessTrustedPreSignReadiness():');
    expect(source).not.toMatch(/from\s+['"][^'"]*(?:generated\/prisma|custody|execution|bot|service)[^'"]*['"]/i);
    expect(source).not.toMatch(/\b(?:PrismaClient|Connection|Keypair|signTransaction|partialSign|signMessage)\b/);
    expect(source).not.toMatch(/\b(?:sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process|process)['"]/);
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\.(?:insert|delete|upsert|executeRaw)\s*\(/i);
  });

  it('keeps the extracted original-message revalidator read-only and outside the readiness dependency cycle', async () => {
    const [facade, revalidator] = await Promise.all([
      readFile(
        new URL('../src/devnet/cappedInitialLiquidityStage0PreSignReadiness.ts', import.meta.url),
        'utf8',
      ),
      readFile(
        new URL('../src/devnet/cappedInitialLiquidityStage0ApprovedMessageRevalidation.ts', import.meta.url),
        'utf8',
      ),
    ]);

    expect(facade).toContain("from './cappedInitialLiquidityStage0ApprovedMessageRevalidation.js'");
    expect(facade).not.toContain('buildCappedInitialLiquidityStage0ReviewedTransaction');
    expect(revalidator).not.toContain('cappedInitialLiquidityStage0PreSignReadiness.js');
    expect(revalidator).not.toContain('cappedInitialLiquidityStage0PreSignWorkSource');
    expect(revalidator).not.toContain('cappedInitialLiquidityStage0RunReadiness');
    expect(revalidator).not.toMatch(/from\s+['"][^'"]*(?:generated\/prisma|custody|execution|bot|service)[^'"]*['"]/i);
    expect(revalidator).not.toMatch(/\b(?:PrismaClient|Connection|Keypair|signTransaction|partialSign|signMessage)\b/);
    expect(revalidator).not.toMatch(/\b(?:sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(revalidator).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process|process)['"]/);
    expect(revalidator).not.toMatch(/\bfetch\s*\(/);
    expect(revalidator).not.toMatch(/\.(?:insert|delete|upsert|executeRaw)\s*\(/i);
  });
});
