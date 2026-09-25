import type { PrismaClient } from '../src/generated/prisma/client.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
  canonicalizeCappedInitialLiquidityStage0RunStateSnapshot,
  digestCappedInitialLiquidityStage0RunStateSnapshot,
  serializeCappedInitialLiquidityStage0RunStateSnapshot,
  type CappedInitialLiquidityStage0RunStateSnapshot,
} from '../src/devnet/cappedInitialLiquidityStage0RunState.js';
import {
  createPrismaCappedInitialLiquidityStage0RunStateReadService,
} from '../src/devnet/cappedInitialLiquidityStage0RunStateStore.js';

const tenantId = 'tenant-stage0-run-state-store';
const projectWalletId = 'wallet-stage0-run-state-store';
const projectWalletAddress = 'So11111111111111111111111111111111111111112';
const candidateId = 'candidate-stage0-run-state-store';
const approvalId = 'approval-stage0-run-state-store';
const runId = 'run-stage0-run-state-store';
const nowUnixMs = 1_700_000_000_000n;

function digest(character: string): string {
  return `sha256:${character.repeat(64)}`;
}

function snapshot(
  state: CappedInitialLiquidityStage0RunStateSnapshot['state'],
  revision: bigint,
  stateChangedAtUnixMs: bigint,
): CappedInitialLiquidityStage0RunStateSnapshot {
  const artifactRefs = state === 'UNASSESSED'
    ? {
      approvedMessageRevalidationProofDigest: null,
      freshDynamicReviewDigest: null,
      durableCleanStateDigest: null,
      dirtyStateDigest: null,
      executionObservationDigest: null,
    }
    : state === 'CLEAN'
    ? {
      approvedMessageRevalidationProofDigest: digest('b'),
      freshDynamicReviewDigest: digest('c'),
      durableCleanStateDigest: digest('d'),
      dirtyStateDigest: null,
      executionObservationDigest: null,
    }
    : state === 'DIRTY'
    ? {
      approvedMessageRevalidationProofDigest: digest('b'),
      freshDynamicReviewDigest: digest('c'),
      durableCleanStateDigest: digest('d'),
      dirtyStateDigest: digest('e'),
      executionObservationDigest: null,
    }
    : {
      approvedMessageRevalidationProofDigest: digest('b'),
      freshDynamicReviewDigest: digest('c'),
      durableCleanStateDigest: digest('d'),
      dirtyStateDigest: digest('e'),
      executionObservationDigest: digest('f'),
    };
  const value = canonicalizeCappedInitialLiquidityStage0RunStateSnapshot({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
    tenantId,
    projectWalletId,
    projectWalletAddress,
    runId,
    candidateId,
    approvalId,
    approvalDigest: digest('a'),
    state,
    revision,
    stateChangedAtUnixMs,
    assetInventoryObservationDigest: digest('9'),
    assetInventoryObservedAtUnixMs: stateChangedAtUnixMs,
    artifactRefs,
  });
  if (value === null) throw new Error('expected canonical test snapshot');
  return value;
}

type EventRowOverrides = Readonly<Record<string, unknown>>;

function eventRow(
  value: CappedInitialLiquidityStage0RunStateSnapshot,
  overrides: EventRowOverrides = {},
): Record<string, unknown> {
  const serialized = serializeCappedInitialLiquidityStage0RunStateSnapshot(value);
  const snapshotDigest = digestCappedInitialLiquidityStage0RunStateSnapshot(value);
  if (serialized === null || snapshotDigest === null) throw new Error('expected canonical serialized test snapshot');
  return {
    runStateId: 'run-state-store-record',
    headerSchemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    headerProjectWalletId: projectWalletId,
    headerTenantId: tenantId,
    headerCandidateId: candidateId,
    headerApprovalId: approvalId,
    headerApprovalDigest: digest('a'),
    headerRunId: runId,
    headerProjectWalletAddress: projectWalletAddress,
    snapshotEventId: `event-${value.revision}`,
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    projectWalletId,
    tenantId,
    candidateId,
    approvalId,
    approvalDigest: digest('a'),
    runId,
    projectWalletAddress,
    snapshotCanonicalJson: serialized,
    snapshotDigest,
    state: value.state,
    revision: value.revision,
    stateChangedAt: new Date(Number(value.stateChangedAtUnixMs)),
    assetInventoryObservationDigest: value.assetInventoryObservationDigest,
    assetInventoryObservedAt: new Date(Number(value.assetInventoryObservedAtUnixMs)),
    approvedMessageRevalidationProofDigest:
      value.artifactRefs.approvedMessageRevalidationProofDigest,
    freshDynamicReviewDigest: value.artifactRefs.freshDynamicReviewDigest,
    durableCleanStateDigest: value.artifactRefs.durableCleanStateDigest,
    dirtyStateDigest: value.artifactRefs.dirtyStateDigest,
    executionObservationDigest: value.artifactRefs.executionObservationDigest,
    approvalState: 'PENDING',
    approvalRevision: 0n,
    approvalConsumptionId: null,
    approvalFailureCode: null,
    approvalExpiresAt: new Date(Number(nowUnixMs + 60_000n)),
    databaseNow: new Date(Number(nowUnixMs)),
    ...overrides,
  };
}

