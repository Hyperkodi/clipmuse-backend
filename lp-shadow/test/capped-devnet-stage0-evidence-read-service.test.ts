import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
  prepareCappedInitialLiquidityStage0PreReadinessScope,
} from '../src/devnet/cappedInitialLiquidityStage0PreReadinessScope.js';
import {
  digestCappedInitialLiquidityStage0ReviewedCandidateInput,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidatePayload.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES,
  canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence,
  digestCappedInitialLiquidityStage0RunArtifactEvidence,
  serializeCappedInitialLiquidityStage0RunArtifactEvidence,
} from '../src/devnet/cappedInitialLiquidityStage0RunArtifactEvidence.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
  canonicalizeCappedInitialLiquidityStage0RunStateSnapshot,
  digestCappedInitialLiquidityStage0RunStateSnapshot,
  serializeCappedInitialLiquidityStage0RunStateSnapshot,
  type CappedInitialLiquidityStage0RunStateSnapshot,
} from '../src/devnet/cappedInitialLiquidityStage0RunState.js';
import {
  createCappedInitialLiquidityStage0EvidenceReadService,
  type CappedInitialLiquidityStage0EvidenceReadOnlyQueryPort,
} from '../src/devnet/cappedInitialLiquidityStage0EvidenceReadService.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_LEGACY_SPL_TOKEN_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_TOKEN_2022_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0WalletAssetInventory,
  digestCappedInitialLiquidityStage0WalletAssetInventory,
  serializeCappedInitialLiquidityStage0WalletAssetInventory,
} from '../src/devnet/cappedInitialLiquidityStage0WalletAssetInventory.js';
import { createCappedInitialLiquidityStage0TrustedFixture } from './support/capped-devnet-stage0-trusted-fixture.js';

function digest(character: string): string {
  return `sha256:${character.repeat(64)}`;
}

function must<T>(value: T | null, message: string): T {
  if (value === null) throw new Error(message);
  return value;
}

type EvidenceFixture = Readonly<{
  row: Record<string, unknown>;
  tenantId: string;
  projectWalletId: string;
  runId: string;
  candidateId: string;
  approvalId: string;
  nowUnixMs: bigint;
}>;

function snapshotEvent(value: CappedInitialLiquidityStage0RunStateSnapshot): Record<string, unknown> {
  return {
    snapshotEventId: `snapshot-event-${value.revision}`,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    projectWalletId: value.projectWalletId,
    tenantId: value.tenantId,
    candidateId: value.candidateId,
    approvalId: value.approvalId,
    approvalDigest: value.approvalDigest,
    runId: value.runId,
    projectWalletAddress: value.projectWalletAddress,
    snapshotCanonicalJson: must(
      serializeCappedInitialLiquidityStage0RunStateSnapshot(value),
      'expected snapshot canonical JSON',
    ),
    snapshotDigest: must(digestCappedInitialLiquidityStage0RunStateSnapshot(value), 'expected snapshot digest'),
    state: value.state,
    revision: value.revision.toString(),
    stateChangedAtUnixMs: value.stateChangedAtUnixMs.toString(),
    assetInventoryObservationDigest: value.assetInventoryObservationDigest,
    assetInventoryObservedAtUnixMs: value.assetInventoryObservedAtUnixMs.toString(),
    approvedMessageRevalidationProofDigest: value.artifactRefs.approvedMessageRevalidationProofDigest,
    freshDynamicReviewDigest: value.artifactRefs.freshDynamicReviewDigest,
    durableCleanStateDigest: value.artifactRefs.durableCleanStateDigest,
    dirtyStateDigest: value.artifactRefs.dirtyStateDigest,
    executionObservationDigest: value.artifactRefs.executionObservationDigest,
  };
}

