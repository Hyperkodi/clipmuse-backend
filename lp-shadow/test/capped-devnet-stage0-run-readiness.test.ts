import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_TTL_MS,
  bindingForCappedInitialLiquidityStage0RunReadinessEvidence,
  canonicalizeCappedInitialLiquidityStage0RunReadinessEvidence,
  digestCappedInitialLiquidityStage0RunReadinessEvidence,
  expireCappedInitialLiquidityStage0RunReadiness,
  inspectCappedInitialLiquidityStage0RunReadiness,
  issueCappedInitialLiquidityStage0RunReadiness,
  persistenceForCappedInitialLiquidityStage0RunReadiness,
  revokeCappedInitialLiquidityStage0RunReadiness,
  serializeCappedInitialLiquidityStage0RunReadinessEvidence,
  type CappedInitialLiquidityStage0RunReadinessBinding,
  type CappedInitialLiquidityStage0RunReadinessEvidence,
  type CappedInitialLiquidityStage0RunReadinessRecord,
} from '../src/devnet/cappedInitialLiquidityStage0RunReadiness.js';

const assessedAtUnixMs = 1_000_000n;
const issuedAtUnixMs = assessedAtUnixMs + 500n;
const expiresAtUnixMs = issuedAtUnixMs + 120_000n;
const projectWalletAddress = 'So11111111111111111111111111111111111111112';
const assessmentDigest = `sha256:${'a'.repeat(64)}`;

function rawEvidence(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
    readinessId: 'stage0-readiness-20260815-a',
    tenantId: 'tenant-stage0-a',
    projectWalletId: 'wallet-stage0-a',
    projectWalletAddress,
    runId: 'devnet-stage0-20260815-a',
    freshAtAssessment: true,
    cleanAtAssessment: true,
    assessmentDigest,
    assessedAtUnixMs,
    issuedAtUnixMs,
    expiresAtUnixMs,
    ...overrides,
  };
}

function requireIssued(): {
  evidence: CappedInitialLiquidityStage0RunReadinessEvidence;
  binding: CappedInitialLiquidityStage0RunReadinessBinding;
  record: CappedInitialLiquidityStage0RunReadinessRecord;
} {
  const result = issueCappedInitialLiquidityStage0RunReadiness({
    evidence: rawEvidence(),
    nowUnixMs: issuedAtUnixMs,
  });
  if (result.status !== 'READY' || result.evidence === null || result.binding === null || result.record === null) {
    throw new Error(`expected READY issuance, received ${result.status}`);
  }
  return { evidence: result.evidence, binding: result.binding, record: result.record };
}