function mockPrisma(
  rows: readonly Record<string, unknown>[],
): PrismaClient {
  const transaction = {
    async $queryRaw(): Promise<unknown> {
      return rows;
    },
  };
  return {
    async $transaction<T>(callback: (client: typeof transaction) => Promise<T>): Promise<T> {
      return callback(transaction);
    },
  } as unknown as PrismaClient;
}

describe('capped Devnet Stage 0 append-only run-state store', () => {
  it('rehydrates only the current canonical event with its exact predecessor and returns a data-only CLEAN inspection', async () => {
    const clean = snapshot('CLEAN', 1n, nowUnixMs);
    const unassessed = snapshot('UNASSESSED', 0n, nowUnixMs - 1n);
    const service = createPrismaCappedInitialLiquidityStage0RunStateReadService(mockPrisma([
      eventRow(unassessed),
      eventRow(clean),
    ]));

    const result = await service.getRunState({ projectWalletId, tenantId, runId });

    expect(result).toMatchObject({
      status: 'FOUND',
      inspection: {
        status: 'CLEAN',
        executionAuthorization: 'NOT_GRANTED',
        signingAuthorization: 'NOT_GRANTED',
        broadcastAuthorization: 'NOT_GRANTED',
      },
      blockers: [],
    });
    expect(result).not.toHaveProperty('snapshot');
    expect(Object.isFrozen(result.inspection)).toBe(true);
  });

  it('fails closed for malformed caller context, absent/inactive-scope result, and query errors', async () => {
    const service = createPrismaCappedInitialLiquidityStage0RunStateReadService(mockPrisma([]));

    await expect(service.getRunState({ projectWalletId, tenantId, runId: 'current' })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_CONTEXT_INVALID' }],
    });
    await expect(service.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_NOT_FOUND' }],
    });

    const failing = createPrismaCappedInitialLiquidityStage0RunStateReadService({
      async $transaction(): Promise<never> {
        throw new Error('database unavailable');
      },
    } as unknown as PrismaClient);
    await expect(failing.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_PERSISTENCE_FAILED' }],
    });
  });

  it('rejects noncanonical bigint JSON, a mutable projection mismatch, and a latest revision without its predecessor', async () => {
    const clean = snapshot('CLEAN', 1n, nowUnixMs);
    const unassessed = snapshot('UNASSESSED', 0n, nowUnixMs - 1n);
    const serialized = serializeCappedInitialLiquidityStage0RunStateSnapshot(clean);
    if (serialized === null) throw new Error('expected canonical serialized test snapshot');

    const noncanonicalBigint = createPrismaCappedInitialLiquidityStage0RunStateReadService(mockPrisma([
      eventRow(unassessed),
      eventRow(clean, { snapshotCanonicalJson: serialized.replace('"revision":"1"', '"revision":"01"') }),
    ]));
    await expect(noncanonicalBigint.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_RECORD_INVALID' }],
    });

    const projectionMismatch = createPrismaCappedInitialLiquidityStage0RunStateReadService(mockPrisma([
      eventRow(unassessed),
      eventRow(clean, { state: 'DIRTY' }),
    ]));
    await expect(projectionMismatch.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_RECORD_INVALID' }],
    });

    const noPredecessor = createPrismaCappedInitialLiquidityStage0RunStateReadService(
      mockPrisma([eventRow(clean)]),
    );
    await expect(noPredecessor.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_RECORD_INVALID' }],
    });
  });

  it('fails closed when the newest event has a scalar scope mismatch instead of hiding it in SQL', async () => {
    const unassessed = snapshot('UNASSESSED', 0n, nowUnixMs - 1n);
    const clean = snapshot('CLEAN', 1n, nowUnixMs);
    const service = createPrismaCappedInitialLiquidityStage0RunStateReadService(mockPrisma([
      eventRow(unassessed),
      eventRow(clean, { projectWalletId: 'wallet-stage0-run-state-other' }),
    ]));

    await expect(service.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_RECORD_INVALID' }],
    });
  });

  it('walks every immutable revision and rejects a corrupt initial event or a nonmonotonic historical transition', async () => {
    const unassessed = snapshot('UNASSESSED', 0n, nowUnixMs - 2n);
    const dirtyOne = snapshot('DIRTY', 1n, nowUnixMs - 1n);
    const dirtyTwo = snapshot('DIRTY', 2n, nowUnixMs);
    const unassessedJson = serializeCappedInitialLiquidityStage0RunStateSnapshot(unassessed);
    if (unassessedJson === null) throw new Error('expected canonical initial event JSON');

    const corruptInitial = createPrismaCappedInitialLiquidityStage0RunStateReadService(mockPrisma([
      eventRow(unassessed, {
        snapshotCanonicalJson: unassessedJson.replace('"revision":"0"', '"revision":"00"'),
      }),
      eventRow(dirtyOne),
      eventRow(dirtyTwo),
    ]));
    await expect(corruptInitial.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_RECORD_INVALID' }],
    });

    const invalidClean = snapshot('CLEAN', 2n, nowUnixMs);
    const nonmonotonic = createPrismaCappedInitialLiquidityStage0RunStateReadService(mockPrisma([
      eventRow(unassessed),
      eventRow(dirtyOne),
      eventRow(invalidClean),
    ]));
    await expect(nonmonotonic.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_RECORD_INVALID' }],
    });
  });

  it('blocks a no-longer-live CLEAN event but preserves data-only terminal history after approval claim or expiry', async () => {
    const unassessed = snapshot('UNASSESSED', 0n, nowUnixMs - 1n);
    const clean = snapshot('CLEAN', 1n, nowUnixMs);
    const expiredClean = createPrismaCappedInitialLiquidityStage0RunStateReadService(mockPrisma([
      eventRow(unassessed),
      eventRow(clean, { approvalExpiresAt: new Date(Number(nowUnixMs)) }),
    ]));
    await expect(expiredClean.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'BLOCKED',
      blockers: [{ code: 'RUN_STATE_APPROVAL_NOT_LIVE' }],
    });

    const dirty = snapshot('DIRTY', 2n, nowUnixMs + 1n);
    const terminalClock = new Date(Number(nowUnixMs + 1n));
    const terminalHistory = createPrismaCappedInitialLiquidityStage0RunStateReadService(mockPrisma([
        eventRow(unassessed, {
          approvalState: 'CONSUMED',
          approvalRevision: 2n,
          approvalConsumptionId: 'consumption-stage0-run-state-store',
          approvalExpiresAt: new Date(Number(nowUnixMs)),
          databaseNow: terminalClock,
        }),
        eventRow(clean, {
          approvalState: 'CONSUMED',
          approvalRevision: 2n,
          approvalConsumptionId: 'consumption-stage0-run-state-store',
          approvalExpiresAt: new Date(Number(nowUnixMs)),
          databaseNow: terminalClock,
        }),
        eventRow(dirty, {
          approvalState: 'CONSUMED',
          approvalRevision: 2n,
          approvalConsumptionId: 'consumption-stage0-run-state-store',
          approvalExpiresAt: new Date(Number(nowUnixMs)),
          databaseNow: terminalClock,
        }),
    ]));
    await expect(terminalHistory.getRunState({ projectWalletId, tenantId, runId })).resolves.toMatchObject({
      status: 'FOUND',
      inspection: { status: 'DIRTY' },
      blockers: [],
    });
  });
});
