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
  digestCappedInitialLiquidityStage0PreReadinessScope,
  prepareCappedInitialLiquidityStage0PreReadinessScope,
} from '../src/devnet/cappedInitialLiquidityStage0PreReadinessScope.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES,
  canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence,
  digestCappedInitialLiquidityStage0RunArtifactEvidence,
  inspectCappedInitialLiquidityStage0RunArtifactEvidence,
  serializeCappedInitialLiquidityStage0RunArtifactEvidence,
  type CappedInitialLiquidityStage0RunArtifactType,
} from '../src/devnet/cappedInitialLiquidityStage0RunArtifactEvidence.js';

const tenantId = 'tenant-stage0-artifact-evidence';
const projectWalletId = 'wallet-stage0-artifact-evidence';
const projectWalletAddress = 'So11111111111111111111111111111111111111112';
const runId = 'devnet-stage0-artifact-evidence-20260815-a';
const approvalId = 'approval-stage0-artifact-evidence';
const candidateId = 'candidate-stage0-artifact-evidence';
const reviewDigest = 'sha256:' + 'a'.repeat(64);
const messageSha256 = 'sha256:' + 'b'.repeat(64);
const approvalIssuedAtUnixMs = 1_000_000n;
const approvalExpiresAtUnixMs = 1_060_000n;
const maxStage0DebitLamports = 132_000_000n;

const artifactReferences: Readonly<Record<CappedInitialLiquidityStage0RunArtifactType, string>> = {
  POOL: '11111111111111111111111111111111',
  POSITION: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  INTENT: 'intent-stage0-artifact-evidence',
  MINT: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb',
  ATA: 'SysvarRent111111111111111111111111111111111',
};

const digest = (character: string) => `sha256:${character.repeat(64)}`;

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
  if (approvalDigest === null) throw new Error('expected canonical approval payload');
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

type ScopeOverrides = Readonly<{
  tenantId?: string;
  projectWalletId?: string;
  projectWalletAddress?: string;
  runId?: string;
  approvalId?: string;
  candidateId?: string;
  reviewDigest?: string;
  messageSha256?: string;
  maxStage0DebitLamports?: bigint;
  approvalIssuedAtUnixMs?: bigint;
  approvalExpiresAtUnixMs?: bigint;
}>;

function scopeFor(overrides: ScopeOverrides | string = {}) {
  const values: Required<ScopeOverrides> = typeof overrides === 'string'
    ? {
      tenantId,
      projectWalletId,
      projectWalletAddress,
      runId,
      approvalId,
      candidateId: overrides,
      reviewDigest,
      messageSha256,
      maxStage0DebitLamports,
      approvalIssuedAtUnixMs,
      approvalExpiresAtUnixMs,
    }
    : {
      tenantId,
      projectWalletId,
      projectWalletAddress,
      runId,
      approvalId,
      candidateId,
      reviewDigest,
      messageSha256,
      maxStage0DebitLamports,
      approvalIssuedAtUnixMs,
      approvalExpiresAtUnixMs,
      ...overrides,
    };
  const prepared = prepareCappedInitialLiquidityStage0PreReadinessScope({
    candidate: {
      candidateId: values.candidateId,
      projectWalletId: values.projectWalletId,
      approvedByTenantId: values.tenantId,
      state: 'ISSUED' as const,
      runId: values.runId,
      projectWalletAddress: values.projectWalletAddress,
      reviewDigest: values.reviewDigest,
      messageSha256: values.messageSha256,
      maxStage0DebitLamports: values.maxStage0DebitLamports,
      issuedApprovalId: values.approvalId,
      failureCode: null,
    },
    approval: rawApproval({
      approval: {
        approvalId: values.approvalId,
        runId: values.runId,
        projectWalletAddress: values.projectWalletAddress,
        reviewDigest: values.reviewDigest,
        messageSha256: values.messageSha256,
        maxStage0DebitLamports: values.maxStage0DebitLamports,
        expiresAtUnixMs: values.approvalExpiresAtUnixMs,
      },
      issuedAtUnixMs: values.approvalIssuedAtUnixMs,
      stateChangedAtUnixMs: values.approvalIssuedAtUnixMs,
    }),
    activeScope: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
      tenantId: values.tenantId,
      projectWalletId: values.projectWalletId,
      projectWalletAddress: values.projectWalletAddress,
      runId: values.runId,
      state: 'ACTIVE' as const,
    },
  });
  if (prepared.scope === null || prepared.scopeDigest === null) {
    throw new Error('expected canonical Stage 0 scope');
  }
  return prepared.scope;
}

