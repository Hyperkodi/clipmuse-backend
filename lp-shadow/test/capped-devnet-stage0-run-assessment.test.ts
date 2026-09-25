import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  createCappedInitialLiquidityStage0ApprovedMessageRevalidation,
  type CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovedMessageRevalidation.js';
import {
  createCappedInitialLiquidityStage0RunAssessmentDynamicCollector,
  trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
  type CappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
  type CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult,
} from '../src/devnet/cappedInitialLiquidityStage0RunAssessmentDynamicCollector.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0RunAssessmentEvidence,
  digestCappedInitialLiquidityStage0RunAssessmentEvidence,
  prepareCappedInitialLiquidityStage0RunAssessment,
  serializeCappedInitialLiquidityStage0RunAssessmentEvidence,
  type CappedInitialLiquidityStage0DurableCleanState,
  type CappedInitialLiquidityStage0RunAssessmentEvidence,
  type CappedInitialLiquidityStage0RunAssessmentInput,
} from '../src/devnet/cappedInitialLiquidityStage0RunAssessment.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS,
} from '../src/devnet/cappedInitialLiquidityStage0RunReadiness.js';
import type {
  CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput,
} from '../src/devnet/cappedInitialLiquidityStage0RunReadinessStore.js';
import {
  createCappedInitialLiquidityStage0ReadOnlyFactsPort,
  createCappedInitialLiquidityStage0RevalidationPort,
  createCappedInitialLiquidityStage0TrustedFixture,
  fixtureApprovalIssuedAtUnixMs,
} from './support/capped-devnet-stage0-trusted-fixture.js';

const digest = (hex: string) => `sha256:${hex.repeat(64)}`;
const assessedAtUnixMs = fixtureApprovalIssuedAtUnixMs + 20_000n;
const dynamicCollectedAtUnixMs = fixtureApprovalIssuedAtUnixMs + 10_000n;
const revalidatedAtUnixMs = fixtureApprovalIssuedAtUnixMs + 15_000n;

type AssessmentFixture = Readonly<{
  input: CappedInitialLiquidityStage0RunAssessmentInput;
  dynamicResult: CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult;
  dynamicReview: CappedInitialLiquidityStage0FreshDynamicReadOnlyReview;
  revalidationResult: CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult;
}>;

function scopeFrom(input: CappedInitialLiquidityStage0RunAssessmentInput) {
  const candidate = input.candidate;
  const approval = input.approval;
  return {
    candidateId: candidate.candidateId,
    approvalId: approval.approval.approvalId,
    approvalDigest: approval.approvalDigest,
    approvalIssuedAtUnixMs: approval.issuedAtUnixMs,
    approvalExpiresAtUnixMs: approval.approval.expiresAtUnixMs,
    tenantId: candidate.approvedByTenantId,
    projectWalletId: candidate.projectWalletId,
    projectWalletAddress: candidate.projectWalletAddress,
    runId: candidate.runId,
    originalReviewDigest: candidate.reviewDigest,
    originalMessageSha256: candidate.messageSha256,
    maxStage0DebitLamports: candidate.maxStage0DebitLamports,
  };
}

function cleanState(input: CappedInitialLiquidityStage0RunAssessmentInput): CappedInitialLiquidityStage0DurableCleanState {
  const candidate = input.candidate;
  return Object.freeze({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DURABLE_CLEAN_STATE_KIND,
    tenantId: candidate.approvedByTenantId,
    projectWalletId: candidate.projectWalletId,
    projectWalletAddress: candidate.projectWalletAddress,
    runId: candidate.runId,
    evaluatedAtUnixMs: assessedAtUnixMs - 1n,
    durableStateDigest: digest('e'),
    runIdIsFresh: true,
    hasExistingPoolForRun: false,
    hasExistingPositionForRun: false,
    hasPendingIntentForRun: false,
    hasUnexpectedWalletAssets: false,
    blockingReasons: Object.freeze([]) as readonly [],
  });
}

async function fixture(
  overrides: Readonly<{
    dynamicCollectedAtUnixMs?: bigint;
    revalidatedAtUnixMs?: bigint;
  }> = {},
): Promise<AssessmentFixture> {
  const work = await createCappedInitialLiquidityStage0TrustedFixture();
  const dynamicCollector = createCappedInitialLiquidityStage0RunAssessmentDynamicCollector(
    {
      async loadTrustedStage0DynamicReviewSnapshot() {
        return {
          candidate: work.candidate,
          approval: work.approval,
          plan: work.plan,
          durable: work.durable,
        };
      },
    },
    createCappedInitialLiquidityStage0ReadOnlyFactsPort(),
    {
      async getTrustedCurrentUnixMs() {
        return overrides.dynamicCollectedAtUnixMs ?? dynamicCollectedAtUnixMs;
      },
    },
  );
  const dynamicResult = await dynamicCollector.collectTrustedFreshDynamicReadOnlyReview();
  const revalidationResult = await createCappedInitialLiquidityStage0ApprovedMessageRevalidation(
    work,
    createCappedInitialLiquidityStage0RevalidationPort(
      work,
      overrides.revalidatedAtUnixMs ?? revalidatedAtUnixMs,
    ),
  ).revalidateTrustedApprovedMessage();
  const provisional = {
    candidate: work.candidate,
    approval: work.approval,
    freshDynamicReadOnlyReview: dynamicResult,
    approvedMessageRevalidation: revalidationResult,
    cleanState: {} as CappedInitialLiquidityStage0DurableCleanState,
    assessedAtUnixMs,
  } as CappedInitialLiquidityStage0RunAssessmentInput;
  const input: CappedInitialLiquidityStage0RunAssessmentInput = Object.freeze({
    ...provisional,
    cleanState: cleanState(provisional),
  });
  const dynamicReview = trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(
    dynamicResult,
    scopeFrom(input),
  );
  if (dynamicReview === null) throw new Error('expected trusted fresh dynamic review');
  return Object.freeze({ input, dynamicResult, dynamicReview, revalidationResult });
}

