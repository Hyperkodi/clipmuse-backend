import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
  bindingForCappedInitialLiquidityStage0Approval,
  claimCappedInitialLiquidityStage0Approval,
  consumeCappedInitialLiquidityStage0Approval,
  digestCappedInitialLiquidityStage0ApprovalPayload,
  failCappedInitialLiquidityStage0Approval,
  issueCappedInitialLiquidityStage0Approval,
  serializeCappedInitialLiquidityStage0ApprovalPayload,
  type CappedInitialLiquidityStage0ApprovalBinding,
  type CappedInitialLiquidityStage0ApprovalPayload,
  type CappedInitialLiquidityStage0ApprovalRecord,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalState.js';

const now = 1_000n;
const expires = 10_000n;
const projectWalletAddress = 'So11111111111111111111111111111111111111112';
const reviewDigest = `sha256:${'a'.repeat(64)}`;
const messageSha256 = `sha256:${'b'.repeat(64)}`;

function rawApproval(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
    approvalId: 'stage0-approval-20260814-a',
    authorization: 'SIGN_ONLY',
    approved: true,
    stage: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
    runId: 'devnet-stage0-20260814-a',
    projectWalletAddress,
    reviewDigest,
    messageSha256,
    maxStage0DebitLamports: 3_505_880n,
    expiresAtUnixMs: expires,
    ...overrides,
  };
}

function requireIssued(): {
  payload: CappedInitialLiquidityStage0ApprovalPayload;
  binding: CappedInitialLiquidityStage0ApprovalBinding;
  record: CappedInitialLiquidityStage0ApprovalRecord;
} {
  const result = issueCappedInitialLiquidityStage0Approval({ approval: rawApproval(), nowUnixMs: now });
  if (result.status !== 'ISSUED' || result.approval === null || result.binding === null || result.record === null) {
    throw new Error(`expected issuance, received ${result.status}`);
  }
  return { payload: result.approval, binding: result.binding, record: result.record };
}

function requireClaimed(): {
  binding: CappedInitialLiquidityStage0ApprovalBinding;
  record: CappedInitialLiquidityStage0ApprovalRecord;
  consumptionId: string;
} {
  const issued = requireIssued();
  const consumptionId = 'stage0-consumption-20260814-a';
  const claimed = claimCappedInitialLiquidityStage0Approval({
    record: issued.record,
    expected: issued.binding,
    consumptionId,
    nowUnixMs: now + 1n,
  });
  if (claimed.status !== 'TRANSITION_READY' || claimed.atomicWrite === null) {
    throw new Error(`expected claim transition, received ${claimed.status}`);
  }
  return { binding: issued.binding, record: claimed.atomicWrite.nextRecord, consumptionId };
}