function blockerCodes(
  report:
    | ReturnType<typeof issueCappedInitialLiquidityStage0RunReadiness>
    | ReturnType<typeof inspectCappedInitialLiquidityStage0RunReadiness>
    | ReturnType<typeof expireCappedInitialLiquidityStage0RunReadiness>
    | ReturnType<typeof revokeCappedInitialLiquidityStage0RunReadiness>,
): string[] {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet Stage 0 durable run-readiness contract', () => {
  it('issues immutable READY evidence bound to one tenant, wallet, public address, and run', () => {
    const candidate = rawEvidence();
    const result = issueCappedInitialLiquidityStage0RunReadiness({
      evidence: candidate,
      nowUnixMs: issuedAtUnixMs,
    });

    expect(result.status).toBe('READY');
    expect(result.blockers).toEqual([]);
    expect(result.binding).toEqual({
      readinessId: 'stage0-readiness-20260815-a',
      tenantId: 'tenant-stage0-a',
      projectWalletId: 'wallet-stage0-a',
      projectWalletAddress,
      runId: 'devnet-stage0-20260815-a',
      evidenceDigest: digestCappedInitialLiquidityStage0RunReadinessEvidence(candidate),
    });
    expect(result.record).toMatchObject({
      schemaVersion: 1,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_RECORD_KIND,
      state: 'READY',
      revision: 0n,
      issuedAtUnixMs,
      expiresAtUnixMs,
      stateChangedAtUnixMs: issuedAtUnixMs,
      revocationCode: null,
    });
    if (result.evidence === null || result.record === null) throw new Error('expected issued evidence');
    expect(Object.isFrozen(result.evidence)).toBe(true);
    expect(Object.isFrozen(result.record)).toBe(true);
    expect(Object.isFrozen(result.record.evidence)).toBe(true);

    candidate.runId = 'tampered-after-issue';
    expect(result.evidence.runId).toBe('devnet-stage0-20260815-a');
    expect(result.record.evidenceDigest).toBe(digestCappedInitialLiquidityStage0RunReadinessEvidence(result.evidence));
  });

  it('uses stable canonical JSON, decimal bigint fields, and a deterministic evidence digest', () => {
    const evidence = rawEvidence();
    const serialized = serializeCappedInitialLiquidityStage0RunReadinessEvidence(evidence);

    expect(serialized).toBe(JSON.stringify({
      assessedAtUnixMs: assessedAtUnixMs.toString(),
      assessmentDigest,
      cleanAtAssessment: true,
      expiresAtUnixMs: expiresAtUnixMs.toString(),
      freshAtAssessment: true,
      issuedAtUnixMs: issuedAtUnixMs.toString(),
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
      projectWalletAddress,
      projectWalletId: 'wallet-stage0-a',
      readinessId: 'stage0-readiness-20260815-a',
      runId: 'devnet-stage0-20260815-a',
      schemaVersion: 1,
      tenantId: 'tenant-stage0-a',
    }));
    expect(digestCappedInitialLiquidityStage0RunReadinessEvidence(evidence))
      .toBe(digestCappedInitialLiquidityStage0RunReadinessEvidence({ ...evidence }));
    expect(bindingForCappedInitialLiquidityStage0RunReadinessEvidence(evidence))
      .toEqual(requireIssued().binding);
  });

  it('rejects non-ready flags, malformed scope, arbitrary timestamps, stale assessment, and widened input', () => {
    const cases: readonly [Record<string, unknown>, string][] = [
      [rawEvidence({ freshAtAssessment: false }), 'ASSESSMENT_FLAGS_INVALID'],
      [rawEvidence({ cleanAtAssessment: false }), 'ASSESSMENT_FLAGS_INVALID'],
      [rawEvidence({ tenantId: 'too short' }), 'TENANT_ID_INVALID'],
      [rawEvidence({ projectWalletAddress: 'not-a-public-address' }), 'PROJECT_WALLET_ADDRESS_INVALID'],
      [rawEvidence({ assessmentDigest: `sha256:${'A'.repeat(64)}` }), 'ASSESSMENT_DIGEST_INVALID'],
      [rawEvidence({ assessedAtUnixMs: Number(issuedAtUnixMs) }), 'ASSESSMENT_TIME_INVALID'],
      [rawEvidence({ assessedAtUnixMs: issuedAtUnixMs - CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_ASSESSMENT_AGE_MS - 1n }), 'ASSESSMENT_TIME_INVALID'],
      [rawEvidence({ expiresAtUnixMs: issuedAtUnixMs + CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_TTL_MS + 1n }), 'EXPIRY_INVALID'],
      [rawEvidence({ expiresAtUnixMs: issuedAtUnixMs }), 'EXPIRY_INVALID'],
      [{ ...rawEvidence(), extra: true }, 'EVIDENCE_SCHEMA_INVALID'],
    ];

    for (const [evidence, expectedCode] of cases) {
      const result = issueCappedInitialLiquidityStage0RunReadiness({ evidence, nowUnixMs: issuedAtUnixMs });
      expect(result.status).toBe('BLOCKED');
      expect(result.record).toBeNull();
      expect(blockerCodes(result)).toContain(expectedCode);
      expect(canonicalizeCappedInitialLiquidityStage0RunReadinessEvidence(evidence)).toBeNull();
    }

    const wrongIssuerTime = issueCappedInitialLiquidityStage0RunReadiness({
      evidence: rawEvidence(),
      nowUnixMs: issuedAtUnixMs + 1n,
    });
    expect(blockerCodes(wrongIssuerTime)).toContain('ISSUED_TIME_MISMATCH');
  });

  it('reports exact READY only for the original binding and never grants a signing or broadcast authority', () => {
    const issued = requireIssued();
    const ready = inspectCappedInitialLiquidityStage0RunReadiness({
      record: issued.record,
      expected: issued.binding,
      nowUnixMs: issuedAtUnixMs + 1n,
    });
    const mismatch = inspectCappedInitialLiquidityStage0RunReadiness({
      record: issued.record,
      expected: { ...issued.binding, tenantId: 'tenant-stage0-b' },
      nowUnixMs: issuedAtUnixMs + 1n,
    });

    expect(ready).toMatchObject({
      status: 'READY',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      atomicWrite: null,
      blockers: [],
    });
    expect(mismatch.status).toBe('BLOCKED');
    expect(blockerCodes(mismatch)).toContain('EXPECTED_BINDING_MISMATCH');
  });

  it('rejects a pre-issuance clock so no inspection or transition can manufacture an invalid timestamp', () => {
    const issued = requireIssued();
    const early = issuedAtUnixMs - 1n;
    const inspected = inspectCappedInitialLiquidityStage0RunReadiness({
      record: issued.record,
      expected: issued.binding,
      nowUnixMs: early,
    });
    const revoked = revokeCappedInitialLiquidityStage0RunReadiness({
      record: issued.record,
      expected: issued.binding,
      nowUnixMs: early,
      revocationCode: 'OPERATOR_REVOKED',
    });
    const expired = expireCappedInitialLiquidityStage0RunReadiness({
      record: issued.record,
      expected: issued.binding,
      nowUnixMs: early,
    });

    expect(inspected.status).toBe('BLOCKED');
    expect(blockerCodes(inspected)).toContain('CURRENT_TIME_INVALID');
    expect(revoked.status).toBe('BLOCKED');
    expect(blockerCodes(revoked)).toContain('CURRENT_TIME_INVALID');
    expect(expired.status).toBe('BLOCKED');
    expect(blockerCodes(expired)).toContain('CURRENT_TIME_INVALID');
  });

  it('fails closed at expiry and supplies one exact durable EXPIRED compare-and-swap write', () => {
    const issued = requireIssued();
    const inspected = inspectCappedInitialLiquidityStage0RunReadiness({
      record: issued.record,
      expected: issued.binding,
      nowUnixMs: expiresAtUnixMs,
    });
    const explicit = expireCappedInitialLiquidityStage0RunReadiness({
      record: issued.record,
      expected: issued.binding,
      nowUnixMs: expiresAtUnixMs,
    });
    if (inspected.atomicWrite === null || explicit.atomicWrite === null) {
      throw new Error('expected expiry write');
    }

    expect(inspected).toMatchObject({
      status: 'EXPIRED',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
      atomicWrite: {
        readinessId: issued.binding.readinessId,
        evidenceDigest: issued.binding.evidenceDigest,
        expectedState: 'READY',
        expectedRevision: 0n,
        nextRecord: {
          state: 'EXPIRED',
          revision: 1n,
          stateChangedAtUnixMs: expiresAtUnixMs,
          revocationCode: null,
        },
      },
    });
    expect(explicit).toMatchObject({
      status: 'TRANSITION_READY',
      outcome: 'EXPIRED',
    });

    const terminal = inspectCappedInitialLiquidityStage0RunReadiness({
      record: inspected.atomicWrite.nextRecord,
      expected: issued.binding,
      nowUnixMs: expiresAtUnixMs + 1n,
    });
    expect(terminal).toMatchObject({ status: 'EXPIRED', atomicWrite: null, blockers: [] });
    expect(expireCappedInitialLiquidityStage0RunReadiness({
      record: inspected.atomicWrite.nextRecord,
      expected: issued.binding,
      nowUnixMs: expiresAtUnixMs + 1n,
    })).toMatchObject({ status: 'ALREADY_TERMINAL', outcome: 'EXPIRED' });
  });

  it('allows a pre-expiry revocation once, keeps the terminal receipt immutable, and makes expiry win at the boundary', () => {
    const issued = requireIssued();
    const revoked = revokeCappedInitialLiquidityStage0RunReadiness({
      record: issued.record,
      expected: issued.binding,
      nowUnixMs: issuedAtUnixMs + 1n,
      revocationCode: 'DURABLE_RUN_NO_LONGER_CLEAN',
    });
    if (revoked.atomicWrite === null) throw new Error('expected revocation write');

    expect(revoked).toMatchObject({
      status: 'TRANSITION_READY',
      outcome: 'REVOKED',
      atomicWrite: {
        expectedState: 'READY',
        expectedRevision: 0n,
        nextRecord: {
          state: 'REVOKED',
          revision: 1n,
          revocationCode: 'DURABLE_RUN_NO_LONGER_CLEAN',
        },
      },
    });
    expect(revokeCappedInitialLiquidityStage0RunReadiness({
      record: revoked.atomicWrite.nextRecord,
      expected: issued.binding,
      nowUnixMs: issuedAtUnixMs + 2n,
      revocationCode: 'OPERATOR_REVOKED',
    })).toMatchObject({ status: 'ALREADY_TERMINAL', outcome: 'REVOKED' });

    const atExpiry = revokeCappedInitialLiquidityStage0RunReadiness({
      record: issued.record,
      expected: issued.binding,
      nowUnixMs: expiresAtUnixMs,
      revocationCode: 'OPERATOR_REVOKED',
    });
    expect(atExpiry).toMatchObject({
      status: 'TRANSITION_READY',
      outcome: 'EXPIRED',
      atomicWrite: { nextRecord: { state: 'EXPIRED' } },
    });
  });

  it('rejects altered durable records and yields a primitive-only persistence shape for verified records', () => {
    const issued = requireIssued();
    const altered = inspectCappedInitialLiquidityStage0RunReadiness({
      record: { ...issued.record, evidenceDigest: `sha256:${'0'.repeat(64)}` },
      expected: issued.binding,
      nowUnixMs: issuedAtUnixMs + 1n,
    });
    const rewound = inspectCappedInitialLiquidityStage0RunReadiness({
      record: { ...issued.record, state: 'REVOKED', revision: 0n, revocationCode: 'OPERATOR_REVOKED' },
      expected: issued.binding,
      nowUnixMs: issuedAtUnixMs + 1n,
    });
    const persistence = persistenceForCappedInitialLiquidityStage0RunReadiness(issued.record);

    expect(blockerCodes(altered)).toContain('RECORD_INTEGRITY_MISMATCH');
    expect(blockerCodes(rewound)).toContain('RECORD_STATE_INVALID');
    expect(persistence).toMatchObject({
      readinessId: issued.binding.readinessId,
      tenantId: issued.binding.tenantId,
      projectWalletId: issued.binding.projectWalletId,
      projectWalletAddress,
      runId: issued.binding.runId,
      evidenceDigest: issued.binding.evidenceDigest,
      state: 'READY',
      revision: 0n,
      revocationCode: null,
    });
    expect(persistence?.evidenceCanonicalJson).toBe(serializeCappedInitialLiquidityStage0RunReadinessEvidence(issued.evidence));
    expect(Object.isFrozen(persistence)).toBe(true);
    expect(persistenceForCappedInitialLiquidityStage0RunReadiness({ ...issued.record, revision: 2n })).toBeNull();
  });

  it('keeps the durable run-readiness domain free of storage, network, custody, and state-submission dependencies', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0RunReadiness.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/from\s+['"][^'"]*(?:prisma|database|custody|execution|bot|service)[^'"]*['"]/i);
    expect(source).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage)\b/);
    expect(source).not.toMatch(/\b(?:sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process|process)['"]/);
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\.(?:insert|delete|upsert|executeRaw)\s*\(/i);
  });
});
