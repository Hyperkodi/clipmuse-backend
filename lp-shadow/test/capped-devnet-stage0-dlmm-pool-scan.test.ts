import { createHash } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_CUSTOMIZABLE_PAIR_BASE,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_LB_PAIR_ACCOUNT_DISCRIMINATOR_HEX,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_MAX_BLOCK_TIME_AGE_MS,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_SCHEMA_VERSION,
  assessCappedInitialLiquidityStage0DlmmPoolScan,
  canonicalizeCappedInitialLiquidityStage0DlmmPoolScan,
  deriveCappedInitialLiquidityStage0DlmmCustomPoolCandidateAddress,
  digestCappedInitialLiquidityStage0DlmmPoolScan,
  serializeCappedInitialLiquidityStage0DlmmPoolScan,
} from '../src/devnet/cappedInitialLiquidityStage0DlmmPoolScan.js';

function addressFromIndex(index: number): string {
  const bytes = new Uint8Array(32);
  bytes[28] = (index >>> 24) & 0xff;
  bytes[29] = (index >>> 16) & 0xff;
  bytes[30] = (index >>> 8) & 0xff;
  bytes[31] = index & 0xff;
  return new PublicKey(bytes).toBase58();
}

const projectMintAddress = addressFromIndex(7);
const solMintAddress = 'So11111111111111111111111111111111111111112';
const foreignProgramId = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

const digest = (character: string) => `sha256:${character.repeat(64)}`;

/**
 * Independent derivation from the SDK's documented seeds, so the module is
 * pinned to real Meteora behaviour rather than to its own implementation.
 */
function sdkCandidateAddress(mintA: string, mintB: string): string {
  const keyA = new PublicKey(mintA);
  const keyB = new PublicKey(mintB);
  const [minKey, maxKey] = keyA.toBuffer().compare(keyB.toBuffer()) === 1
    ? [keyB, keyA]
    : [keyA, keyB];
  return PublicKey.findProgramAddressSync(
    [
      new PublicKey(CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_CUSTOMIZABLE_PAIR_BASE).toBuffer(),
      minKey.toBuffer(),
      maxKey.toBuffer(),
    ],
    new PublicKey(CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID),
  )[0].toBase58();
}

const candidateAddress = sdkCandidateAddress(projectMintAddress, solMintAddress);

const sortedScopedMints = (): readonly [string, string] => {
  const keyA = new PublicKey(projectMintAddress);
  const keyB = new PublicKey(solMintAddress);
  return keyA.toBuffer().compare(keyB.toBuffer()) === 1
    ? [solMintAddress, projectMintAddress]
    : [projectMintAddress, solMintAddress];
};

function rawAccount(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ownerProgramId: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID,
    executable: false,
    lamports: 6_264_000n,
    dataLengthBytes: 904,
    dataDigest: digest('a'),
    discriminatorHex: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_LB_PAIR_ACCOUNT_DISCRIMINATOR_HEX,
    ...overrides,
  };
}

function rawProbe(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    candidateAddress,
    probeStatus: 'COMPLETE',
    contextSlot: 124n,
    contextBlockTimeUnixMs: 999_999n,
    account: null,
    ...overrides,
  };
}

function rawScan(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_KIND,
    poolProgramId: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID,
    scopedMintAddresses: [projectMintAddress, solMintAddress],
    observedAtUnixMs: 1_000_000n,
    observedSlot: 124n,
    candidateProbe: rawProbe(),
    ...overrides,
  };
}

function assessScan(scan: unknown, trustedNowUnixMs = 1_000_000n) {
  return assessCappedInitialLiquidityStage0DlmmPoolScan({ scan, trustedNowUnixMs });
}