const scope = scopeFor();

function rawReference(
  artifactType: CappedInitialLiquidityStage0RunArtifactType,
  value = artifactReferences[artifactType],
): Record<string, unknown> {
  return {
    kind: artifactType === 'INTENT' ? 'DURABLE_INTENT_ID' : 'SOLANA_ADDRESS',
    value,
  };
}

function rawArtifact(
  artifactType: CappedInitialLiquidityStage0RunArtifactType,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    artifactType,
    correlation: 'NONE' as const,
    expectedArtifactReference: null,
    observedArtifactReference: null,
    observedArtifactDigest: null,
    ...overrides,
  };
}

function expectedArtifact(
  artifactType: CappedInitialLiquidityStage0RunArtifactType,
  digestCharacter = 'c',
): Record<string, unknown> {
  const reference = rawReference(artifactType);
  return rawArtifact(artifactType, {
    correlation: 'EXPECTED' as const,
    expectedArtifactReference: reference,
    observedArtifactReference: { ...reference },
    observedArtifactDigest: digest(digestCharacter),
  });
}

function unexpectedArtifact(
  artifactType: CappedInitialLiquidityStage0RunArtifactType,
): Record<string, unknown> {
  const expectedReference = rawReference(artifactType);
  const observedReference = rawReference(
    artifactType,
    artifactType === 'INTENT'
      ? 'intent-stage0-artifact-evidence-other'
      : 'BPFLoader1111111111111111111111111111111111',
  );
  return rawArtifact(artifactType, {
    correlation: 'UNEXPECTED' as const,
    expectedArtifactReference: expectedReference,
    observedArtifactReference: observedReference,
    observedArtifactDigest: digest('d'),
  });
}

function rawArtifacts(
  replacements: Partial<Record<CappedInitialLiquidityStage0RunArtifactType, Record<string, unknown>>> = {},
): Record<string, unknown>[] {
  return CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES.map((artifactType) =>
    replacements[artifactType] ?? rawArtifact(artifactType));
}

function rawSnapshot(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const scopeValue = Object.hasOwn(overrides, 'scope') ? overrides.scope : scope;
  const derivedScopeDigest = digestCappedInitialLiquidityStage0PreReadinessScope(scopeValue);
  return {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
    scope: scopeValue,
    scopeDigest: derivedScopeDigest,
    observedAtUnixMs: 1_000_000n,
    observedSlot: 124n,
    artifacts: rawArtifacts(),
    ...overrides,
  };
}

