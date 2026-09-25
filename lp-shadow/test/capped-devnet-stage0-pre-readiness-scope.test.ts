import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
  digestCappedInitialLiquidityStage0ApprovalPayload,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalState.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0PreReadinessScope,
  digestCappedInitialLiquidityStage0PreReadinessScope,
  prepareCappedInitialLiquidityStage0PreReadinessScope,
  serializeCappedInitialLiquidityStage0PreReadinessScope,
} from '../src/devnet/cappedInitialLiquidityStage0PreReadinessScope.js';

const tenantId = 'tenant-stage0-pre-readiness';
const projectWalletId = 'wallet-stage0-pre-readiness';
const projectWalletAddress = 'So11111111111111111111111111111111111111112';
const runId = 'devnet-stage0-pre-readiness-20260815-a';
const approvalId = 'approval-stage0-pre-readiness';
const candidateId = 'candidate-stage0-pre-readiness';
const reviewDigest = 'sha256:' + 'a'.repeat(64);
const messageSha256 = 'sha256:' + 'b'.repeat(64);
const approvalIssuedAtUnixMs = 1_000_000n;
const approvalExpiresAtUnixMs = 1_060_000n;
const maxStage0DebitLamports = 132_000_000n;

function rawApproval(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const { approval: rawPayload, ...recordOverrides } = overrides;
  const rawApprovalPayload = {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
    approvalId,
    authorization: 'SIGN_ONLY' as const,
    approved: true as const,
    stage: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
    runId,
    projectWalletAddress,
    reviewDigest,
    messageSha256,
    maxStage0DebitLamports,
    expiresAtUnixMs: approvalExpiresAtUnixMs,
  };
  const approval = rawPayload !== null && typeof rawPayload === 'object'
    ? { ...rawApprovalPayload, ...rawPayload }
    : rawApprovalPayload;
  const approvalDigest = digestCappedInitialLiquidityStage0ApprovalPayload(approval);
  if (approvalDigest === null) throw new Error('expected canonical test approval payload');
  return {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
    approval,
    approvalDigest,
    state: 'PENDING' as const,
    revision: 0n,
    issuedAtUnixMs: approvalIssuedAtUnixMs,
    stateChangedAtUnixMs: approvalIssuedAtUnixMs,
    consumptionId: null,
    failureCode: null,
    ...recordOverrides,
  };
}

function rawInput(overrides: Readonly<{
  candidate?: Record<string, unknown>;
  approval?: Record<string, unknown>;
  activeScope?: Record<string, unknown>;
}> = {}): Record<string, unknown> {
  return {
    candidate: {
      candidateId,
      projectWalletId,
      approvedByTenantId: tenantId,
      state: 'ISSUED' as const,
      runId,
      projectWalletAddress,
      reviewDigest,
      messageSha256,
      maxStage0DebitLamports,
      issuedApprovalId: approvalId,
      failureCode: null,
      ...overrides.candidate,
    },
    approval: rawApproval(overrides.approval),
    activeScope: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
      tenantId,
      projectWalletId,
      projectWalletAddress,
      runId,
      state: 'ACTIVE' as const,
      ...overrides.activeScope,
    },
  };
}