describe('capped Devnet Stage 0 DLMM custom-pool presence scan', () => {
  it('pins the LB pair account discriminator to the Anchor account name', () => {
    expect(CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_LB_PAIR_ACCOUNT_DISCRIMINATOR_HEX).toBe(
      createHash('sha256').update('account:LbPair').digest('hex').slice(0, 16),
    );
    expect(CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_LB_PAIR_ACCOUNT_DISCRIMINATOR_HEX).toBe(
      '210b3162b565b10d',
    );
  });

  it('derives one order-independent candidate address from the documented pair seeds', () => {
    const derived = deriveCappedInitialLiquidityStage0DlmmCustomPoolCandidateAddress(
      projectMintAddress,
      solMintAddress,
    );

    expect(derived).toBe(sdkCandidateAddress(projectMintAddress, solMintAddress));
    /**
     * Recorded from @meteora-ag/dlmm's own
     * deriveCustomizablePermissionlessLbPair for this exact mint pair, so a
     * future edit to the local seeds cannot silently drift from the SDK.
     */
    expect(derived).toBe('GH848sB1sP3cBvykP2NFeAqzp7g3zdstXTmySzw92A4x');
    expect(deriveCappedInitialLiquidityStage0DlmmCustomPoolCandidateAddress(
      solMintAddress,
      projectMintAddress,
    )).toBe(derived);
  });

  it('rejects a candidate derivation for one repeated mint', () => {
    expect(deriveCappedInitialLiquidityStage0DlmmCustomPoolCandidateAddress(
      projectMintAddress,
      projectMintAddress,
    )).toBeNull();
  });

  it('canonicalizes a complete probe into byte-sorted, digest-backed evidence', () => {
    const raw = rawScan({ scopedMintAddresses: [solMintAddress, projectMintAddress] });
    const canonical = canonicalizeCappedInitialLiquidityStage0DlmmPoolScan(raw);
    const serialized = serializeCappedInitialLiquidityStage0DlmmPoolScan(raw);

    expect(canonical?.scopedMintAddresses).toEqual(sortedScopedMints());
    expect(Object.isFrozen(canonical)).toBe(true);
    expect(Object.isFrozen(canonical?.candidateProbe)).toBe(true);
    expect(serialized).toBe(JSON.stringify({
      candidateProbe: {
        account: null,
        candidateAddress,
        contextBlockTimeUnixMs: '999999',
        contextSlot: '124',
        probeStatus: 'COMPLETE',
      },
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_KIND,
      observedAtUnixMs: '1000000',
      observedSlot: '124',
      poolProgramId: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_DEVNET_PROGRAM_ID,
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_SCHEMA_VERSION,
      scopedMintAddresses: sortedScopedMints(),
    }));
    expect(digestCappedInitialLiquidityStage0DlmmPoolScan(raw)).toBe(
      `sha256:${createHash('sha256').update(serialized ?? '').digest('hex')}`,
    );
  });

  it('reports PRESENT when the probe observed an LB pair account owned by the DLMM program', () => {
    const report = assessScan(rawScan({ candidateProbe: rawProbe({ account: rawAccount() }) }));

    expect(report.status).toBe('PRESENT');
    expect(report.presenceEvidence).toBe('OBSERVED_LB_PAIR_ACCOUNT');
    expect(report.presentPoolAddress).toBe(candidateAddress);
    expect(report.blockers).toEqual([]);
  });

  it('never claims proven absence when the probe observed no account', () => {
    const report = assessScan(rawScan());

    expect(report.status).toBe('ABSENT_UNPROVEN');
    expect(report.presenceEvidence).toBe('NO_ACCOUNT_OBSERVED');
    expect(report.absenceProof).toBe('NOT_PROVEN');
    expect(report.presentPoolAddress).toBeNull();
    expect(report.blockers).toEqual([]);
  });

  it('never exposes an expected-absence status that a caller could read as a precondition', () => {
    const outcomes = [
      assessScan(rawScan()),
      assessScan(rawScan({ candidateProbe: rawProbe({ account: rawAccount() }) })),
      assessScan('not a scan'),
    ];

    for (const report of outcomes) {
      expect(['PRESENT', 'ABSENT_UNPROVEN', 'BLOCKED']).toContain(report.status);
      expect(report.absenceProof).toBe('NOT_PROVEN');
      expect(Object.values(report)).not.toContain('ABSENT_EXPECTED');
    }
  });

  it('grants no execution, signing, broadcast, or pool-creation authority in any outcome', () => {
    const outcomes = [
      assessScan(rawScan()),
      assessScan(rawScan({ candidateProbe: rawProbe({ account: rawAccount() }) })),
      assessScan(rawScan({ observedAtUnixMs: 5n })),
      assessScan(null),
    ];

    for (const report of outcomes) {
      expect(report.executionAuthorization).toBe('NOT_GRANTED');
      expect(report.signingAuthorization).toBe('NOT_GRANTED');
      expect(report.broadcastAuthorization).toBe('NOT_GRANTED');
      expect(report.poolCreationAuthorization).toBe('NOT_GRANTED');
    }
  });

  it('blocks a probe of an address that is not the derived candidate for the scoped mints', () => {
    const report = assessScan(rawScan({
      candidateProbe: rawProbe({ candidateAddress: addressFromIndex(9) }),
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.blockers.map((item) => item.code)).toEqual(['PROBE_ADDRESS_OUT_OF_SCOPE']);
  });

  it('blocks rather than reports absence when a foreign-program account holds the candidate address', () => {
    const report = assessScan(rawScan({
      candidateProbe: rawProbe({ account: rawAccount({ ownerProgramId: foreignProgramId }) }),
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.presenceEvidence).toBe('UNRECOGNIZED_ACCOUNT_OBSERVED');
    expect(report.presentPoolAddress).toBeNull();
    expect(report.blockers.map((item) => item.code)).toEqual(['CANDIDATE_ACCOUNT_UNRECOGNIZED']);
  });

  it('blocks a DLMM-owned candidate account that is not an LB pair account', () => {
    const report = assessScan(rawScan({
      candidateProbe: rawProbe({ account: rawAccount({ discriminatorHex: '0011223344556677' }) }),
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.presenceEvidence).toBe('UNRECOGNIZED_ACCOUNT_OBSERVED');
    expect(report.blockers.map((item) => item.code)).toEqual(['CANDIDATE_ACCOUNT_UNRECOGNIZED']);
  });

  it('blocks a scan whose observation is older than the trusted-now freshness window', () => {
    const trustedNowUnixMs = 1_000_000n +
      CAPPED_INITIAL_LIQUIDITY_STAGE0_DLMM_POOL_SCAN_MAX_BLOCK_TIME_AGE_MS + 1n;
    const report = assessScan(rawScan(), trustedNowUnixMs);

    expect(report.status).toBe('BLOCKED');
    expect(report.blockers.map((item) => item.code)).toEqual(['SCAN_OBSERVED_AT_STALE']);
  });

  it('blocks a scan observed later than the trusted current time', () => {
    const report = assessScan(rawScan(), 999_999n);

    expect(report.status).toBe('BLOCKED');
    expect(report.blockers.map((item) => item.code)).toEqual(['SCAN_OBSERVED_AT_IN_FUTURE']);
  });

  it('blocks a scan whose observed slot disagrees with the probe context slot', () => {
    const report = assessScan(rawScan({ observedSlot: 125n }));

    expect(report.status).toBe('BLOCKED');
    expect(report.blockers.map((item) => item.code)).toEqual(['SCAN_INVALID']);
  });

  it('blocks a scan that carries a non-Devnet DLMM program id', () => {
    const report = assessScan(rawScan({ poolProgramId: foreignProgramId }));

    expect(report.status).toBe('BLOCKED');
    expect(report.blockers.map((item) => item.code)).toEqual(['SCAN_INVALID']);
  });

  it('blocks an incomplete probe instead of treating it as an empty result', () => {
    const report = assessScan(rawScan({
      candidateProbe: rawProbe({ probeStatus: 'PARTIAL' }),
    }));

    expect(report.status).toBe('BLOCKED');
    expect(report.blockers.map((item) => item.code)).toEqual(['SCAN_INVALID']);
  });

  it('rejects assessment input that is not exactly a scan and a trusted current time', () => {
    const report = assessCappedInitialLiquidityStage0DlmmPoolScan({
      scan: rawScan(),
      trustedNowUnixMs: 1_000_000n,
      extra: true,
    });

    expect(report.status).toBe('BLOCKED');
    expect(report.blockers.map((item) => item.code)).toEqual(['ASSESSMENT_INPUT_INVALID']);
  });
});
