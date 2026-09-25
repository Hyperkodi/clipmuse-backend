import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
  createCappedInitialLiquidityStage0RunAssessmentDynamicCollector,
  digestCappedInitialLiquidityStage0DynamicObservationCommitment,
  serializeCappedInitialLiquidityStage0DynamicObservationCommitment,
  trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview,
  type CappedInitialLiquidityStage0RunAssessmentImmutableScope,
  type CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult,
} from '../src/devnet/cappedInitialLiquidityStage0RunAssessmentDynamicCollector.js';
import {
  createCappedInitialLiquidityStage0ReadOnlyFactsPort,
  createCappedInitialLiquidityStage0TrustedFixture,
  fixtureApprovalIssuedAtUnixMs,
} from './support/capped-devnet-stage0-trusted-fixture.js';

const collectedAtUnixMs = fixtureApprovalIssuedAtUnixMs + 10_000n;

function scopeFrom(work: Awaited<ReturnType<typeof createCappedInitialLiquidityStage0TrustedFixture>>) {
  return {
    candidateId: work.candidate.candidateId,
    approvalId: work.approval.approval.approvalId,
    approvalDigest: work.approval.approvalDigest,
    approvalIssuedAtUnixMs: work.approval.issuedAtUnixMs,
    approvalExpiresAtUnixMs: work.approval.approval.expiresAtUnixMs,
    tenantId: work.candidate.approvedByTenantId,
    projectWalletId: work.candidate.projectWalletId,
    projectWalletAddress: work.candidate.projectWalletAddress,
    runId: work.candidate.runId,
    originalReviewDigest: work.candidate.reviewDigest,
    originalMessageSha256: work.candidate.messageSha256,
    maxStage0DebitLamports: work.candidate.maxStage0DebitLamports,
  } satisfies CappedInitialLiquidityStage0RunAssessmentImmutableScope;
}

async function collect(
  clockUnixMs = collectedAtUnixMs,
  snapshotOverride: Record<string, unknown> = {},
) {
  const work = await createCappedInitialLiquidityStage0TrustedFixture();
  const collector = createCappedInitialLiquidityStage0RunAssessmentDynamicCollector(
    {
      async loadTrustedStage0DynamicReviewSnapshot() {
        return {
          candidate: work.candidate,
          approval: work.approval,
          plan: work.plan,
          durable: work.durable,
          ...snapshotOverride,
        } as unknown as Awaited<ReturnType<typeof createCappedInitialLiquidityStage0TrustedFixture>>;
      },
    },
    createCappedInitialLiquidityStage0ReadOnlyFactsPort(),
    { async getTrustedCurrentUnixMs() { return clockUnixMs; } },
  );
  const result = await collector.collectTrustedFreshDynamicReadOnlyReview();
  return { work, result };
}

