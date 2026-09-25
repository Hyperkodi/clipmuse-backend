import { describe, expect, it } from 'vitest';
import {
  digestCappedInitialLiquidityStage0ApprovalPayload,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalState.js';
import {
  approvalFromCappedInitialLiquidityStage0ReviewedScope,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalPreparation.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
  prepareCappedInitialLiquidityStage0PreReadinessScope,
} from '../src/devnet/cappedInitialLiquidityStage0PreReadinessScope.js';
import {
  createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource,
  isCappedInitialLiquidityStage0TrustedPreReadinessWorkResult,
  trustedCappedInitialLiquidityStage0PreReadinessScopeCommitment,
  type CappedInitialLiquidityStage0PreReadinessWorkLocator,
  type CappedInitialLiquidityStage0PreReadinessWorkReadOnlyQueryPort,
  type CappedInitialLiquidityStage0TrustedPreReadinessWorkResult,
} from '../src/devnet/cappedInitialLiquidityStage0PreReadinessWorkSource.js';
import {
  createCappedInitialLiquidityStage0TrustedFixture,
  fixtureApprovalIssuedAtUnixMs,
} from './support/capped-devnet-stage0-trusted-fixture.js';
import {
  digestCappedInitialLiquidityStage0ReviewedCandidateInput,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidatePayload.js';

const databaseNowUnixMs = fixtureApprovalIssuedAtUnixMs + 1_000n;

function date(unixMs: bigint): Date {
  return new Date(Number(unixMs));
}

type QueryCall = Readonly<{
  strings: readonly string[];
  values: readonly unknown[];
}>;

function queryPortFor(
  rows: readonly unknown[],
  calls: QueryCall[],
  error: Error | null = null,
): CappedInitialLiquidityStage0PreReadinessWorkReadOnlyQueryPort {
  return {
    async $queryRaw<T>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T> {
      calls.push(Object.freeze({ strings: Object.freeze([...strings]), values: Object.freeze([...values]) }));
      if (error !== null) throw error;
      return rows as T;
    },
  };
}

async function buildFixture() {
  const work = await createCappedInitialLiquidityStage0TrustedFixture();
  const locator: CappedInitialLiquidityStage0PreReadinessWorkLocator = Object.freeze({
    candidateId: work.candidate.candidateId,
    approvalId: work.approval.approval.approvalId,
    projectWalletId: work.candidate.projectWalletId,
    tenantId: work.candidate.approvedByTenantId,
    runId: work.candidate.runId,
  });
  const input = { plan: work.plan, observed: work.observed, priorReview: work.priorReview };
  const reviewedInputJson = serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  const reviewedInputDigest = digestCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  if (reviewedInputJson === null || reviewedInputDigest === null) {
    throw new Error('expected canonical reviewed input');
  }
  const approval = work.approval;
  const expected = prepareCappedInitialLiquidityStage0PreReadinessScope({
    candidate: work.candidate,
    approval,
    activeScope: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
      tenantId: locator.tenantId,
      projectWalletId: locator.projectWalletId,
      projectWalletAddress: work.candidate.projectWalletAddress,
      runId: locator.runId,
      state: 'ACTIVE',
    },
  });
  if (expected.scope === null || expected.scopeDigest === null) {
    throw new Error('expected canonical pre-readiness scope');
  }

  const row = {
    databaseNow: date(databaseNowUnixMs),

    candidateId: locator.candidateId,
    candidateSchemaVersion: 1,
    candidateProjectWalletId: locator.projectWalletId,
    candidateTenantId: locator.tenantId,
    candidateReviewedInputDigest: reviewedInputDigest,
    candidateReviewedInputJson: reviewedInputJson,
    candidateRunId: locator.runId,
    candidateProjectWalletAddress: work.candidate.projectWalletAddress,
    candidateReviewDigest: work.candidate.reviewDigest,
    candidateMessageSha256: work.candidate.messageSha256,
    candidateMaxStage0DebitLamports: work.candidate.maxStage0DebitLamports,
    candidateExpiresAt: date(fixtureApprovalIssuedAtUnixMs + 300_000n),
    candidateState: 'ISSUED',
    candidateRevision: 2n,
    candidateCreatedAt: date(fixtureApprovalIssuedAtUnixMs),
    candidateStateChangedAt: date(fixtureApprovalIssuedAtUnixMs + 1n),
    candidateIssuanceAttemptId: 'issuance_stage0_pre_readiness_work_source_test',
    candidateIssuedApprovalId: locator.approvalId,
    candidateFailureCode: null,

    approvalId: locator.approvalId,
    approvalSchemaVersion: approval.schemaVersion,
    approvalProjectWalletId: locator.projectWalletId,
    approvalTenantId: locator.tenantId,
    approvalDigest: approval.approvalDigest,
    approvalRunId: locator.runId,
    approvalProjectWalletAddress: work.candidate.projectWalletAddress,
    approvalReviewDigest: work.candidate.reviewDigest,
    approvalMessageSha256: work.candidate.messageSha256,
    approvalMaxStage0DebitLamports: work.candidate.maxStage0DebitLamports,
    approvalExpiresAt: date(approval.approval.expiresAtUnixMs),
    approvalState: 'PENDING',
    approvalRevision: 0n,
    approvalIssuedAt: date(approval.issuedAtUnixMs),
    approvalStateChangedAt: date(approval.stateChangedAtUnixMs),
    approvalConsumptionId: null,
    approvalFailureCode: null,

    walletId: locator.projectWalletId,
    walletTenantId: locator.tenantId,
    walletPublicAddress: work.candidate.projectWalletAddress,
    activeTenantId: locator.tenantId,
    activeTenantStatus: 'ACTIVE',
  };
  return { locator, row, expected };
}

function expectBlocked(result: CappedInitialLiquidityStage0TrustedPreReadinessWorkResult): void {
  expect(result.status).toBe('BLOCKED');
  expect(result.executionAuthorization).toBe('NOT_GRANTED');
  expect(result.signingAuthorization).toBe('NOT_GRANTED');
  expect(result.broadcastAuthorization).toBe('NOT_GRANTED');
  expect(result.scopeDigest).toBeNull();
  expect(result.blockers).toHaveLength(1);
  expect(isCappedInitialLiquidityStage0TrustedPreReadinessWorkResult(result)).toBe(true);
}

describe('private Stage 0 pre-readiness work source', () => {
  it('loads one fixed durable tuple and returns only a branded sanitized scope commitment', async () => {
    const fixture = await buildFixture();
    const calls: QueryCall[] = [];
    const mutableLocator = { ...fixture.locator };
    const source = createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource(
      mutableLocator,
      queryPortFor([fixture.row], calls),
    );
    mutableLocator.candidateId = 'candidate_mutated_after_factory';
    mutableLocator.approvalId = 'approval_mutated_after_factory';

    const result = await source.loadTrustedStage0PreReadinessWork();

    expect(Object.keys(result).sort()).toEqual([
      'blockers',
      'broadcastAuthorization',
      'executionAuthorization',
      'scopeDigest',
      'signingAuthorization',
      'status',
    ]);
    expect(result).toEqual({
      status: 'SCOPE_BOUND',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      scopeDigest: fixture.expected.scopeDigest,
      blockers: [],
    });
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.blockers)).toBe(true);
    expect(isCappedInitialLiquidityStage0TrustedPreReadinessWorkResult(result)).toBe(true);
    expect(trustedCappedInitialLiquidityStage0PreReadinessScopeCommitment(result, fixture.locator)).toEqual({
      scopeDigest: fixture.expected.scopeDigest,
    });
    expect(trustedCappedInitialLiquidityStage0PreReadinessScopeCommitment(result, {
      ...fixture.locator,
      runId: 'devnet-stage0-pre-readiness-other',
    })).toBeNull();
    const copiedResult = { ...result, blockers: [] };
    expect(isCappedInitialLiquidityStage0TrustedPreReadinessWorkResult(copiedResult)).toBe(false);
    expect(trustedCappedInitialLiquidityStage0PreReadinessScopeCommitment(copiedResult, fixture.locator)).toBeNull();

    expect(calls).toHaveLength(1);
    expect(calls[0]?.values).toEqual([
      fixture.locator.candidateId,
      fixture.locator.projectWalletId,
      fixture.locator.tenantId,
      fixture.locator.runId,
      fixture.locator.approvalId,
      fixture.locator.approvalId,
    ]);
    expect(calls[0]?.strings.join('')).toContain('LIMIT 2');

    await expect((source.loadTrustedStage0PreReadinessWork as unknown as (ignored: unknown) => Promise<unknown>)({
      candidateId: 'caller_controlled_other_candidate',
    })).resolves.toMatchObject({ status: 'SCOPE_BOUND', scopeDigest: fixture.expected.scopeDigest });
  });

  it('fails closed for durable corruption, unavailable tuples, query errors, and invalid factory inputs', async () => {
    const fixture = await buildFixture();
    const farFutureApprovalExpiresAtUnixMs = fixtureApprovalIssuedAtUnixMs + 300_001n;
    const farFutureApproval = approvalFromCappedInitialLiquidityStage0ReviewedScope({
      runId: fixture.row.approvalRunId,
      projectWalletAddress: fixture.row.approvalProjectWalletAddress,
      reviewDigest: fixture.row.approvalReviewDigest,
      messageSha256: fixture.row.approvalMessageSha256,
      maxStage0DebitLamports: fixture.row.approvalMaxStage0DebitLamports,
    }, fixture.row.approvalId, farFutureApprovalExpiresAtUnixMs);
    const farFutureApprovalDigest = farFutureApproval === null
      ? null
      : digestCappedInitialLiquidityStage0ApprovalPayload(farFutureApproval);
    if (farFutureApprovalDigest === null) throw new Error('expected recomputed far-future approval digest');
    const cases: ReadonlyArray<Readonly<{ label: string; row: Record<string, unknown> }>> = [
      { label: 'candidate state', row: { ...fixture.row, candidateState: 'ISSUING' } },
      { label: 'candidate revision', row: { ...fixture.row, candidateRevision: 1n } },
      { label: 'candidate input bytes', row: { ...fixture.row, candidateReviewedInputJson: `${fixture.row.candidateReviewedInputJson} ` } },
      { label: 'candidate input digest', row: { ...fixture.row, candidateReviewedInputDigest: `sha256:${'a'.repeat(64)}` } },
      { label: 'candidate reconstructed scope', row: { ...fixture.row, candidateMaxStage0DebitLamports: fixture.row.candidateMaxStage0DebitLamports + 1n } },
      { label: 'candidate future state timestamp', row: { ...fixture.row, candidateStateChangedAt: date(databaseNowUnixMs + 1n) } },
      { label: 'approval state', row: { ...fixture.row, approvalState: 'CONSUMING' } },
      { label: 'approval revision', row: { ...fixture.row, approvalRevision: 1n } },
      { label: 'approval claim', row: { ...fixture.row, approvalConsumptionId: 'consumption_stage0_other' } },
      { label: 'approval digest', row: { ...fixture.row, approvalDigest: `sha256:${'b'.repeat(64)}` } },
      { label: 'approval expiry', row: { ...fixture.row, approvalExpiresAt: date(databaseNowUnixMs) } },
      {
        label: 'approval exceeds issuing TTL despite a valid recomputed digest',
        row: {
          ...fixture.row,
          approvalExpiresAt: date(farFutureApprovalExpiresAtUnixMs),
          approvalDigest: farFutureApprovalDigest,
        },
      },
      { label: 'wallet address', row: { ...fixture.row, walletPublicAddress: '11111111111111111111111111111111' } },
      { label: 'inactive tenant', row: { ...fixture.row, activeTenantStatus: 'SUSPENDED' } },
      { label: 'noncanonical tenant scope', row: { ...fixture.row, activeTenantId: 'tenant_stage0_other' } },
      { label: 'invalid database clock', row: { ...fixture.row, databaseNow: new Date('invalid') } },
    ];

    for (const testCase of cases) {
      const source = createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource(
        fixture.locator,
        queryPortFor([testCase.row], []),
      );
      expectBlocked(await source.loadTrustedStage0PreReadinessWork());
    }

    const noRow = createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource(fixture.locator, queryPortFor([], []));
    const ambiguous = createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource(
      fixture.locator,
      queryPortFor([fixture.row, fixture.row], []),
    );
    const unavailable = createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource(
      fixture.locator,
      queryPortFor([], [], new Error('query failed')),
    );
    const invalidLocator = createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource(
      { ...fixture.locator, extra: true },
      queryPortFor([fixture.row], []),
    );
    const invalidPort = createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource(fixture.locator, {});

    expectBlocked(await noRow.loadTrustedStage0PreReadinessWork());
    expectBlocked(await ambiguous.loadTrustedStage0PreReadinessWork());
    expectBlocked(await unavailable.loadTrustedStage0PreReadinessWork());
    expectBlocked(await invalidLocator.loadTrustedStage0PreReadinessWork());
    expectBlocked(await invalidPort.loadTrustedStage0PreReadinessWork());
  });
});