describe('capped Devnet Stage 0 pre-readiness scope', () => {
  it('binds only the exact ISSUED candidate, linked PENDING approval, and declared ACTIVE scope', () => {
    const result = prepareCappedInitialLiquidityStage0PreReadinessScope(rawInput());

    expect(result.report).toEqual({
      status: 'SCOPE_BOUND',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      blockers: [],
    });
    expect(result.scope).toMatchObject({
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_KIND,
      candidateId,
      approvalId,
      tenantId,
      projectWalletId,
      projectWalletAddress,
      runId,
      originalReviewDigest: reviewDigest,
      originalMessageSha256: messageSha256,
      maxStage0DebitLamports,
    });
    expect(result.scopeDigest).toBe(digestCappedInitialLiquidityStage0PreReadinessScope(result.scope));
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.scope)).toBe(true);
    expect(Object.isFrozen(result.report)).toBe(true);
  });

  it('uses stable canonical JSON and a digest that binds every material scope field', () => {
    const prepared = prepareCappedInitialLiquidityStage0PreReadinessScope(rawInput());
    if (prepared.scope === null) throw new Error('expected bound scope');
    const reordered = Object.fromEntries(Object.entries(prepared.scope).reverse());
    const serialized = serializeCappedInitialLiquidityStage0PreReadinessScope(prepared.scope);
    const changed = { ...prepared.scope, candidateId: 'candidate-stage0-pre-readiness-other' };

    expect(serialized).toBe(JSON.stringify({
      approvalDigest: prepared.scope.approvalDigest,
      approvalExpiresAtUnixMs: approvalExpiresAtUnixMs.toString(),
      approvalId,
      approvalIssuedAtUnixMs: approvalIssuedAtUnixMs.toString(),
      candidateId,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_KIND,
      maxStage0DebitLamports: maxStage0DebitLamports.toString(),
      originalMessageSha256: messageSha256,
      originalReviewDigest: reviewDigest,
      projectWalletAddress,
      projectWalletId,
      runId,
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_PRE_READINESS_SCOPE_SCHEMA_VERSION,
      tenantId,
    }));
    expect(serializeCappedInitialLiquidityStage0PreReadinessScope(reordered)).toBe(serialized);
    expect(canonicalizeCappedInitialLiquidityStage0PreReadinessScope(reordered)).toEqual(prepared.scope);
    expect(digestCappedInitialLiquidityStage0PreReadinessScope(changed)).not.toBe(prepared.scopeDigest);
  });

  it('fails closed for state, version, digest, link, and reserved-run violations', () => {
    const cases: ReadonlyArray<Readonly<{
      label: string;
      input: Record<string, unknown>;
      blocker: string;
    }>> = [
      {
        label: 'candidate not issued',
        input: rawInput({ candidate: { state: 'REVIEWED' } }),
        blocker: 'CANDIDATE_NOT_ISSUED',
      },
      {
        label: 'approval not pending',
        input: rawInput({ approval: { state: 'CONSUMING', revision: 1n, consumptionId: 'claim-stage0' } }),
        blocker: 'APPROVAL_NOT_PENDING',
      },
      {
        label: 'active scope wrong version',
        input: rawInput({ activeScope: { schemaVersion: 2 } }),
        blocker: 'DECLARED_ACTIVE_SCOPE_INVALID',
      },
      {
        label: 'active scope not active',
        input: rawInput({ activeScope: { state: 'INACTIVE' } }),
        blocker: 'DECLARED_ACTIVE_SCOPE_NOT_ACTIVE',
      },
      {
        label: 'approval digest altered',
        input: rawInput({ approval: { approvalDigest: 'sha256:' + '0'.repeat(64) } }),
        blocker: 'APPROVAL_INVALID',
      },
      {
        label: 'candidate approval link altered',
        input: rawInput({ candidate: { issuedApprovalId: 'approval-stage0-pre-readiness-other' } }),
        blocker: 'CANDIDATE_APPROVAL_LINK_MISMATCH',
      },
      {
        label: 'approval run link altered',
        input: rawInput({ approval: { approval: { runId: 'devnet-stage0-pre-readiness-20260815-b' } } }),
        blocker: 'CANDIDATE_APPROVAL_LINK_MISMATCH',
      },
      {
        label: 'active wallet scope altered',
        input: rawInput({ activeScope: { projectWalletId: 'wallet-stage0-pre-readiness-other' } }),
        blocker: 'DECLARED_ACTIVE_SCOPE_MISMATCH',
      },
      {
        label: 'reserved current run',
        input: rawInput({ candidate: { runId: 'current' } }),
        blocker: 'CANDIDATE_INVALID',
      },
      {
        label: 'widened root schema',
        input: { ...rawInput(), extra: true },
        blocker: 'INPUT_SCHEMA_INVALID',
      },
    ];

    for (const testCase of cases) {
      const result = prepareCappedInitialLiquidityStage0PreReadinessScope(testCase.input);
      expect(result.scope, testCase.label).toBeNull();
      expect(result.scopeDigest, testCase.label).toBeNull();
      expect(result.report.status, testCase.label).toBe('BLOCKED');
      expect(result.report.blockers.map((blocker) => blocker.code), testCase.label).toEqual([testCase.blocker]);
      expect(result.report.executionAuthorization, testCase.label).toBe('NOT_GRANTED');
      expect(result.report.signingAuthorization, testCase.label).toBe('NOT_GRANTED');
      expect(result.report.broadcastAuthorization, testCase.label).toBe('NOT_GRANTED');
    }

    const prepared = prepareCappedInitialLiquidityStage0PreReadinessScope(rawInput());
    if (prepared.scope === null) throw new Error('expected bound scope');
    expect(canonicalizeCappedInitialLiquidityStage0PreReadinessScope({ ...prepared.scope, runId: 'current' })).toBeNull();
    expect(canonicalizeCappedInitialLiquidityStage0PreReadinessScope({
      ...prepared.scope,
      approvalDigest: 'sha256:' + 'c'.repeat(64),
    })).toBeNull();
    expect(serializeCappedInitialLiquidityStage0PreReadinessScope({ ...prepared.scope, extra: true })).toBeNull();
    expect(digestCappedInitialLiquidityStage0PreReadinessScope({ ...prepared.scope, approvalDigest: 'bad' })).toBeNull();
  });

  it('remains a data-only boundary with no readiness, persistence, RPC, custody, signing, or sender dependency', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0PreReadinessScope.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/cappedInitialLiquidityStage0(?:PreSignReadiness|PreSignWorkSource|RunReadiness|RunAssessment|RunStateStore)/);
    expect(source).not.toMatch(/\b(?:isFresh|isClean)\b/);
    expect(source).not.toMatch(/from\s+['"]@solana\//);
    expect(source).not.toMatch(/\b(?:PrismaClient|createPrisma|\$queryRaw|\$executeRaw|\$transaction|issueTrustedRunReadiness)\b/);
    expect(source).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process|process)['"]/);
    expect(source).not.toMatch(/\b(?:fetch|Date\.now|console)\b/);
  });
});