function evidenceFrom(value: AssessmentFixture): CappedInitialLiquidityStage0RunAssessmentEvidence {
  const { input, dynamicReview, revalidationResult } = value;
  if (revalidationResult.proofDigest === null || revalidationResult.revalidatedAtUnixMs === null) {
    throw new Error('expected READY revalidation result');
  }
  return {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ASSESSMENT_KIND,
    candidateId: input.candidate.candidateId,
    approvalId: input.approval.approval.approvalId,
    approvalDigest: input.approval.approvalDigest,
    approvalIssuedAtUnixMs: input.approval.issuedAtUnixMs,
    approvalExpiresAtUnixMs: input.approval.approval.expiresAtUnixMs,
    tenantId: input.candidate.approvedByTenantId,
    projectWalletId: input.candidate.projectWalletId,
    projectWalletAddress: input.candidate.projectWalletAddress,
    runId: input.candidate.runId,
    originalReviewDigest: input.candidate.reviewDigest,
    originalMessageSha256: input.candidate.messageSha256,
    maxStage0DebitLamports: input.candidate.maxStage0DebitLamports,
    freshDynamicReadOnlyReview: dynamicReview,
    originalApprovedMessageRevalidation: {
      proofDigest: revalidationResult.proofDigest,
      revalidatedAtUnixMs: revalidationResult.revalidatedAtUnixMs,
    },
    cleanState: input.cleanState,
    assessedAtUnixMs: input.assessedAtUnixMs,
  };
}

