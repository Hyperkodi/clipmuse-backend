import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_MAX_ASSET_INVENTORY_AGE_MS,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
  bindingForCappedInitialLiquidityStage0RunStateSnapshot,
  canonicalizeCappedInitialLiquidityStage0RunStateSnapshot,
  digestCappedInitialLiquidityStage0RunStateSnapshot,
  inspectCappedInitialLiquidityStage0RunState,
  serializeCappedInitialLiquidityStage0RunStateSnapshot,
  transitionCappedInitialLiquidityStage0RunState,
  type CappedInitialLiquidityStage0RunState,
  type CappedInitialLiquidityStage0RunStateArtifactRefs,
  type CappedInitialLiquidityStage0RunStateSnapshot,
} from '../src/devnet/cappedInitialLiquidityStage0RunState.js';

const projectWalletAddress = 'So11111111111111111111111111111111111111112';
const tenantId = 'tenant-stage0-run-state';
const projectWalletId = 'wallet-stage0-run-state';
const runId = 'devnet-stage0-run-state-20260815-a';
const candidateId = 'candidate-stage0-run-state';
const approvalId = 'approval-stage0-run-state';
const nowUnixMs = 1_000_000n;

const digest = (hex: string) => 'sha256:' + hex.repeat(64);

function artifactRefs(state: CappedInitialLiquidityStage0RunState): CappedInitialLiquidityStage0RunStateArtifactRefs {
  if (state === 'UNASSESSED') {
    return {
      approvedMessageRevalidationProofDigest: null,
      freshDynamicReviewDigest: null,
      durableCleanStateDigest: null,
      dirtyStateDigest: null,
      executionObservationDigest: null,
    };
  }
  if (state === 'CLEAN') {
    return {
      approvedMessageRevalidationProofDigest: digest('a'),
      freshDynamicReviewDigest: digest('b'),
      durableCleanStateDigest: digest('c'),
      dirtyStateDigest: null,
      executionObservationDigest: null,
    };
  }
  if (state === 'DIRTY') {
    return {
      approvedMessageRevalidationProofDigest: digest('a'),
      freshDynamicReviewDigest: digest('b'),
      durableCleanStateDigest: digest('c'),
      dirtyStateDigest: digest('d'),
      executionObservationDigest: null,
    };
  }
  return {
    approvedMessageRevalidationProofDigest: digest('a'),
    freshDynamicReviewDigest: digest('b'),
    durableCleanStateDigest: digest('c'),
    dirtyStateDigest: digest('d'),
    executionObservationDigest: digest('e'),
  };
}

function rawSnapshot(
  state: CappedInitialLiquidityStage0RunState = 'UNASSESSED',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const base = {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
    tenantId,
    projectWalletId,
    projectWalletAddress,
    runId,
    candidateId,
    approvalId,
    approvalDigest: digest('f'),
    state,
    revision: 0n,
    stateChangedAtUnixMs: nowUnixMs,
    assetInventoryObservationDigest: digest('0'),
    assetInventoryObservedAtUnixMs: nowUnixMs - 1n,
    artifactRefs: artifactRefs(state),
  };
  const rawArtifactRefs = overrides.artifactRefs;
  return {
    ...base,
    ...overrides,
    artifactRefs: {
      ...base.artifactRefs,
      ...(rawArtifactRefs !== null && typeof rawArtifactRefs === 'object'
        ? rawArtifactRefs
        : {}),
    },
  };
}

function snapshot(
  state: CappedInitialLiquidityStage0RunState = 'UNASSESSED',
  overrides: Record<string, unknown> = {},
): CappedInitialLiquidityStage0RunStateSnapshot {
  const value = canonicalizeCappedInitialLiquidityStage0RunStateSnapshot(rawSnapshot(state, overrides));
  if (value === null) throw new Error('expected canonical run-state snapshot');
  return value;
}