describe('capped Devnet Stage 0 run-artifact evidence', () => {
  it('canonicalizes a complete exact five-role diagnostic and binds the full immutable scope', () => {
    const input = rawSnapshot({
      artifacts: [...rawArtifacts()].reverse(),
    });
    const canonical = canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence(input);
    const serialized = serializeCappedInitialLiquidityStage0RunArtifactEvidence(input);

    expect(canonical).not.toBeNull();
    expect(canonical?.artifacts.map((artifact) => artifact.artifactType)).toEqual([
      'POOL',
      'POSITION',
      'INTENT',
      'MINT',
      'ATA',
    ]);
    expect(canonical?.scope).toMatchObject({
      tenantId,
      projectWalletId,
      projectWalletAddress,
      runId,
      candidateId,
      approvalId,
      approvalDigest: scope.approvalDigest,
    });
    expect(canonical?.scopeDigest).toBe(digestCappedInitialLiquidityStage0PreReadinessScope(scope));
    expect(Object.isFrozen(canonical)).toBe(true);
    expect(Object.isFrozen(canonical?.scope)).toBe(true);
    expect(Object.isFrozen(canonical?.artifacts)).toBe(true);
    expect(Object.isFrozen(canonical?.artifacts[0])).toBe(true);

    expect(JSON.parse(serialized ?? '')).toEqual({
      artifacts: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES.map((artifactType) => ({
        artifactType,
        correlation: 'NONE',
        expectedArtifactReference: null,
        observedArtifactDigest: null,
        observedArtifactReference: null,
      })),
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
      observedAtUnixMs: '1000000',
      observedSlot: '124',
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
      scope: {
        approvalDigest: scope.approvalDigest,
        approvalExpiresAtUnixMs: approvalExpiresAtUnixMs.toString(),
        approvalId,
        approvalIssuedAtUnixMs: approvalIssuedAtUnixMs.toString(),
        candidateId,
        kind: scope.kind,
        maxStage0DebitLamports: maxStage0DebitLamports.toString(),
        originalMessageSha256: messageSha256,
        originalReviewDigest: reviewDigest,
        projectWalletAddress,
        projectWalletId,
        runId,
        schemaVersion: scope.schemaVersion,
        tenantId,
      },
      scopeDigest: digestCappedInitialLiquidityStage0PreReadinessScope(scope),
    });
  });

  it('has one stable digest despite input row order and treats expected artifacts as data only', () => {
    const forward = rawSnapshot({
      artifacts: rawArtifacts({ POOL: expectedArtifact('POOL') }),
    });
    const reverse = rawSnapshot({
      artifacts: [...rawArtifacts({ POOL: expectedArtifact('POOL') })].reverse(),
    });
    const report = inspectCappedInitialLiquidityStage0RunArtifactEvidence({
      evidence: forward,
      expectedScope: scope,
    });

    expect(serializeCappedInitialLiquidityStage0RunArtifactEvidence(forward)).toBe(
      serializeCappedInitialLiquidityStage0RunArtifactEvidence(reverse),
    );
    expect(digestCappedInitialLiquidityStage0RunArtifactEvidence(forward)).toBe(
      digestCappedInitialLiquidityStage0RunArtifactEvidence(reverse),
    );
    expect(report).toEqual({
      status: 'DIAGNOSTIC_ONLY',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      evidenceDigest: digestCappedInitialLiquidityStage0RunArtifactEvidence(forward),
      scopeDigest: digestCappedInitialLiquidityStage0PreReadinessScope(scope),
      tenantId,
      projectWalletId,
      projectWalletAddress,
      runId,
      candidateId,
      approvalId,
      approvalDigest: scope.approvalDigest,
      noneArtifactTypes: ['POSITION', 'INTENT', 'MINT', 'ATA'],
      expectedArtifactTypes: ['POOL'],
      unexpectedArtifactTypes: [],
      blockers: [],
    });
  });

  it('binds every material artifact observation, observation context, and scope field into its digest', () => {
    const expectedPool = expectedArtifact('POOL', 'c');
    const unexpectedPool = rawArtifact('POOL', {
      correlation: 'UNEXPECTED' as const,
      expectedArtifactReference: null,
      observedArtifactReference: rawReference('POOL'),
      observedArtifactDigest: digest('c'),
    });
    const unexpectedPoolReferenceBaseline = rawArtifact('POOL', {
      correlation: 'UNEXPECTED' as const,
      expectedArtifactReference: rawReference('POOL', 'BPFLoader1111111111111111111111111111111111'),
      observedArtifactReference: rawReference('POOL', 'Stake11111111111111111111111111111111111111'),
      observedArtifactDigest: digest('c'),
    });
    const unexpectedPoolWithDifferentExpectedReference = rawArtifact('POOL', {
      correlation: 'UNEXPECTED' as const,
      expectedArtifactReference: rawReference('POOL', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),
      observedArtifactReference: rawReference('POOL', 'Stake11111111111111111111111111111111111111'),
      observedArtifactDigest: digest('c'),
    });
    const unexpectedPoolWithDifferentObservedReference = rawArtifact('POOL', {
      correlation: 'UNEXPECTED' as const,
      expectedArtifactReference: rawReference('POOL', 'BPFLoader1111111111111111111111111111111111'),
      observedArtifactReference: rawReference('POOL', 'Vote111111111111111111111111111111111111111'),
      observedArtifactDigest: digest('c'),
    });
    const expectedPoolWithDifferentDigest = expectedArtifact('POOL', 'd');
    const alteredScope = scopeFor({ candidateId: 'candidate-stage0-artifact-evidence-digest-other' });
    const base = rawSnapshot({ artifacts: rawArtifacts({ POOL: expectedPool }) });
    const unexpectedReferenceBase = rawSnapshot({
      artifacts: rawArtifacts({ POOL: unexpectedPoolReferenceBaseline }),
    });
    const expectedReferenceChanged = rawSnapshot({
      artifacts: rawArtifacts({ POOL: unexpectedPoolWithDifferentExpectedReference }),
    });
    const observedReferenceChanged = rawSnapshot({
      artifacts: rawArtifacts({ POOL: unexpectedPoolWithDifferentObservedReference }),
    });
    const variants: ReadonlyArray<Readonly<{ label: string; evidence: Record<string, unknown> }>> = [
      {
        label: 'artifact correlation',
        evidence: rawSnapshot({ artifacts: rawArtifacts({ POOL: unexpectedPool }) }),
      },
      {
        label: 'observed artifact digest',
        evidence: rawSnapshot({ artifacts: rawArtifacts({ POOL: expectedPoolWithDifferentDigest }) }),
      },
      {
        label: 'observation timestamp',
        evidence: rawSnapshot({
          artifacts: rawArtifacts({ POOL: expectedPool }),
          observedAtUnixMs: 1_000_001n,
        }),
      },
      {
        label: 'observation slot',
        evidence: rawSnapshot({
          artifacts: rawArtifacts({ POOL: expectedPool }),
          observedSlot: 125n,
        }),
      },
      {
        label: 'canonical bound scope',
        evidence: rawSnapshot({
          artifacts: rawArtifacts({ POOL: expectedPool }),
          scope: alteredScope,
          scopeDigest: digestCappedInitialLiquidityStage0PreReadinessScope(alteredScope),
        }),
      },
    ];
    const baseDigest = digestCappedInitialLiquidityStage0RunArtifactEvidence(base);
    expect(baseDigest).not.toBeNull();

    for (const testCase of variants) {
      const variantDigest = digestCappedInitialLiquidityStage0RunArtifactEvidence(testCase.evidence);
      expect(variantDigest, testCase.label).not.toBeNull();
      expect(variantDigest, testCase.label).not.toBe(baseDigest);
    }

    const expectedReferenceBaseDigest = digestCappedInitialLiquidityStage0RunArtifactEvidence(
      unexpectedReferenceBase,
    );
    expect(expectedReferenceBaseDigest).not.toBeNull();
    expect(digestCappedInitialLiquidityStage0RunArtifactEvidence(expectedReferenceChanged)).not.toBe(
      expectedReferenceBaseDigest,
    );
    expect(digestCappedInitialLiquidityStage0RunArtifactEvidence(observedReferenceChanged)).not.toBe(
      expectedReferenceBaseDigest,
    );

    const serializedExpected = JSON.parse(
      serializeCappedInitialLiquidityStage0RunArtifactEvidence(base) ?? '',
    ) as { artifacts: Array<{ correlation: string }> };
    const serializedUnexpected = JSON.parse(
      serializeCappedInitialLiquidityStage0RunArtifactEvidence(unexpectedReferenceBase) ?? '',
    ) as { artifacts: Array<{ correlation: string }> };
    expect(serializedExpected.artifacts[0]?.correlation).toBe('EXPECTED');
    expect(serializedUnexpected.artifacts[0]?.correlation).toBe('UNEXPECTED');
  });

  it('keeps explicitly unexpected artifacts visible and blocks the diagnostic report', () => {
    const evidence = rawSnapshot({
      artifacts: rawArtifacts({ ATA: unexpectedArtifact('ATA') }),
    });
    const report = inspectCappedInitialLiquidityStage0RunArtifactEvidence({
      evidence,
      expectedScope: scope,
    });

    expect(canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence(evidence)).not.toBeNull();
    expect(report.status).toBe('BLOCKED');
    expect(report.unexpectedArtifactTypes).toEqual(['ATA']);
    expect(report.noneArtifactTypes).toEqual(['POOL', 'POSITION', 'INTENT', 'MINT']);
    expect(report.blockers.map((blocker) => blocker.code)).toEqual([
      'UNEXPECTED_ARTIFACT_OBSERVED',
    ]);
    expect(report.executionAuthorization).toBe('NOT_GRANTED');
    expect(report.signingAuthorization).toBe('NOT_GRANTED');
    expect(report.broadcastAuthorization).toBe('NOT_GRANTED');
  });

  it('fails closed for duplicate, ambiguous, widened, malformed, and scope-corrupt evidence', () => {
    const duplicateTypes = rawArtifacts();
    duplicateTypes[4] = rawArtifact('POOL');
    const duplicateReference = rawReference('POOL');
    const crossRoleReference = rawArtifacts({
      POOL: expectedArtifact('POOL'),
      POSITION: rawArtifact('POSITION', {
        correlation: 'EXPECTED' as const,
        expectedArtifactReference: duplicateReference,
        observedArtifactReference: { ...duplicateReference },
        observedArtifactDigest: digest('e'),
      }),
    });
    const equalUnexpectedReference = rawReference('MINT');
    const cases: ReadonlyArray<Readonly<{ label: string; evidence: Record<string, unknown> }>> = [
      {
        label: 'a duplicate artifact type omits another required role',
        evidence: rawSnapshot({ artifacts: duplicateTypes }),
      },
      {
        label: 'a cross-role reference is ambiguous',
        evidence: rawSnapshot({ artifacts: crossRoleReference }),
      },
      {
        label: 'an unexpected row cannot disguise a matching expected reference',
        evidence: rawSnapshot({
          artifacts: rawArtifacts({
            MINT: rawArtifact('MINT', {
              correlation: 'UNEXPECTED' as const,
              expectedArtifactReference: equalUnexpectedReference,
              observedArtifactReference: { ...equalUnexpectedReference },
              observedArtifactDigest: digest('f'),
            }),
          }),
        }),
      },
      {
        label: 'a chain role cannot use an opaque intent identifier',
        evidence: rawSnapshot({
          artifacts: rawArtifacts({
            POOL: rawArtifact('POOL', {
              correlation: 'EXPECTED' as const,
              expectedArtifactReference: {
                kind: 'DURABLE_INTENT_ID',
                value: 'intent-stage0-artifact-evidence-wrong-role',
              },
              observedArtifactReference: {
                kind: 'DURABLE_INTENT_ID',
                value: 'intent-stage0-artifact-evidence-wrong-role',
              },
              observedArtifactDigest: digest('g'),
            }),
          }),
        }),
      },
      {
        label: 'a NONE row cannot carry opaque evidence',
        evidence: rawSnapshot({
          artifacts: rawArtifacts({
            INTENT: rawArtifact('INTENT', { observedArtifactDigest: digest('h') }),
          }),
        }),
      },
      {
        label: 'a manipulated scope digest is rejected',
        evidence: rawSnapshot({ scopeDigest: digest('i') }),
      },
      {
        label: 'a widened root schema is rejected',
        evidence: { ...rawSnapshot(), extra: true },
      },
      {
        label: 'a wallet address cannot be relabeled as a pool artifact',
        evidence: rawSnapshot({
          artifacts: rawArtifacts({
            POOL: rawArtifact('POOL', {
              correlation: 'EXPECTED' as const,
              expectedArtifactReference: rawReference('POOL', projectWalletAddress),
              observedArtifactReference: rawReference('POOL', projectWalletAddress),
              observedArtifactDigest: digest('j'),
            }),
          }),
        }),
      },
    ];

    for (const testCase of cases) {
      expect(
        canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence(testCase.evidence),
        testCase.label,
      ).toBeNull();
      expect(
        digestCappedInitialLiquidityStage0RunArtifactEvidence(testCase.evidence),
        testCase.label,
      ).toBeNull();
    }

    const sparseArtifacts: Record<string, unknown>[] = [];
    sparseArtifacts.length = CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES.length;
    expect(canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence(rawSnapshot({
      artifacts: sparseArtifacts,
    }))).toBeNull();
  });

  it('requires an independently canonical matching scope during inspection', () => {
    const canonicalMismatches: ReadonlyArray<Readonly<{
      label: string;
      overrides: ScopeOverrides;
    }>> = [
      { label: 'tenant', overrides: { tenantId: 'tenant-stage0-artifact-evidence-other' } },
      { label: 'wallet id', overrides: { projectWalletId: 'wallet-stage0-artifact-evidence-other' } },
      { label: 'wallet address', overrides: { projectWalletAddress: '11111111111111111111111111111111' } },
      { label: 'run', overrides: { runId: 'devnet-stage0-artifact-evidence-20260815-b' } },
      { label: 'approval id', overrides: { approvalId: 'approval-stage0-artifact-evidence-other' } },
      { label: 'candidate', overrides: { candidateId: 'candidate-stage0-artifact-evidence-other' } },
      { label: 'approval issuance time', overrides: { approvalIssuedAtUnixMs: 1_000_001n } },
      { label: 'approval expiry time', overrides: { approvalExpiresAtUnixMs: 1_060_001n } },
      { label: 'approval-bound review digest', overrides: { reviewDigest: digest('c') } },
      { label: 'approval-bound message digest', overrides: { messageSha256: digest('d') } },
      { label: 'approval-bound debit cap', overrides: { maxStage0DebitLamports: 132_000_001n } },
    ];
    for (const testCase of canonicalMismatches) {
      const expectedScope = scopeFor(testCase.overrides);
      const mismatch = inspectCappedInitialLiquidityStage0RunArtifactEvidence({
        evidence: rawSnapshot(),
        expectedScope,
      });
      expect(mismatch.status, testCase.label).toBe('BLOCKED');
      expect(mismatch.blockers.map((blocker) => blocker.code), testCase.label).toEqual([
        'SCOPE_MISMATCH',
      ]);
      expect(
        digestCappedInitialLiquidityStage0PreReadinessScope(expectedScope),
        testCase.label,
      ).not.toBeNull();
    }
    const malformedExpectedScope = inspectCappedInitialLiquidityStage0RunArtifactEvidence({
      evidence: rawSnapshot(),
      expectedScope: { bad: true },
    });
    const malformedInput = inspectCappedInitialLiquidityStage0RunArtifactEvidence({
      evidence: rawSnapshot(),
      expectedScope: scope,
      extra: true,
    });

    expect(malformedExpectedScope.status).toBe('BLOCKED');
    expect(malformedExpectedScope.blockers.map((blocker) => blocker.code)).toEqual([
      'EXPECTED_SCOPE_INVALID',
    ]);
    expect(malformedInput.status).toBe('BLOCKED');
    expect(malformedInput.blockers.map((blocker) => blocker.code)).toEqual(['INPUT_SCHEMA_INVALID']);
  });

  it('remains a no-I/O data-only boundary with no client, persistence, custody, signing, or sender dependency', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0RunArtifactEvidence.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/cappedInitialLiquidityStage0(?:PreSignReadiness|PreSignWorkSource|RunReadiness|RunAssessment|RunStateStore)/);
    expect(source).not.toMatch(/\b(?:CLEAN|isClean|isFresh)\b/);
    expect(source).not.toMatch(/from\s+['"]@solana\//);
    expect(source).not.toMatch(/\b(?:PrismaClient|createPrisma|\$queryRaw|\$executeRaw|\$transaction)\b/);
    expect(source).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process|process)['"]/);
    expect(source).not.toMatch(/\b(?:fetch|Date\.now|console)\b/);
  });
});
