import {
  getAssociatedTokenAddressSync,
  NATIVE_MINT,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
  type CappedInitialLiquidityProxyRunBlueprint,
} from '../src/devnet/cappedInitialLiquidityProxyPlan.js';
import {
  CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS,
  CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH,
  buildCappedInitialLiquidityTestMintSetupPlan,
  deriveCappedInitialLiquidityTestMintAddress,
  deriveCappedInitialLiquidityTestMintSeed,
} from '../src/devnet/cappedInitialLiquidityTestMintPlan.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../src/devnet/cappedInitialLiquidityPolicy.js';

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

const projectWallet = address(1);
const runId = 'devnet-mint-setup-20260814-a';

function safetyInput(
  overrides: Partial<CappedDevnetInitialLiquidityPolicyInput> = {},
): CappedDevnetInitialLiquidityPolicyInput {
  return {
    expectedWalletAddress: projectWallet,
    actualWalletAddress: projectWallet,
    runId,
    isDevnet: true,
    actions: ['CREATE_POOL', 'OPEN_POSITION'],
    sweepRequested: false,
    state: {
      runIdIsFresh: true,
      hasExistingPoolForRun: false,
      hasExistingPositionForRun: false,
      hasPendingIntentForRun: false,
      hasUnexpectedWalletAssets: false,
    },
    budget: {
      walletBalanceLamports: 5_000_000_000n,
      maxSpendLamports: 2_400_000_000n,
      liquidityLamports: 2_000_000_000n,
      overheadLamports: 400_000_000n,
      minimumReserveLamports: 2_500_000_000n,
    },
    ...overrides,
  };
}

async function blueprint(): Promise<CappedInitialLiquidityProxyRunBlueprint> {
  const disposableTokenMint = await deriveCappedInitialLiquidityTestMintAddress(projectWallet, runId);
  const report = buildCappedInitialLiquidityProxyPlan({
    safetyReport: assessCappedDevnetInitialLiquiditySafety(safetyInput()),
    launch: {
      tokenAmount: 151_515.151515,
      solAmount: 2,
      tokenSupply: 1_000_000_000,
      tokenDecimals: 6,
      solPriceUsd: null,
      binStepBps: 50,
      baseFeeBps: 30,
      distributionShape: 'SPOT',
      totalBins: 69,
      buyerOrderSol: 0.1,
      maxBuyerImpactBps: 100,
      gasReserveSol: 0.05,
    },
    reviewedOpening: {
      intendedPriceSolPerToken: CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
      expectedActiveBinId: CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
    },
    proxy: {
      cluster: 'devnet',
      targetPoolType: 'CUSTOMIZABLE_PROXY',
      claimsProductionStandard: false,
      projectWalletAddress: projectWallet,
      disposableTokenLifecycle: 'CREATE_FRESH_IN_RUN',
      legs: [
        {
          role: 'DISPOSABLE_TEST_TOKEN',
          mint: disposableTokenMint,
          amountAtomic: 151_515_151_515n,
        },
        {
          role: 'WRAPPED_SOL',
          mint: NATIVE_MINT.toBase58(),
          amountAtomic: 2_000_000_000n,
        },
      ],
    },
    requestedActions: ['CREATE_POOL', 'OPEN_POSITION'],
    cleanupRequested: false,
    sweepRequested: false,
  });
  if (report.status !== 'READY' || report.blueprint === null) {
    throw new Error(`Test blueprint unexpectedly blocked: ${JSON.stringify(report.blockers)}`);
  }
  return report.blueprint;
}