describe('capped Devnet Stage 0 run-state domain', () => {
  it('canonicalizes one exact immutable scope with stable digest-only artifact references', () => {
    const raw = rawSnapshot('CLEAN');
    const canonical = canonicalizeCappedInitialLiquidityStage0RunStateSnapshot(raw);
    const serialized = serializeCappedInitialLiquidityStage0RunStateSnapshot(raw);
    const reordered = Object.fromEntries(Object.entries(raw).reverse());
    const changedInventory = {
      ...raw,
      assetInventoryObservationDigest: digest('1'),
    };

    expect(canonical).not.toBeNull();
    expect(Object.isFrozen(canonical)).toBe(true);
    expect(Object.isFrozen(canonical?.artifactRefs)).toBe(true);
    expect(serialized).toBe(JSON.stringify({
      approvalDigest: digest('f'),
      approvalId,
      artifactRefs: {
        approvedMessageRevalidationProofDigest: digest('a'),
        dirtyStateDigest: null,
        durableCleanStateDigest: digest('c'),
        executionObservationDigest: null,
        freshDynamicReviewDigest: digest('b'),
      },
      assetInventoryObservationDigest: digest('0'),
      assetInventoryObservedAtUnixMs: (nowUnixMs - 1n).toString(),
      candidateId,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
      projectWalletAddress,
      projectWalletId,
      revision: '0',
      runId,
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
      state: 'CLEAN',
      stateChangedAtUnixMs: nowUnixMs.toString(),
      tenantId,
    }));
    expect(serializeCappedInitialLiquidityStage0RunStateSnapshot(reordered)).toBe(serialized);
    expect(digestCappedInitialLiquidityStage0RunStateSnapshot(raw)).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(digestCappedInitialLiquidityStage0RunStateSnapshot(changedInventory)).not.toBe(
      digestCappedInitialLiquidityStage0RunStateSnapshot(raw),
    );
    expect(bindingForCappedInitialLiquidityStage0RunStateSnapshot(raw)).toMatchObject({
      tenantId,
      projectWalletId,
      projectWalletAddress,
      runId,
      candidateId,
      approvalId,
      approvalDigest: digest('f'),
    });
  });

  it('rejects widened schemas, malformed scope, invalid time ordering, and state artifact contradictions', () => {
    const cases: readonly unknown[] = [
      { ...rawSnapshot(), unexpected: true },
      { ...rawSnapshot(), runId: 'current' },
      { ...rawSnapshot(), approvalDigest: 'not-a-digest' },
      {
        ...rawSnapshot(),
        assetInventoryObservedAtUnixMs: nowUnixMs + 1n,
      },
      {
        ...rawSnapshot('UNASSESSED'),
        artifactRefs: {
          ...artifactRefs('UNASSESSED'),
          dirtyStateDigest: digest('d'),
        },
      },
      {
        ...rawSnapshot('CLEAN'),
        artifactRefs: {
          ...artifactRefs('CLEAN'),
          freshDynamicReviewDigest: null,
        },
      },
      {
        ...rawSnapshot('DIRTY'),
        artifactRefs: {
          ...artifactRefs('DIRTY'),
          executionObservationDigest: digest('e'),
        },
      },
      {
        ...rawSnapshot('EXECUTION_OBSERVED'),
        artifactRefs: {
          ...artifactRefs('EXECUTION_OBSERVED'),
          executionObservationDigest: null,
        },
      },
      {
        ...rawSnapshot(),
        artifactRefs: {
          ...artifactRefs('UNASSESSED'),
          unexpected: digest('a'),
        },
      },
    ];

    for (const value of cases) {
      expect(canonicalizeCappedInitialLiquidityStage0RunStateSnapshot(value)).toBeNull();
      expect(serializeCappedInitialLiquidityStage0RunStateSnapshot(value)).toBeNull();
      expect(digestCappedInitialLiquidityStage0RunStateSnapshot(value)).toBeNull();
    }
  });

  it('inspects only a bound, fresh snapshot and exposes no raw evidence or authorization', () => {
    const clean = snapshot('CLEAN');
    const expected = bindingForCappedInitialLiquidityStage0RunStateSnapshot(clean);
    if (expected === null) throw new Error('expected run-state binding');

    const ready = inspectCappedInitialLiquidityStage0RunState({
      snapshot: clean,
      expected,
      nowUnixMs,
    });
    expect(ready).toEqual({
      status: 'CLEAN',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      blockers: [],
    });
    expect(Object.keys(ready).sort()).toEqual([
      'blockers',
      'broadcastAuthorization',
      'executionAuthorization',
      'signingAuthorization',
      'status',
    ]);

    const stale = inspectCappedInitialLiquidityStage0RunState({
      snapshot: clean,
      expected,
      nowUnixMs: nowUnixMs + CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_MAX_ASSET_INVENTORY_AGE_MS,
    });
    expect(stale.status).toBe('BLOCKED');
    expect(stale.blockers.map((item) => item.code)).toEqual(['ASSET_INVENTORY_STALE']);

    const wrongScope = inspectCappedInitialLiquidityStage0RunState({
      snapshot: clean,
      expected: { ...expected, candidateId: 'candidate-other-run-state' },
      nowUnixMs,
    });
    expect(wrongScope.status).toBe('BLOCKED');
    expect(wrongScope.blockers.map((item) => item.code)).toEqual(['EXPECTED_BINDING_MISMATCH']);

    const beforeSnapshot = inspectCappedInitialLiquidityStage0RunState({
      snapshot: clean,
      expected,
      nowUnixMs: nowUnixMs - 1n,
    });
    expect(beforeSnapshot.status).toBe('BLOCKED');
    expect(beforeSnapshot.blockers.map((item) => item.code)).toEqual(['CURRENT_TIME_INVALID']);
  });

  it('permits only scope-bound monotonic state transitions and never returns dirty or execution states to CLEAN', () => {
    const unassessed = snapshot('UNASSESSED');
    const unassessedBinding = bindingForCappedInitialLiquidityStage0RunStateSnapshot(unassessed);
    if (unassessedBinding === null) throw new Error('expected unassessed binding');
    const clean = snapshot('CLEAN', {
      revision: 1n,
      stateChangedAtUnixMs: nowUnixMs + 1n,
      assetInventoryObservedAtUnixMs: nowUnixMs,
    });

    const cleanTransition = transitionCappedInitialLiquidityStage0RunState({
      current: unassessed,
      expected: unassessedBinding,
      next: clean,
      nowUnixMs: nowUnixMs + 1n,
    });
    expect(cleanTransition).toEqual({
      status: 'TRANSITION_READY',
      fromState: 'UNASSESSED',
      toState: 'CLEAN',
      executionAuthorization: 'NOT_GRANTED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      blockers: [],
    });

    const cleanBinding = bindingForCappedInitialLiquidityStage0RunStateSnapshot(clean);
    if (cleanBinding === null) throw new Error('expected clean binding');
    const dirty = snapshot('DIRTY', {
      revision: 2n,
      stateChangedAtUnixMs: nowUnixMs + 2n,
      assetInventoryObservedAtUnixMs: nowUnixMs + 1n,
    });
    expect(transitionCappedInitialLiquidityStage0RunState({
      current: clean,
      expected: cleanBinding,
      next: dirty,
      nowUnixMs: nowUnixMs + 2n,
    }).status).toBe('TRANSITION_READY');

    const dirtyBinding = bindingForCappedInitialLiquidityStage0RunStateSnapshot(dirty);
    if (dirtyBinding === null) throw new Error('expected dirty binding');
    const forbiddenClean = snapshot('CLEAN', {
      revision: 3n,
      stateChangedAtUnixMs: nowUnixMs + 3n,
      assetInventoryObservedAtUnixMs: nowUnixMs + 2n,
    });
    const dirtyToClean = transitionCappedInitialLiquidityStage0RunState({
      current: dirty,
      expected: dirtyBinding,
      next: forbiddenClean,
      nowUnixMs: nowUnixMs + 3n,
    });
    expect(dirtyToClean.status).toBe('BLOCKED');
    expect(dirtyToClean.blockers.map((item) => item.code)).toEqual(['NON_MONOTONIC_TRANSITION']);

    const execution = snapshot('EXECUTION_OBSERVED', {
      revision: 3n,
      stateChangedAtUnixMs: nowUnixMs + 3n,
      assetInventoryObservedAtUnixMs: nowUnixMs + 2n,
    });
    expect(transitionCappedInitialLiquidityStage0RunState({
      current: dirty,
      expected: dirtyBinding,
      next: execution,
      nowUnixMs: nowUnixMs + 3n,
    }).status).toBe('TRANSITION_READY');

    const executionBinding = bindingForCappedInitialLiquidityStage0RunStateSnapshot(execution);
    if (executionBinding === null) throw new Error('expected execution binding');
    const executionToClean = transitionCappedInitialLiquidityStage0RunState({
      current: execution,
      expected: executionBinding,
      next: snapshot('CLEAN', {
        revision: 4n,
        stateChangedAtUnixMs: nowUnixMs + 4n,
        assetInventoryObservedAtUnixMs: nowUnixMs + 3n,
      }),
      nowUnixMs: nowUnixMs + 4n,
    });
    expect(executionToClean.status).toBe('BLOCKED');
    expect(executionToClean.blockers.map((item) => item.code)).toEqual(['NON_MONOTONIC_TRANSITION']);
  });

  it('fails closed for scope, revision, timestamp, and inventory freshness transition tampering', () => {
    const current = snapshot('UNASSESSED');
    const expected = bindingForCappedInitialLiquidityStage0RunStateSnapshot(current);
    if (expected === null) throw new Error('expected current binding');
    const cases: ReadonlyArray<Readonly<{
      next: CappedInitialLiquidityStage0RunStateSnapshot;
      now: bigint;
      blocker: string;
    }>> = [
      {
        next: snapshot('CLEAN', {
          candidateId: 'candidate-other-run-state',
          revision: 1n,
          stateChangedAtUnixMs: nowUnixMs + 1n,
          assetInventoryObservedAtUnixMs: nowUnixMs,
        }),
        now: nowUnixMs + 1n,
        blocker: 'NEXT_SCOPE_MISMATCH',
      },
      {
        next: snapshot('CLEAN', {
          revision: 2n,
          stateChangedAtUnixMs: nowUnixMs + 1n,
          assetInventoryObservedAtUnixMs: nowUnixMs,
        }),
        now: nowUnixMs + 1n,
        blocker: 'NEXT_REVISION_INVALID',
      },
      {
        next: snapshot('CLEAN', {
          revision: 1n,
          stateChangedAtUnixMs: nowUnixMs + 2n,
          assetInventoryObservedAtUnixMs: nowUnixMs,
        }),
        now: nowUnixMs + 1n,
        blocker: 'NEXT_TIME_INVALID',
      },
      {
        next: snapshot('CLEAN', {
          revision: 1n,
          stateChangedAtUnixMs: nowUnixMs + CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_MAX_ASSET_INVENTORY_AGE_MS + 2n,
          assetInventoryObservedAtUnixMs: nowUnixMs,
        }),
        now: nowUnixMs + CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_MAX_ASSET_INVENTORY_AGE_MS + 2n,
        blocker: 'ASSET_INVENTORY_STALE',
      },
    ];

    for (const testCase of cases) {
      const result = transitionCappedInitialLiquidityStage0RunState({
        current,
        expected,
        next: testCase.next,
        nowUnixMs: testCase.now,
      });
      expect(result.status).toBe('BLOCKED');
      expect(result.blockers.map((item) => item.code)).toEqual([testCase.blocker]);
      expect(result.executionAuthorization).toBe('NOT_GRANTED');
      expect(result.signingAuthorization).toBe('NOT_GRANTED');
      expect(result.broadcastAuthorization).toBe('NOT_GRANTED');
    }
  });

  it('keeps the run-state foundation independent of assessment, persistence, RPC, and signing capabilities', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0RunState.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toContain('cappedInitialLiquidityStage0RunAssessment');
    expect(source).not.toMatch(/from\s+['"]@solana\//);
    expect(source).not.toMatch(/\b(?:PrismaClient|createPrisma|\$queryRaw|\$executeRaw|\$transaction|issueTrustedRunReadiness)\b/);
    expect(source).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process|process)['"]/);
    expect(source).not.toMatch(/\b(?:fetch|Date\.now|console)\b/);
  });
});