describe('capped Devnet Stage 0 run-assessment foundation', () => {
  it('derives only a frozen store-compatible input from real branded dynamic and revalidation evidence', async () => {
    const value = await fixture();
    expect(value.dynamicReview.reviewDigest).toBe(value.input.candidate.reviewDigest);

    const result = prepareCappedInitialLiquidityStage0RunAssessment(value.input);

    expect(result.report).toEqual({
      status: 'READY_FOR_FUTURE_ISSUER',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      blockers: [],
    });
    expect(result.assessmentInput).toEqual({
      projectWalletId: value.input.candidate.projectWalletId,
      tenantId: value.input.candidate.approvedByTenantId,
      runId: value.input.candidate.runId,
      assessmentDigest: digestCappedInitialLiquidityStage0RunAssessmentEvidence(evidenceFrom(value)),
      assessedAtUnixMs,
    });
    const handoff: CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput | null = result.assessmentInput;
    expect(handoff).not.toBeNull();
    expect(Object.keys(handoff ?? {}).sort()).toEqual([
      'assessedAtUnixMs',
      'assessmentDigest',
      'projectWalletId',
      'runId',
      'tenantId',
    ]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.report)).toBe(true);
    expect(Object.isFrozen(result.assessmentInput)).toBe(true);
  });

  it('uses stable alphabetic canonical JSON with decimal bigint fields', async () => {
    const value = await fixture();
    const evidence = evidenceFrom(value);
    const serialized = serializeCappedInitialLiquidityStage0RunAssessmentEvidence(evidence);
    if (serialized === null) throw new Error('expected canonical evidence');
    const parsed = JSON.parse(serialized) as Record<string, unknown>;

    expect(Object.keys(parsed)).toEqual([
      'approvalDigest',
      'approvalExpiresAtUnixMs',
      'approvalId',
      'approvalIssuedAtUnixMs',
      'assessedAtUnixMs',
      'candidateId',
      'cleanState',
      'freshDynamicReadOnlyReview',
      'kind',
      'maxStage0DebitLamports',
      'originalApprovedMessageRevalidation',
      'originalMessageSha256',
      'originalReviewDigest',
      'projectWalletAddress',
      'projectWalletId',
      'runId',
      'schemaVersion',
      'tenantId',
    ]);
    expect(Object.keys(parsed.freshDynamicReadOnlyReview as Record<string, unknown>)).toEqual([
      'approvalDigest',
      'approvalExpiresAtUnixMs',
      'approvalId',
      'approvalIssuedAtUnixMs',
      'candidateId',
      'collectedAtUnixMs',
      'kind',
      'maxStage0DebitLamports',
      'observationDigest',
      'originalMessageSha256',
      'originalReviewDigest',
      'projectWalletAddress',
      'projectWalletId',
      'reviewDigest',
      'runId',
      'schemaVersion',
      'tenantId',
    ]);
    expect(parsed.assessedAtUnixMs).toBe(assessedAtUnixMs.toString());
    expect(digestCappedInitialLiquidityStage0RunAssessmentEvidence(evidence)).toBe(
      `sha256:${createHash('sha256').update(serialized).digest('hex')}`,
    );
    expect(canonicalizeCappedInitialLiquidityStage0RunAssessmentEvidence(evidence)).toEqual(evidence);
  });

  it('fails closed for forged result objects, stale clean state, and invalid run scope', async () => {
    const base = await fixture();
    const forgedDynamic = Object.freeze({ ...base.dynamicResult }) as unknown as
      CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult;
    const forgedRevalidation = Object.freeze({ ...base.revalidationResult }) as unknown as
      CappedInitialLiquidityStage0TrustedApprovedMessageRevalidationResult;
    const cases: ReadonlyArray<Readonly<{ label: string; value: unknown; blocker: string }>> = [
      {
        label: 'forged dynamic collector result',
        value: { ...base.input, freshDynamicReadOnlyReview: forgedDynamic },
        blocker: 'FRESH_DYNAMIC_REVIEW_INVALID',
      },
      {
        label: 'forged revalidation result',
        value: { ...base.input, approvedMessageRevalidation: forgedRevalidation },
        blocker: 'APPROVED_MESSAGE_REVALIDATION_INVALID',
      },
      {
        label: 'stale durable clean-state snapshot',
        value: {
          ...base.input,
          cleanState: {
            ...base.input.cleanState,
            evaluatedAtUnixMs: assessedAtUnixMs - CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS - 1n,
          },
        },
        blocker: 'DURABLE_CLEAN_STATE_TIME_INVALID',
      },
      {
        label: 'reserved current run identifier',
        value: { ...base.input, candidate: { ...base.input.candidate, runId: 'current' } },
        blocker: 'CANDIDATE_INVALID',
      },
      {
        label: 'dirty durable state',
        value: { ...base.input, cleanState: { ...base.input.cleanState, hasPendingIntentForRun: true } },
        blocker: 'DURABLE_CLEAN_STATE_INVALID',
      },
      {
        label: 'widened input',
        value: { ...base.input, assessmentDigest: digest('f') },
        blocker: 'INPUT_SCHEMA_INVALID',
      },
    ];

    for (const testCase of cases) {
      const result = prepareCappedInitialLiquidityStage0RunAssessment(testCase.value);
      expect(result.report.status, testCase.label).toBe('BLOCKED');
      expect(result.assessmentInput, testCase.label).toBeNull();
      expect(result.report.blockers.map((item) => item.code), testCase.label).toEqual([testCase.blocker]);
    }
  });

  it('rejects altered canonical evidence rather than widening scope or clocks', async () => {
    const base = evidenceFrom(await fixture());
    const cases: readonly unknown[] = [
      { ...base, extra: true },
      { ...base, assessedAtUnixMs: -1n },
      {
        ...base,
        freshDynamicReadOnlyReview: {
          ...base.freshDynamicReadOnlyReview,
          approvalId: 'approval-other-run-assessment',
        },
      },
      {
        ...base,
        freshDynamicReadOnlyReview: {
          ...base.freshDynamicReadOnlyReview,
          observationDigest: digest('f'),
        },
      },
      {
        ...base,
        originalApprovedMessageRevalidation: {
          ...base.originalApprovedMessageRevalidation,
          revalidatedAtUnixMs: base.approvalIssuedAtUnixMs - 1n,
        },
      },
      {
        ...base,
        cleanState: { ...base.cleanState, blockingReasons: ['UNNORMALIZED'] },
      },
    ];

    for (const value of cases) {
      expect(canonicalizeCappedInitialLiquidityStage0RunAssessmentEvidence(value)).toBeNull();
      expect(serializeCappedInitialLiquidityStage0RunAssessmentEvidence(value)).toBeNull();
      expect(digestCappedInitialLiquidityStage0RunAssessmentEvidence(value)).toBeNull();
    }
  });

  it('keeps the foundation pure and accepts only opaque derived result types', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0RunAssessment.ts', import.meta.url),
      'utf8',
    );

    expect(source).toContain('trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview');
    expect(source).toContain('trustedCappedInitialLiquidityStage0ApprovedMessageRevalidationCommitment');
    expect(source).not.toContain('CappedInitialLiquidityStage0ApprovedMessageRevalidationResult');
    expect(source).not.toContain('originalMessageStillValid');
    expect(source).not.toContain('freshDynamicReviewIsDistinct');
    expect(source).not.toMatch(/from\s+['"]@solana\//);
    expect(source).not.toMatch(/\b(?:PrismaClient|createPrisma|\$queryRaw|\$executeRaw|\$transaction|issueTrustedRunReadiness)\b/);
    expect(source).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
    expect(source).not.toMatch(/\b(?:fetch|Date\.now|console)\b/);
  });
});
