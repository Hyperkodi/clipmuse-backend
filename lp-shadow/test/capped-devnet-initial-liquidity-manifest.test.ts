import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_DEVNET_GENESIS_HASH,
  CAPPED_INITIAL_LIQUIDITY_MANIFEST_ALLOWED_ACTIONS,
  CAPPED_INITIAL_LIQUIDITY_PROXY_POOL_KIND,
  CappedInitialLiquidityManifestValidationError,
  deserializeCappedInitialLiquidityManifest,
  serializeCappedInitialLiquidityManifest,
  toCappedInitialLiquidityManifestJson,
  validateCappedInitialLiquidityManifest,
  type CappedInitialLiquidityManifest,
} from '../src/devnet/cappedInitialLiquidityManifest.js';

const wallet = 'DqjRQTAqUWzAYNFvcRJUGH9A3tzRhzcNEwjCA13g4jXV';
const otherWallet = '11111111111111111111111111111111';
const projectMint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const wrappedSolMint = 'So11111111111111111111111111111111111111112';
const pool = '11111111111111111111111111111111';
const position = 'Stake11111111111111111111111111111111111111';
const createPoolSignature = '1'.repeat(64);
const openPositionSignature = `${'1'.repeat(63)}2`;

function manifest(
  overrides: Partial<CappedInitialLiquidityManifest> = {},
): CappedInitialLiquidityManifest {
  return {
    version: 1,
    runId: 'devnet-proxy-20260814-b',
    expectedWalletAddress: wallet,
    devnetGenesisHash: CAPPED_INITIAL_LIQUIDITY_DEVNET_GENESIS_HASH,
    poolKind: CAPPED_INITIAL_LIQUIDITY_PROXY_POOL_KIND,
    budget: {
      walletBalanceLamports: 5_000_000_000n,
      maxSpendLamports: 2_400_000_000n,
      liquidityLamports: 2_000_000_000n,
      overheadLamports: 261_542_240n,
      minimumReserveLamports: 2_500_000_000n,
    },
    initialPositionPlan: {
      strategy: 'SPOT',
      totalBinCount: 70,
      fundedBinCount: 69,
    },
    allowedActions: ['CREATE_POOL', 'OPEN_POSITION'],
    expectedAddresses: {
      mintAddresses: [projectMint, wrappedSolMint],
      poolAddresses: [],
      positionAddresses: [],
    },
    progress: {
      stage: 'PRE_TRANSACTION',
      completedActions: [],
    },
    ...overrides,
  };
}