async function fixture(): Promise<EvidenceFixture> {
  const trusted = await createCappedInitialLiquidityStage0TrustedFixture();
  const { candidate, approval } = trusted;
  const tenantId = trusted.durable.tenantId;
  const projectWalletId = trusted.durable.projectWalletId;
  const projectWalletAddress = trusted.durable.projectWalletAddress;
  const runId = candidate.runId;
  const nowUnixMs = approval.issuedAtUnixMs + 1_000n;
  const reviewedInput = {
    plan: trusted.plan,
    observed: trusted.observed,
    priorReview: trusted.priorReview,
  };
  const reviewedInputJson = must(
    serializeCappedInitialLiquidityStage0ReviewedCandidateInput(reviewedInput),
    'expected reviewed candidate input',
  );
  const reviewedInputDigest = must(
    digestCappedInitialLiquidityStage0ReviewedCandidateInput(reviewedInput),
    'expected reviewed candidate input digest',
  );
  const preparedScope = prepareCappedInitialLiquidityStage0PreReadinessScope({
    candidate,
    approval,
    activeScope: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
      tenantId,
      projectWalletId,
      projectWalletAddress,
      runId,
      state: 'ACTIVE',
    },
  });
  if (preparedScope.scope === null || preparedScope.scopeDigest === null) {
    throw new Error('expected exact pre-readiness scope');
  }
  const inventory = must(canonicalizeCappedInitialLiquidityStage0WalletAssetInventory({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
    projectWalletAddress,
    observedAtUnixMs: nowUnixMs,
    observedSlot: 123n,
    programObservations: [
      {
        program: 'SPL_TOKEN',
        programId: CAPPED_INITIAL_LIQUIDITY_STAGE0_LEGACY_SPL_TOKEN_PROGRAM_ID,
        enumerationStatus: 'COMPLETE',
        contextSlot: 123n,
        contextBlockTimeUnixMs: nowUnixMs,
        enumeratedAccountCount: 0,
        accounts: [],
      },
      {
        program: 'TOKEN_2022',
        programId: CAPPED_INITIAL_LIQUIDITY_STAGE0_TOKEN_2022_PROGRAM_ID,
        enumerationStatus: 'COMPLETE',
        contextSlot: 123n,
        contextBlockTimeUnixMs: nowUnixMs,
        enumeratedAccountCount: 0,
        accounts: [],
      },
    ],
  }), 'expected canonical inventory');
  const inventoryCanonicalJson = must(
    serializeCappedInitialLiquidityStage0WalletAssetInventory(inventory),
    'expected inventory canonical JSON',
  );
  const inventoryDigest = must(
    digestCappedInitialLiquidityStage0WalletAssetInventory(inventory),
    'expected inventory digest',
  );
  const artifact = must(canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
    scope: preparedScope.scope,
    scopeDigest: preparedScope.scopeDigest,
    observedAtUnixMs: nowUnixMs,
    observedSlot: 123n,
    artifacts: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES.map((artifactType) => ({
      artifactType,
      correlation: 'NONE',
      expectedArtifactReference: null,
      observedArtifactReference: null,
      observedArtifactDigest: null,
    })),
  }), 'expected canonical artifact diagnostic');
  const artifactCanonicalJson = must(
    serializeCappedInitialLiquidityStage0RunArtifactEvidence(artifact),
    'expected artifact canonical JSON',
  );

  const initial = must(canonicalizeCappedInitialLiquidityStage0RunStateSnapshot({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
    tenantId,
    projectWalletId,
    projectWalletAddress,
    runId,
    candidateId: candidate.candidateId,
    approvalId: approval.approval.approvalId,
    approvalDigest: approval.approvalDigest,
    state: 'UNASSESSED',
    revision: 0n,
    stateChangedAtUnixMs: nowUnixMs - 1n,
    assetInventoryObservationDigest: digest('9'),
    assetInventoryObservedAtUnixMs: nowUnixMs - 1n,
    artifactRefs: {
      approvedMessageRevalidationProofDigest: null,
      freshDynamicReviewDigest: null,
      durableCleanStateDigest: null,
      dirtyStateDigest: null,
      executionObservationDigest: null,
    },
  }), 'expected initial run state');
  const clean = must(canonicalizeCappedInitialLiquidityStage0RunStateSnapshot({
    ...initial,
    state: 'CLEAN',
    revision: 1n,
    stateChangedAtUnixMs: nowUnixMs,
    assetInventoryObservationDigest: inventoryDigest,
    assetInventoryObservedAtUnixMs: nowUnixMs,
    artifactRefs: {
      approvedMessageRevalidationProofDigest: digest('c'),
      freshDynamicReviewDigest: digest('d'),
      durableCleanStateDigest: digest('e'),
      dirtyStateDigest: null,
      executionObservationDigest: null,
    },
  }), 'expected clean run state');

  return {
    tenantId,
    projectWalletId,
    runId,
    candidateId: candidate.candidateId,
    approvalId: approval.approval.approvalId,
    nowUnixMs,
    row: {
      databaseNowUnixMs: nowUnixMs.toString(),
      runStateId: 'run-state-evidence-reader',
      headerSchemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
      headerProjectWalletId: projectWalletId,
      headerTenantId: tenantId,
      headerCandidateId: candidate.candidateId,
      headerApprovalId: approval.approval.approvalId,
      headerApprovalDigest: approval.approvalDigest,
      headerRunId: runId,
      headerProjectWalletAddress: projectWalletAddress,
      candidateSchemaVersion: 1,
      candidateId: candidate.candidateId,
      candidateProjectWalletId: projectWalletId,
      candidateTenantId: tenantId,
      candidateReviewedInputDigest: reviewedInputDigest,
      candidateReviewedInputJson: reviewedInputJson,
      candidateRunId: runId,
      candidateProjectWalletAddress: projectWalletAddress,
      candidateReviewDigest: candidate.reviewDigest,
      candidateMessageSha256: candidate.messageSha256,
      candidateMaxStage0DebitLamports: candidate.maxStage0DebitLamports.toString(),
      candidateState: 'ISSUED',
      candidateRevision: '2',
      candidateCreatedAtUnixMs: (nowUnixMs - 2_000n).toString(),
      candidateExpiresAtUnixMs: (nowUnixMs + 200_000n).toString(),
      candidateStateChangedAtUnixMs: (nowUnixMs - 1_000n).toString(),
      candidateIssuanceAttemptId: 'issuance-stage0-evidence-reader',
      candidateIssuedApprovalId: approval.approval.approvalId,
      candidateFailureCode: null,
      approvalSchemaVersion: 1,
      approvalId: approval.approval.approvalId,
      approvalProjectWalletId: projectWalletId,
      approvalTenantId: tenantId,
      approvalDigest: approval.approvalDigest,
      approvalRunId: runId,
      approvalProjectWalletAddress: projectWalletAddress,
      approvalReviewDigest: approval.approval.reviewDigest,
      approvalMessageSha256: approval.approval.messageSha256,
      approvalMaxStage0DebitLamports: approval.approval.maxStage0DebitLamports.toString(),
      approvalExpiresAtUnixMs: approval.approval.expiresAtUnixMs.toString(),
      approvalState: 'PENDING',
      approvalRevision: '0',
      approvalIssuedAtUnixMs: approval.issuedAtUnixMs.toString(),
      approvalStateChangedAtUnixMs: approval.stateChangedAtUnixMs.toString(),
      approvalConsumptionId: null,
      approvalFailureCode: null,
      walletId: projectWalletId,
      walletTenantId: tenantId,
      walletPublicAddress: projectWalletAddress,
      activeTenantId: tenantId,
      activeTenantStatus: 'ACTIVE',
      snapshotEventsJson: JSON.stringify([snapshotEvent(initial), snapshotEvent(clean)]),
      inventoryEventsJson: JSON.stringify([{
        walletAssetInventoryEvidenceEventId: 'inventory-event-evidence-reader',
        schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
        projectWalletId,
        tenantId,
        candidateId: candidate.candidateId,
        approvalId: approval.approval.approvalId,
        approvalDigest: approval.approvalDigest,
        runId,
        projectWalletAddress,
        inventoryKind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
        inventoryCanonicalJson,
        inventoryDigest,
        observedAtUnixMs: nowUnixMs.toString(),
        observedSlot: '123',
        revision: '0',
      }]),
      artifactEventsJson: JSON.stringify([{
        runArtifactEvidenceEventId: 'artifact-event-evidence-reader',
        schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
        projectWalletId,
        tenantId,
        candidateId: candidate.candidateId,
        approvalId: approval.approval.approvalId,
        approvalDigest: approval.approvalDigest,
        runId,
        projectWalletAddress,
        artifactEvidenceKind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
        artifactEvidenceCanonicalJson: artifactCanonicalJson,
        artifactEvidenceDigest: must(
          digestCappedInitialLiquidityStage0RunArtifactEvidence(artifact),
          'expected artifact digest',
        ),
        preReadinessScopeDigest: preparedScope.scopeDigest,
        observedAtUnixMs: nowUnixMs.toString(),
        observedSlot: '123',
        revision: '0',
      }]),
    },
  };
}