describe('capped Devnet Stage 0 dynamic assessment collector', () => {
  it('collects actual read-only facts into a branded scope-bound sanitized result', async () => {
    const { work, result } = await collect();
    const scope = scopeFrom(work);
    const review = trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(result, scope);

    expect(result).toMatchObject({
      status: 'READY',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      collectedAtUnixMs,
      blockers: [],
    });
    expect(result.commitmentDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(Object.keys(result).sort()).toEqual([
      'blockers',
      'broadcastAuthorization',
      'collectedAtUnixMs',
      'commitmentDigest',
      'executionAuthorization',
      'signingAuthorization',
      'status',
    ]);
    expect(review).not.toBeNull();
    expect(review?.reviewDigest).toBe(work.candidate.reviewDigest);
    expect(review?.collectedAtUnixMs).toBe(collectedAtUnixMs);
    expect(review?.approvalDigest).toBe(work.approval.approvalDigest);
  });

  it('rejects forged/cloned results and scope mismatches even when their public shape is READY', async () => {
    const { work, result } = await collect();
    const scope = scopeFrom(work);
    const forged = Object.freeze({ ...result }) as unknown as
      CappedInitialLiquidityStage0TrustedDynamicReviewCollectorResult;

    expect(trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(forged, scope)).toBeNull();
    expect(trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(result, {
      ...scope,
      candidateId: 'candidate-stage0-dynamic-other',
    })).toBeNull();
  });

  it('fails closed for a pre-approval collection clock and reserved current run', async () => {
    const preApproval = await collect(fixtureApprovalIssuedAtUnixMs - 1n);
    expect(preApproval.result.status).toBe('BLOCKED');
    expect(preApproval.result.blockers.map((item) => item.code)).toEqual([
      'APPROVAL_NOT_LIVE_AT_COLLECTION',
    ]);

    const work = await createCappedInitialLiquidityStage0TrustedFixture();
    const current = await createCappedInitialLiquidityStage0RunAssessmentDynamicCollector(
      {
        async loadTrustedStage0DynamicReviewSnapshot() {
          return {
            candidate: { ...work.candidate, runId: 'current' },
            approval: work.approval,
            plan: work.plan,
            durable: work.durable,
          } as unknown as Awaited<ReturnType<typeof createCappedInitialLiquidityStage0TrustedFixture>>;
        },
      },
      createCappedInitialLiquidityStage0ReadOnlyFactsPort(),
      { async getTrustedCurrentUnixMs() { return collectedAtUnixMs; } },
    ).collectTrustedFreshDynamicReadOnlyReview();
    expect(current.status).toBe('BLOCKED');
    expect(current.blockers.map((item) => item.code)).toEqual(['TRUSTED_SNAPSHOT_INVALID']);
  });

  it('uses exact alphabetic observation commitment serialization and digest', async () => {
    const { work, result } = await collect();
    const review = trustedCappedInitialLiquidityStage0FreshDynamicReadOnlyReview(result, scopeFrom(work));
    if (review === null) throw new Error('expected trusted dynamic review');
    const observation = {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DYNAMIC_OBSERVATION_COMMITMENT_KIND,
      ...scopeFrom(work),
      freshReviewDigest: review.reviewDigest,
      collectedAtUnixMs,
    };
    const serialized = serializeCappedInitialLiquidityStage0DynamicObservationCommitment(observation);
    if (serialized === null) throw new Error('expected observation serialization');
    expect(Object.keys(JSON.parse(serialized) as Record<string, unknown>)).toEqual([
      'approvalDigest',
      'approvalExpiresAtUnixMs',
      'approvalId',
      'approvalIssuedAtUnixMs',
      'candidateId',
      'collectedAtUnixMs',
      'freshReviewDigest',
      'kind',
      'maxStage0DebitLamports',
      'originalMessageSha256',
      'originalReviewDigest',
      'projectWalletAddress',
      'projectWalletId',
      'runId',
      'schemaVersion',
      'tenantId',
    ]);
    expect(digestCappedInitialLiquidityStage0DynamicObservationCommitment(observation)).toBe(
      `sha256:${createHash('sha256').update(serialized).digest('hex')}`,
    );
    expect(review.observationDigest).toBe(
      digestCappedInitialLiquidityStage0DynamicObservationCommitment(observation),
    );
    expect(digestCappedInitialLiquidityStage0DynamicObservationCommitment({
      ...observation,
      freshReviewDigest: `sha256:${'f'.repeat(64)}`,
    })).not.toBe(digestCappedInitialLiquidityStage0DynamicObservationCommitment(observation));
    expect(canonicalizeCappedInitialLiquidityStage0FreshDynamicReadOnlyReview({
      ...review,
      observationDigest: `sha256:${'f'.repeat(64)}`,
    })).toBeNull();
  });

  it('keeps the collector attenuated and free of mutation or transport capabilities', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0RunAssessmentDynamicCollector.ts', import.meta.url),
      'utf8',
    );

    expect(source).toContain('collectCappedInitialLiquidityStage0ReadOnlyFacts');
    expect(source).toContain('loadTrustedStage0DynamicReviewSnapshot():');
    expect(source).not.toMatch(/from\s+['"]@solana\//);
    expect(source).not.toMatch(/\b(?:PrismaClient|createPrisma|\$queryRaw|\$executeRaw|\$transaction|issueTrustedRunReadiness)\b/);
    expect(source).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
    expect(source).not.toMatch(/\b(?:fetch|Date\.now|console)\b/);
  });
});