function blockerCodes(report: Awaited<ReturnType<typeof buildCappedInitialLiquidityTestMintSetupPlan>>) {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet disposable test-mint setup plan', () => {
  it('derives a stable, distinct, fixed-length seed and SPL legacy mint address per fresh run', async () => {
    const seed = deriveCappedInitialLiquidityTestMintSeed(projectWallet, runId);
    const sameSeed = deriveCappedInitialLiquidityTestMintSeed(projectWallet, runId);
    const nextSeed = deriveCappedInitialLiquidityTestMintSeed(projectWallet, 'devnet-mint-setup-20260814-b');
    const mint = await deriveCappedInitialLiquidityTestMintAddress(projectWallet, runId);
    const sameMint = await deriveCappedInitialLiquidityTestMintAddress(projectWallet, runId);
    const nextMint = await deriveCappedInitialLiquidityTestMintAddress(
      projectWallet,
      'devnet-mint-setup-20260814-b',
    );

    expect(seed).toHaveLength(CAPPED_INITIAL_LIQUIDITY_TEST_MINT_SEED_MAX_LENGTH);
    expect(seed).toBe(sameSeed);
    expect(seed).not.toBe(nextSeed);
    expect(mint).toBe(sameMint);
    expect(mint).not.toBe(nextMint);
    expect(mint).not.toBe(NATIVE_MINT.toBase58());
    expect(() => deriveCappedInitialLiquidityTestMintSeed(projectWallet, 'current')).toThrow();
    expect(() => deriveCappedInitialLiquidityTestMintSeed('not-a-solana-public-key', runId)).toThrow();
  });

  it('creates an unsigned six-decimal exact-supply plan that mints only to the project ATA', async () => {
    const source = await blueprint();
    const report = await buildCappedInitialLiquidityTestMintSetupPlan(source);

    expect(report.status).toBe('READY');
    expect(report.executionAuthorization).toBe('NOT_GRANTED');
    expect(report.blockers).toEqual([]);
    const plan = report.plan;
    if (!plan) throw new Error('expected test-mint plan');
    const expectedAta = getAssociatedTokenAddressSync(
      new PublicKey(source.allowlistedAddresses.disposableTokenMint),
      new PublicKey(projectWallet),
      false,
      TOKEN_PROGRAM_ID,
    ).toBase58();
    expect(plan).toMatchObject({
      schemaVersion: 1,
      status: 'UNSIGNED_TEST_MINT_SETUP_PLAN',
      executionAuthorization: 'NOT_GRANTED',
      cluster: 'devnet',
      runId,
      projectWalletAddress: projectWallet,
      mint: {
        address: source.allowlistedAddresses.disposableTokenMint,
        derivation: 'CREATE_WITH_SEED',
        baseProjectWalletAddress: projectWallet,
        seedMaxLength: 32,
        tokenProgram: 'SPL_LEGACY',
        tokenProgramId: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID,
        decimals: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_DECIMALS,
        supplyAtomic: 151_515_151_515n,
        mintAuthority: 'PROJECT_WALLET',
        freezeAuthority: null,
        runnerMustVerifyAddressIsUnallocated: true,
      },
      projectTokenAta: {
        address: expectedAta,
        owner: projectWallet,
        mint: source.allowlistedAddresses.disposableTokenMint,
        tokenProgramId: CAPPED_INITIAL_LIQUIDITY_TEST_MINT_PROGRAM_ID,
        derivation: 'ASSOCIATED_TOKEN_ACCOUNT',
      },
      initialMintDestination: {
        kind: 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
        address: expectedAta,
        owner: projectWallet,
        externalDestinationAllowed: false,
      },
      cleanup: {
        requested: false,
        executionAuthorization: 'NOT_GRANTED',
      },
    });
    expect(plan.allowedSetupActions).toEqual([
      'CREATE_MINT_ACCOUNT_WITH_SEED',
      'INITIALIZE_SPL_LEGACY_MINT',
      'CREATE_PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
      'MINT_EXACT_SUPPLY_TO_PROJECT_ATA',
    ]);
    expect(plan.manifestSetupRecord.mint.supplyAtomic).toBe('151515151515');
    expect(plan.manifestSetupRecord.initialMintDestination.address).toBe(expectedAta);
    expect(() => JSON.stringify(plan.manifestSetupRecord)).not.toThrow();
  });

  it('rejects any non-customizable, non-2-SOL, or non-70/69-Spot blueprint', async () => {
    const source = await blueprint();
    const unsafeBlueprint = {
      ...source,
      pool: {
        ...source.pool,
        type: 'STANDARD',
        targetPoolType: 'STANDARD',
      },
      liquidity: {
        ...source.liquidity,
        wrappedSolLamports: 1_999_999_999n,
      },
      position: {
        ...source.position,
        fundedBinCount: 68,
        distributionShape: 'CURVE',
      },
    } as unknown as CappedInitialLiquidityProxyRunBlueprint;
    const report = await buildCappedInitialLiquidityTestMintSetupPlan(unsafeBlueprint);

    expect(report.status).toBe('BLOCKED');
    expect(report.plan).toBeNull();
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'BLUEPRINT_POOL_NOT_CUSTOMIZABLE_PROXY',
      'WRAPPED_SOL_LIQUIDITY_INVALID',
      'POSITION_SHAPE_INVALID',
    ]));
  });

  it('rejects an invalid wallet or the permanently forbidden current run ID', async () => {
    const source = await blueprint();
    const invalidWallet = await buildCappedInitialLiquidityTestMintSetupPlan({
      ...source,
      allowlistedAddresses: {
        ...source.allowlistedAddresses,
        projectWalletAddress: 'not-a-solana-public-key',
      },
    });
    const currentRun = await buildCappedInitialLiquidityTestMintSetupPlan({
      ...source,
      runId: 'current',
    });

    expect(blockerCodes(invalidWallet)).toContain('PROJECT_WALLET_INVALID');
    expect(blockerCodes(currentRun)).toContain('RUN_ID_CURRENT_FORBIDDEN');
  });

  it('rejects wrapped SOL as the disposable mint and arbitrary non-derived mint addresses', async () => {
    const source = await blueprint();
    const nativeMint = await buildCappedInitialLiquidityTestMintSetupPlan({
      ...source,
      allowlistedAddresses: {
        ...source.allowlistedAddresses,
        disposableTokenMint: NATIVE_MINT.toBase58(),
      },
    });
    const arbitraryMint = await buildCappedInitialLiquidityTestMintSetupPlan({
      ...source,
      allowlistedAddresses: {
        ...source.allowlistedAddresses,
        disposableTokenMint: address(7),
      },
    });

    expect(blockerCodes(nativeMint)).toContain('DISPOSABLE_MINT_NATIVE_FORBIDDEN');
    expect(blockerCodes(arbitraryMint)).toContain('DISPOSABLE_MINT_DERIVATION_MISMATCH');
  });

  it('rejects external destinations and any cleanup request attached by an untyped caller', async () => {
    const source = await blueprint();
    const unsafe = {
      ...source,
      externalDestinationAddress: address(9),
      cleanupRequested: true,
    } as unknown as CappedInitialLiquidityProxyRunBlueprint;
    const report = await buildCappedInitialLiquidityTestMintSetupPlan(unsafe);

    expect(report.status).toBe('BLOCKED');
    expect(blockerCodes(report)).toEqual(expect.arrayContaining([
      'EXTERNAL_DESTINATION_FORBIDDEN',
      'CLEANUP_REQUEST_FORBIDDEN',
    ]));
  });

  it('rejects wrong token decimals or a supply that does not exactly match the reviewed 6-decimal amount', async () => {
    const source = await blueprint();
    const wrongDecimals = await buildCappedInitialLiquidityTestMintSetupPlan({
      ...source,
      launchPlan: {
        ...source.launchPlan,
        pool: {
          ...source.launchPlan.pool,
          tokenDecimals: 9,
        },
      },
    });
    const wrongSupply = await buildCappedInitialLiquidityTestMintSetupPlan({
      ...source,
      liquidity: {
        ...source.liquidity,
        disposableTokenAtomicAmount: 151_515_151_516n,
      },
    });
    const pairedSupplyTamper = await buildCappedInitialLiquidityTestMintSetupPlan({
      ...source,
      liquidity: {
        ...source.liquidity,
        disposableTokenAtomicAmount: 10_000_000_000_000n,
      },
      launchPlan: {
        ...source.launchPlan,
        deposit: {
          ...source.launchPlan.deposit,
          tokenAmount: 10_000_000,
        },
      },
    });

    expect(blockerCodes(wrongDecimals)).toContain('TOKEN_DECIMALS_INVALID');
    expect(blockerCodes(wrongSupply)).toContain('TOKEN_SUPPLY_MISMATCH');
    expect(blockerCodes(pairedSupplyTamper)).toContain('TOKEN_SUPPLY_MISMATCH');
  });
});