function readPort(rows: readonly unknown[], queries: string[] = []): CappedInitialLiquidityStage0EvidenceReadOnlyQueryPort {
  return {
    async $queryRaw<T>(strings: TemplateStringsArray): Promise<T> {
      queries.push(strings.join('?'));
      return rows as T;
    },
  };
}

describe('capped Devnet Stage 0 evidence read service', () => {
  it('returns only a sanitized advisory summary after rehydrating every current evidence chain', async () => {
    const source = await fixture();
    const queries: string[] = [];
    const service = createCappedInitialLiquidityStage0EvidenceReadService(readPort([source.row], queries));

    const result = await service.getEvidence({
      tenantId: source.tenantId,
      projectWalletId: source.projectWalletId,
      runId: source.runId,
    });

    expect(result).toMatchObject({
      status: 'FOUND',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      runState: { state: 'CLEAN', revision: 1n },
      walletAssetInventory: { status: 'CLEAN', revision: 0n },
      runArtifactEvidence: { status: 'DIAGNOSTIC_ONLY', revision: 0n },
      blockers: [],
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContain('ORDER BY event."revision" ASC');
    const serializedResult = JSON.stringify(result, (_key, value: unknown) =>
      typeof value === 'bigint' ? value.toString() : value,
    );
    expect(serializedResult).not.toContain('snapshotCanonicalJson');
    expect(serializedResult).not.toContain('inventoryCanonicalJson');
    expect(serializedResult).not.toContain('artifactEvidenceCanonicalJson');
    expect(serializedResult).not.toContain(source.candidateId);
    expect(serializedResult).not.toContain(source.approvalId);
    expect(Object.isFrozen(result.walletAssetInventory)).toBe(true);
  });

  it('fails closed rather than hiding a malformed newest event or a latest inventory mismatch', async () => {
    const malformed = await fixture();
    const snapshots = JSON.parse(malformed.row.snapshotEventsJson as string) as Array<Record<string, unknown>>;
    const latestSnapshot = snapshots.at(-1);
    if (latestSnapshot === undefined) throw new Error('expected latest snapshot');
    latestSnapshot.snapshotCanonicalJson = '{}';
    malformed.row.snapshotEventsJson = JSON.stringify(snapshots);
    const malformedService = createCappedInitialLiquidityStage0EvidenceReadService(readPort([malformed.row]));
    await expect(malformedService.getEvidence({
      tenantId: malformed.tenantId,
      projectWalletId: malformed.projectWalletId,
      runId: malformed.runId,
    })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_CHAIN_INVALID' }],
    });

    const mismatch = await fixture();
    const inventoryEvents = JSON.parse(mismatch.row.inventoryEventsJson as string) as Array<Record<string, unknown>>;
    const latestInventory = inventoryEvents.at(-1);
    if (latestInventory === undefined) throw new Error('expected latest inventory');
    latestInventory.inventoryDigest = digest('f');
    mismatch.row.inventoryEventsJson = JSON.stringify(inventoryEvents);
    const mismatchService = createCappedInitialLiquidityStage0EvidenceReadService(readPort([mismatch.row]));
    await expect(mismatchService.getEvidence({
      tenantId: mismatch.tenantId,
      projectWalletId: mismatch.projectWalletId,
      runId: mismatch.runId,
    })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'INVENTORY_CURRENT_INVALID' }],
    });
  });

  it('fails closed for approval timing, reviewed-input, and artifact-scope corruption before any advisory result', async () => {
    const futureApproval = await fixture();
    futureApproval.row.approvalIssuedAtUnixMs = (futureApproval.nowUnixMs + 1n).toString();
    futureApproval.row.approvalStateChangedAtUnixMs = (futureApproval.nowUnixMs + 1n).toString();
    const futureService = createCappedInitialLiquidityStage0EvidenceReadService(readPort([futureApproval.row]));
    await expect(futureService.getEvidence({
      tenantId: futureApproval.tenantId,
      projectWalletId: futureApproval.projectWalletId,
      runId: futureApproval.runId,
    })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'DURABLE_SCOPE_INVALID' }],
    });

    const longTtl = await fixture();
    longTtl.row.approvalExpiresAtUnixMs = (longTtl.nowUnixMs + 300_001n).toString();
    const longTtlService = createCappedInitialLiquidityStage0EvidenceReadService(readPort([longTtl.row]));
    await expect(longTtlService.getEvidence({
      tenantId: longTtl.tenantId,
      projectWalletId: longTtl.projectWalletId,
      runId: longTtl.runId,
    })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'DURABLE_SCOPE_INVALID' }],
    });

    const inputTamper = await fixture();
    inputTamper.row.candidateReviewedInputJson = '{}';
    const inputService = createCappedInitialLiquidityStage0EvidenceReadService(readPort([inputTamper.row]));
    await expect(inputService.getEvidence({
      tenantId: inputTamper.tenantId,
      projectWalletId: inputTamper.projectWalletId,
      runId: inputTamper.runId,
    })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'DURABLE_SCOPE_INVALID' }],
    });

    const wrongScope = await fixture();
    const artifacts = JSON.parse(wrongScope.row.artifactEventsJson as string) as Array<Record<string, unknown>>;
    const latestArtifact = artifacts.at(-1);
    if (latestArtifact === undefined) throw new Error('expected latest artifact');
    const payload = JSON.parse(latestArtifact.artifactEvidenceCanonicalJson as string) as {
      scope: { runId: string };
    };
    payload.scope.runId = 'run-stage0-evidence-other';
    latestArtifact.artifactEvidenceCanonicalJson = JSON.stringify(payload);
    wrongScope.row.artifactEventsJson = JSON.stringify(artifacts);
    const wrongScopeService = createCappedInitialLiquidityStage0EvidenceReadService(readPort([wrongScope.row]));
    await expect(wrongScopeService.getEvidence({
      tenantId: wrongScope.tenantId,
      projectWalletId: wrongScope.projectWalletId,
      runId: wrongScope.runId,
    })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'ARTIFACT_CHAIN_INVALID' }],
    });
  });

  it('rejects extra candidate/approval lookup selectors and query failures', async () => {
    const source = await fixture();
    const service = createCappedInitialLiquidityStage0EvidenceReadService(readPort([source.row]));
    await expect(service.getEvidence({
      tenantId: source.tenantId,
      projectWalletId: source.projectWalletId,
      runId: source.runId,
      candidateId: source.candidateId,
    })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'LOOKUP_INPUT_INVALID' }],
    });

    const failing = createCappedInitialLiquidityStage0EvidenceReadService({
      async $queryRaw(): Promise<never> {
        throw new Error('not available');
      },
    });
    await expect(failing.getEvidence({
      tenantId: source.tenantId,
      projectWalletId: source.projectWalletId,
      runId: source.runId,
    })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'EVIDENCE_READ_FAILED' }],
    });
  });
});