function blockerCodes(
  report:
    | ReturnType<typeof issueCappedInitialLiquidityStage0Approval>
    | ReturnType<typeof claimCappedInitialLiquidityStage0Approval>
    | ReturnType<typeof consumeCappedInitialLiquidityStage0Approval>
    | ReturnType<typeof failCappedInitialLiquidityStage0Approval>,
): string[] {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet Stage 0 durable one-use approval state contract', () => {
  it('issues a canonical immutable payload and PENDING record bound to the exact reviewed message', () => {
    const candidate = rawApproval();
    const result = issueCappedInitialLiquidityStage0Approval({ approval: candidate, nowUnixMs: now });

    expect(result.status).toBe('ISSUED');
    expect(result.blockers).toEqual([]);
    expect(result.approval).not.toBeNull();
    expect(result.binding).toEqual({
      approvalId: 'stage0-approval-20260814-a',
      runId: 'devnet-stage0-20260814-a',
      projectWalletAddress,
      reviewDigest,
      messageSha256,
      maxStage0DebitLamports: 3_505_880n,
      expiresAtUnixMs: expires,
    });
    expect(result.record).toMatchObject({
      schemaVersion: 1,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
      state: 'PENDING',
      revision: 0n,
      issuedAtUnixMs: now,
      stateChangedAtUnixMs: now,
      consumptionId: null,
      failureCode: null,
    });
    if (result.approval === null || result.record === null) throw new Error('expected issued approval');
    expect(Object.isFrozen(result.approval)).toBe(true);
    expect(Object.isFrozen(result.record)).toBe(true);
    expect(Object.isFrozen(result.record.approval)).toBe(true);

    const beforeMutationDigest = result.record.approvalDigest;
    candidate.runId = 'tampered-after-issuance';
    expect(result.record.approval.runId).toBe('devnet-stage0-20260814-a');
    expect(result.record.approvalDigest).toBe(beforeMutationDigest);
    expect(digestCappedInitialLiquidityStage0ApprovalPayload(result.approval)).toBe(beforeMutationDigest);
    expect(bindingForCappedInitialLiquidityStage0Approval(result.approval)).toEqual(result.binding);
  });

  it('uses a stable canonical serialization that represents bigint fields as decimal strings', () => {
    const issued = requireIssued();
    const serialized = serializeCappedInitialLiquidityStage0ApprovalPayload(issued.payload);

    expect(serialized).toBe(JSON.stringify({
      approvalId: 'stage0-approval-20260814-a',
      approved: true,
      authorization: 'SIGN_ONLY',
      expiresAtUnixMs: '10000',
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
      maxStage0DebitLamports: '3505880',
      messageSha256,
      projectWalletAddress,
      reviewDigest,
      runId: 'devnet-stage0-20260814-a',
      schemaVersion: 1,
      stage: 'TEST_MINT_SETUP',
    }));
    expect(digestCappedInitialLiquidityStage0ApprovalPayload(issued.payload))
      .toBe(digestCappedInitialLiquidityStage0ApprovalPayload({ ...rawApproval() }));
  });

  it('rejects malformed, broadened, expired, or noncanonical approvals before a record exists', () => {
    const cases: readonly [Record<string, unknown>, string][] = [
      [rawApproval({ approvalId: '' }), 'APPROVAL_ID_INVALID'],
      [rawApproval({ projectWalletAddress: 'not-a-public-key' }), 'PROJECT_WALLET_INVALID'],
      [rawApproval({ messageSha256: `sha256:${'B'.repeat(64)}` }), 'MESSAGE_DIGEST_INVALID'],
      [rawApproval({ maxStage0DebitLamports: 400_000_001n }), 'DEBIT_CAP_INVALID'],
      [rawApproval({ expiresAtUnixMs: now }), 'APPROVAL_EXPIRED'],
      [{ ...rawApproval(), unboundExtra: true }, 'PAYLOAD_SCHEMA_INVALID'],
    ];

    for (const [approval, expectedCode] of cases) {
      const result = issueCappedInitialLiquidityStage0Approval({ approval, nowUnixMs: now });
      expect(result.status).toBe('BLOCKED');
      expect(result.record).toBeNull();
      expect(blockerCodes(result)).toContain(expectedCode);
    }
  });

  it('claims PENDING with an atomic PENDING/revision precondition and a fixed consumption ID', () => {
    const issued = requireIssued();
    const claimed = claimCappedInitialLiquidityStage0Approval({
      record: issued.record,
      expected: issued.binding,
      consumptionId: 'stage0-consumption-20260814-a',
      nowUnixMs: now + 1n,
    });

    expect(claimed).toMatchObject({
      status: 'TRANSITION_READY',
      outcome: 'CONSUMING',
      blockers: [],
      atomicWrite: {
        approvalId: issued.payload.approvalId,
        expectedState: 'PENDING',
        expectedRevision: 0n,
      },
    });
    const write = claimed.atomicWrite;
    if (write === null) throw new Error('expected atomic write');
    expect(write.nextRecord).toMatchObject({
      state: 'CONSUMING',
      revision: 1n,
      consumptionId: 'stage0-consumption-20260814-a',
      failureCode: null,
      approvalDigest: issued.record.approvalDigest,
    });
    expect(Object.isFrozen(write)).toBe(true);
    expect(Object.isFrozen(write.nextRecord)).toBe(true);
  });

  it('fails closed on replay once the atomic store has persisted CONSUMING', () => {
    const claimed = requireClaimed();
    const replay = claimCappedInitialLiquidityStage0Approval({
      record: claimed.record,
      expected: claimed.binding,
      consumptionId: 'stage0-consumption-20260814-b',
      nowUnixMs: now + 2n,
    });

    expect(replay.status).toBe('BLOCKED');
    expect(replay.atomicWrite).toBeNull();
    expect(blockerCodes(replay)).toContain('APPROVAL_NOT_PENDING');
  });

  it('rejects a mismatched fresh binding or an altered stored payload digest before it can be claimed', () => {
    const issued = requireIssued();
    const wrongBinding = {
      ...issued.binding,
      messageSha256: `sha256:${'c'.repeat(64)}`,
    };
    const mismatch = claimCappedInitialLiquidityStage0Approval({
      record: issued.record,
      expected: wrongBinding,
      consumptionId: 'stage0-consumption-20260814-a',
      nowUnixMs: now + 1n,
    });
    const alteredRecord = {
      ...issued.record,
      approvalDigest: `sha256:${'0'.repeat(64)}`,
    };
    const altered = claimCappedInitialLiquidityStage0Approval({
      record: alteredRecord,
      expected: issued.binding,
      consumptionId: 'stage0-consumption-20260814-a',
      nowUnixMs: now + 1n,
    });

    expect(mismatch.status).toBe('BLOCKED');
    expect(blockerCodes(mismatch)).toContain('EXPECTED_BINDING_MISMATCH');
    expect(altered.status).toBe('BLOCKED');
    expect(blockerCodes(altered)).toContain('RECORD_INTEGRITY_MISMATCH');
  });

  it('moves only the exact claim to CONSUMED, then refuses all terminal-state replay', () => {
    const claimed = requireClaimed();
    const consumed = consumeCappedInitialLiquidityStage0Approval({
      record: claimed.record,
      expected: claimed.binding,
      consumptionId: claimed.consumptionId,
      nowUnixMs: now + 2n,
    });

    expect(consumed).toMatchObject({
      status: 'TRANSITION_READY',
      outcome: 'CONSUMED',
      blockers: [],
      atomicWrite: {
        expectedState: 'CONSUMING',
        expectedRevision: 1n,
        nextRecord: {
          state: 'CONSUMED',
          revision: 2n,
          consumptionId: claimed.consumptionId,
          failureCode: null,
        },
      },
    });
    const write = consumed.atomicWrite;
    if (write === null) throw new Error('expected consumed write');
    const replay = consumeCappedInitialLiquidityStage0Approval({
      record: write.nextRecord,
      expected: claimed.binding,
      consumptionId: claimed.consumptionId,
      nowUnixMs: now + 3n,
    });
    const reClaim = claimCappedInitialLiquidityStage0Approval({
      record: write.nextRecord,
      expected: claimed.binding,
      consumptionId: 'stage0-consumption-20260814-b',
      nowUnixMs: now + 3n,
    });

    expect(blockerCodes(replay)).toContain('APPROVAL_NOT_CONSUMING');
    expect(blockerCodes(reClaim)).toContain('APPROVAL_NOT_PENDING');
  });

  it('fails a claimed approval terminally on an explicit error and never reopens it', () => {
    const claimed = requireClaimed();
    const failed = failCappedInitialLiquidityStage0Approval({
      record: claimed.record,
      expected: claimed.binding,
      consumptionId: claimed.consumptionId,
      nowUnixMs: now + 2n,
      failureCode: 'WORKER_ABORTED_OR_UNKNOWN',
    });

    expect(failed).toMatchObject({
      status: 'TRANSITION_READY',
      outcome: 'FAILED',
      atomicWrite: {
        expectedState: 'CONSUMING',
        expectedRevision: 1n,
        nextRecord: {
          state: 'FAILED',
          revision: 2n,
          consumptionId: claimed.consumptionId,
          failureCode: 'WORKER_ABORTED_OR_UNKNOWN',
        },
      },
    });
    const write = failed.atomicWrite;
    if (write === null) throw new Error('expected failed write');
    const reClaim = claimCappedInitialLiquidityStage0Approval({
      record: write.nextRecord,
      expected: claimed.binding,
      consumptionId: 'stage0-consumption-20260814-b',
      nowUnixMs: now + 3n,
    });
    expect(reClaim.status).toBe('BLOCKED');
    expect(blockerCodes(reClaim)).toContain('APPROVAL_NOT_PENDING');
  });

  it('requires the same consumption ID and terminally fails an expired in-flight claim', () => {
    const claimed = requireClaimed();
    const wrongConsumption = failCappedInitialLiquidityStage0Approval({
      record: claimed.record,
      expected: claimed.binding,
      consumptionId: 'stage0-consumption-20260814-b',
      nowUnixMs: now + 2n,
      failureCode: 'SIGNER_UNAVAILABLE',
    });
    const expired = consumeCappedInitialLiquidityStage0Approval({
      record: claimed.record,
      expected: claimed.binding,
      consumptionId: claimed.consumptionId,
      nowUnixMs: expires,
    });

    expect(wrongConsumption.status).toBe('BLOCKED');
    expect(blockerCodes(wrongConsumption)).toContain('CONSUMPTION_ID_MISMATCH');
    expect(expired).toMatchObject({
      status: 'TRANSITION_READY',
      outcome: 'FAILED',
      blockers: [{ code: 'APPROVAL_EXPIRED' }],
      atomicWrite: {
        nextRecord: {
          state: 'FAILED',
          failureCode: 'APPROVAL_EXPIRED',
        },
      },
    });
  });

  it('refuses an approval that is expired before the initial claim and a malformed state rewind', () => {
    const issued = requireIssued();
    const expired = claimCappedInitialLiquidityStage0Approval({
      record: issued.record,
      expected: issued.binding,
      consumptionId: 'stage0-consumption-20260814-a',
      nowUnixMs: expires,
    });
    const rewound = {
      ...issued.record,
      revision: 1n,
    };
    const malformed = claimCappedInitialLiquidityStage0Approval({
      record: rewound,
      expected: issued.binding,
      consumptionId: 'stage0-consumption-20260814-a',
      nowUnixMs: now + 1n,
    });

    expect(expired.status).toBe('BLOCKED');
    expect(expired.atomicWrite).toBeNull();
    expect(blockerCodes(expired)).toContain('APPROVAL_EXPIRED');
    expect(malformed.status).toBe('BLOCKED');
    expect(blockerCodes(malformed)).toContain('RECORD_STATE_INVALID');
  });

  it('keeps the durable approval domain free of custody, RPC, storage, and submission dependencies', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0ApprovalState.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/\b(?:Connection|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
    expect(source).not.toMatch(/\b(?:fetch|axios|prisma|database)\b/i);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
  });
});