function blockerCodes(report: ReturnType<typeof validateCappedInitialLiquidityManifest>) {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet initial-liquidity manifest', () => {
  it('accepts the offline pre-transaction proxy plan and makes no execution claim', () => {
    const report = validateCappedInitialLiquidityManifest(manifest(), {
      requiredExpectedWalletAddress: wallet,
    });

    expect(report.status).toBe('VALID');
    expect(report.signaturesAreRecordOnly).toBe(true);
    expect(report.manifest?.allowedActions).toEqual(
      CAPPED_INITIAL_LIQUIDITY_MANIFEST_ALLOWED_ACTIONS,
    );
    expect(report.budget).toMatchObject({
      totalPlannedDebitLamports: 2_261_542_240n,
      projectedRemainingLamports: 2_738_457_760n,
      retainsMinimumReserve: true,
    });
    expect(report.blockers).toEqual([]);
  });

  it('rejects a Standard-pool claim, non-Devnet genesis, and wrong configured wallet binding', () => {
    const report = validateCappedInitialLiquidityManifest(manifest({
      poolKind: 'STANDARD' as never,
      devnetGenesisHash: 'wrong-genesis' as never,
      expectedWalletAddress: otherWallet,
    }), {
      requiredExpectedWalletAddress: wallet,
    });

    expect(report.status).toBe('INVALID');
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'POOL_KIND_STANDARD_FORBIDDEN',
      'DEVNET_GENESIS_MISMATCH',
      'EXPECTED_WALLET_MISMATCH',
    ]));
  });

  it('requires exactly CREATE_POOL then OPEN_POSITION and rejects cleanup or unknown actions', () => {
    const report = validateCappedInitialLiquidityManifest({
      ...manifest(),
      allowedActions: ['CREATE_POOL', 'OPEN_POSITION', 'WITHDRAW', 'REBALANCE', 'EXIT', 'SWEEP', 'MYSTERY'],
    });

    expect(report.status).toBe('INVALID');
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'FORBIDDEN_ACTION',
      'UNKNOWN_ACTION',
      'ACTION_LIST_INVALID',
    ]));
    expect(report.blockers.filter((blocker) => blocker.code === 'FORBIDDEN_ACTION')).toHaveLength(4);
  });

  it('rejects an external destination field rather than silently accepting a sweep recipient', () => {
    const report = validateCappedInitialLiquidityManifest({
      ...manifest(),
      externalDestinationAddress: otherWallet,
    });

    expect(report.status).toBe('INVALID');
    expect(blockerCodes(report)).toContain('EXTERNAL_DESTINATION_FORBIDDEN');
  });

  it('requires an exact 70-bin / 69-funded-bin Spot plan', () => {
    const report = validateCappedInitialLiquidityManifest(manifest({
      initialPositionPlan: {
        strategy: 'CURVE' as never,
        totalBinCount: 69 as never,
        fundedBinCount: 68 as never,
      },
    }));

    expect(report.status).toBe('INVALID');
    expect(blockerCodes(report)).toContain('PLAN_INVALID');
  });

  it('allows pool and position address assignment only as their named stages complete', () => {
    const premature = validateCappedInitialLiquidityManifest(manifest({
      expectedAddresses: {
        mintAddresses: [projectMint, wrappedSolMint],
        poolAddresses: [pool],
        positionAddresses: [position],
      },
    }));
    expect(premature.status).toBe('INVALID');
    expect(blockerCodes(premature)).toContain('STAGE_ADDRESS_ASSIGNMENT_INVALID');

    const poolCreated = validateCappedInitialLiquidityManifest(manifest({
      expectedAddresses: {
        mintAddresses: [projectMint, wrappedSolMint],
        poolAddresses: [pool],
        positionAddresses: [],
      },
      progress: {
        stage: 'POOL_CREATED',
        completedActions: ['CREATE_POOL'],
      },
      transactionSignatures: { createPool: createPoolSignature },
    }));
    expect(poolCreated.status).toBe('VALID');

    const completed = validateCappedInitialLiquidityManifest(manifest({
      expectedAddresses: {
        mintAddresses: [projectMint, wrappedSolMint],
        poolAddresses: [pool],
        positionAddresses: [position],
      },
      progress: {
        stage: 'POSITION_OPENED',
        completedActions: ['CREATE_POOL', 'OPEN_POSITION'],
      },
      transactionSignatures: {
        createPool: createPoolSignature,
        openPosition: openPositionSignature,
      },
    }));
    expect(completed.status).toBe('VALID');
  });

  it('rejects premature, malformed, and duplicate signature records', () => {
    const premature = validateCappedInitialLiquidityManifest(manifest({
      transactionSignatures: { createPool: createPoolSignature },
    }));
    expect(blockerCodes(premature)).toContain('SIGNATURE_STAGE_INVALID');

    const malformed = validateCappedInitialLiquidityManifest(manifest({
      expectedAddresses: {
        mintAddresses: [projectMint, wrappedSolMint],
        poolAddresses: [pool],
        positionAddresses: [],
      },
      progress: { stage: 'POOL_CREATED', completedActions: ['CREATE_POOL'] },
      transactionSignatures: { createPool: 'not-base58-!' },
    }));
    expect(blockerCodes(malformed)).toContain('SIGNATURE_INVALID');

    const duplicated = validateCappedInitialLiquidityManifest(manifest({
      expectedAddresses: {
        mintAddresses: [projectMint, wrappedSolMint],
        poolAddresses: [pool],
        positionAddresses: [position],
      },
      progress: {
        stage: 'POSITION_OPENED',
        completedActions: ['CREATE_POOL', 'OPEN_POSITION'],
      },
      transactionSignatures: {
        createPool: createPoolSignature,
        openPosition: createPoolSignature,
      },
    }));
    expect(blockerCodes(duplicated)).toContain('SIGNATURE_DUPLICATED');
  });

  it('uses bigint-only arithmetic and blocks a one-lamport cap/reserve breach', () => {
    const report = validateCappedInitialLiquidityManifest(manifest({
      budget: {
        walletBalanceLamports: 5_000_000_000n,
        maxSpendLamports: 2_500_000_000n,
        liquidityLamports: 2_200_000_000n,
        overheadLamports: 300_000_001n,
        minimumReserveLamports: 2_500_000_000n,
      },
    }));

    expect(report.status).toBe('INVALID');
    expect(report.budget?.totalPlannedDebitLamports).toBe(2_500_000_001n);
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'SPEND_CAP_EXCEEDED',
      'RESERVE_WOULD_BE_BREACHED',
    ]));

    const untypedNumber = validateCappedInitialLiquidityManifest({
      ...manifest(),
      budget: { ...manifest().budget, walletBalanceLamports: 5_000_000_000 },
    });
    expect(blockerCodes(untypedNumber)).toContain('LAMPORT_VALUE_NOT_BIGINT');
  });

  it('round-trips lossless decimal lamport strings through JSON', () => {
    const precise = manifest({
      budget: {
        walletBalanceLamports: 9_007_199_254_740_999n,
        maxSpendLamports: 4_000_000_000n,
        liquidityLamports: 2_000_000_000n,
        overheadLamports: 500_000_000n,
        minimumReserveLamports: 2_500_000_000n,
      },
    });
    const json = toCappedInitialLiquidityManifestJson(precise);
    expect(json.budget.walletBalanceLamports).toBe('9007199254740999');

    const parsed = deserializeCappedInitialLiquidityManifest(
      serializeCappedInitialLiquidityManifest(precise),
      { requiredExpectedWalletAddress: wallet },
    );
    expect(parsed.status).toBe('VALID');
    expect(parsed.manifest?.budget.walletBalanceLamports).toBe(9_007_199_254_740_999n);
  });

  it('fails closed for malformed JSON, numeric lamports, and non-canonical lamport strings', () => {
    const malformedJson = deserializeCappedInitialLiquidityManifest('{');
    expect(blockerCodes(malformedJson)).toContain('JSON_PARSE_FAILED');

    const numericLamports = {
      ...toCappedInitialLiquidityManifestJson(manifest()),
      budget: {
        ...toCappedInitialLiquidityManifestJson(manifest()).budget,
        walletBalanceLamports: 5_000_000_000,
      },
    };
    const numericResult = deserializeCappedInitialLiquidityManifest(JSON.stringify(numericLamports));
    expect(blockerCodes(numericResult)).toContain('LAMPORT_STRING_REQUIRED');

    const malformedLamports = {
      ...toCappedInitialLiquidityManifestJson(manifest()),
      budget: {
        ...toCappedInitialLiquidityManifestJson(manifest()).budget,
        walletBalanceLamports: '05000000000',
      },
    };
    const malformedResult = deserializeCappedInitialLiquidityManifest(JSON.stringify(malformedLamports));
    expect(blockerCodes(malformedResult)).toContain('MALFORMED_LAMPORT_STRING');
  });

  it('refuses to serialize an invalid manifest', () => {
    expect(() => serializeCappedInitialLiquidityManifest(manifest({
      allowedActions: ['CREATE_POOL'] as never,
    }))).toThrow(CappedInitialLiquidityManifestValidationError);
  });
});
