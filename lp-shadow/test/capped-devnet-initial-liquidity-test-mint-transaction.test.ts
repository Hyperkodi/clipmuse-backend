import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  decodeInitializeMintInstruction,
  decodeMintToInstruction,
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import {
  PublicKey,
  SystemInstruction,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
} from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
  type CappedInitialLiquidityProxyRunBlueprint,
} from '../src/devnet/cappedInitialLiquidityProxyPlan.js';
import {
  buildCappedInitialLiquidityTestMintSetupPlan,
  deriveCappedInitialLiquidityTestMintAddress,
  type CappedInitialLiquidityTestMintSetupPlan,
} from '../src/devnet/cappedInitialLiquidityTestMintPlan.js';
import {
  buildCappedInitialLiquidityTestMintTransaction,
} from '../src/devnet/cappedInitialLiquidityTestMintTransaction.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../src/devnet/cappedInitialLiquidityPolicy.js';
import { NATIVE_MINT } from '@solana/spl-token';

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

const projectWallet = address(1);
const runId = 'devnet-stage-zero-20260814-a';
const recentBlockhash = address(8);
const mintRentExemptLamports = 1_461_600n;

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
  const plan = buildCappedInitialLiquidityProxyPlan({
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
          amountAtomic: CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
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
  if (plan.status !== 'READY' || plan.blueprint === null) {
    throw new Error(`test proxy blueprint unexpectedly blocked: ${JSON.stringify(plan.blockers)}`);
  }
  return plan.blueprint;
}

async function testMintPlan(): Promise<CappedInitialLiquidityTestMintSetupPlan> {
  const source = await blueprint();
  const result = await buildCappedInitialLiquidityTestMintSetupPlan(source);
  if (result.status !== 'READY' || result.plan === null) {
    throw new Error(`test mint setup unexpectedly blocked: ${JSON.stringify(result.blockers)}`);
  }
  return result.plan;
}

function blockerCodes(
  report: Awaited<ReturnType<typeof buildCappedInitialLiquidityTestMintTransaction>>,
) {
  return report.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet Stage 0 unsigned test-mint transaction', () => {
  it('constructs exactly the four reviewed legacy instructions without a signature or send capability', async () => {
    const plan = await testMintPlan();
    const result = await buildCappedInitialLiquidityTestMintTransaction({
      plan,
      payerAddress: projectWallet,
      recentBlockhash,
      mintRentExemptLamports,
    });

    expect(result).toMatchObject({
      status: 'READY',
      executionAuthorization: 'NOT_GRANTED',
      transactionKind: 'LEGACY_UNSIGNED_STAGE_0_TEST_MINT',
      blockers: [],
      requiredSignerAddress: projectWallet,
    });
    expect(result.actions).toEqual([
      'CREATE_MINT_ACCOUNT_WITH_SEED',
      'INITIALIZE_SPL_LEGACY_MINT',
      'CREATE_PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
      'MINT_EXACT_SUPPLY_TO_PROJECT_ATA',
    ]);
    const transaction = result.transaction;
    if (!transaction) throw new Error('expected unsigned transaction');
    expect(transaction.feePayer?.toBase58()).toBe(projectWallet);
    expect(transaction.recentBlockhash).toBe(recentBlockhash);
    expect(transaction.signatures).toEqual([]);
    expect(transaction.signature).toBeNull();
    expect(transaction.instructions).toHaveLength(4);
    expect(transaction.compileMessage().header.numRequiredSignatures).toBe(1);
    expect(transaction.compileMessage().accountKeys[0]?.toBase58()).toBe(projectWallet);

    const [createMint, initializeMint, createAta, mintExactSupply] = transaction.instructions;
    if (!createMint || !initializeMint || !createAta || !mintExactSupply) {
      throw new Error('expected exactly four transaction instructions');
    }
    expect(createMint.programId).toEqual(SystemProgram.programId);
    const decodedCreate = SystemInstruction.decodeCreateWithSeed(createMint);
    expect(decodedCreate).toMatchObject({
      fromPubkey: new PublicKey(projectWallet),
      newAccountPubkey: new PublicKey(plan.mint.address),
      basePubkey: new PublicKey(projectWallet),
      seed: plan.mint.seed,
      lamports: Number(mintRentExemptLamports),
      space: MINT_SIZE,
      programId: TOKEN_PROGRAM_ID,
    });
    expect(createMint.keys.map((key) => ({
      address: key.pubkey.toBase58(),
      signer: key.isSigner,
      writable: key.isWritable,
    }))).toEqual([
      { address: projectWallet, signer: true, writable: true },
      { address: plan.mint.address, signer: false, writable: true },
    ]);

    expect(initializeMint.programId).toEqual(TOKEN_PROGRAM_ID);
    const decodedInitialize = decodeInitializeMintInstruction(initializeMint, TOKEN_PROGRAM_ID);
    expect(decodedInitialize.keys.mint.pubkey.toBase58()).toBe(plan.mint.address);
    expect(decodedInitialize.keys.mint.isWritable).toBe(true);
    expect(decodedInitialize.keys.rent.pubkey).toEqual(SYSVAR_RENT_PUBKEY);
    expect(decodedInitialize.data).toMatchObject({
      decimals: 6,
      mintAuthority: new PublicKey(projectWallet),
      freezeAuthority: null,
    });

    expect(createAta.programId).toEqual(ASSOCIATED_TOKEN_PROGRAM_ID);
    expect([...createAta.data]).toEqual([1]);
    expect(createAta.keys.map((key) => ({
      address: key.pubkey.toBase58(),
      signer: key.isSigner,
      writable: key.isWritable,
    }))).toEqual([
      { address: projectWallet, signer: true, writable: true },
      { address: plan.projectTokenAta.address, signer: false, writable: true },
      { address: projectWallet, signer: false, writable: false },
      { address: plan.mint.address, signer: false, writable: false },
      { address: SystemProgram.programId.toBase58(), signer: false, writable: false },
      { address: TOKEN_PROGRAM_ID.toBase58(), signer: false, writable: false },
    ]);

    expect(mintExactSupply.programId).toEqual(TOKEN_PROGRAM_ID);
    const decodedMint = decodeMintToInstruction(mintExactSupply, TOKEN_PROGRAM_ID);
    expect(decodedMint.keys.mint.pubkey.toBase58()).toBe(plan.mint.address);
    expect(decodedMint.keys.destination.pubkey.toBase58()).toBe(plan.projectTokenAta.address);
    expect(decodedMint.keys.authority.pubkey.toBase58()).toBe(projectWallet);
    expect(decodedMint.keys.authority.isSigner).toBe(true);
    expect(decodedMint.keys.multiSigners).toEqual([]);
    expect(decodedMint.data.amount).toBe(CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT);
  });

  it('rejects a payer that does not exactly match the project wallet', async () => {
    const result = await buildCappedInitialLiquidityTestMintTransaction({
      plan: await testMintPlan(),
      payerAddress: address(2),
      recentBlockhash,
      mintRentExemptLamports,
    });

    expect(result.status).toBe('BLOCKED');
    expect(result.transaction).toBeNull();
    expect(blockerCodes(result)).toContain('PAYER_PROJECT_WALLET_MISMATCH');
  });

  it('rejects a non-bigint, non-positive, or unsafe rent amount before construction', async () => {
    const plan = await testMintPlan();
    const zero = await buildCappedInitialLiquidityTestMintTransaction({
      plan,
      payerAddress: projectWallet,
      recentBlockhash,
      mintRentExemptLamports: 0n,
    });
    const number = await buildCappedInitialLiquidityTestMintTransaction({
      plan,
      payerAddress: projectWallet,
      recentBlockhash,
      mintRentExemptLamports: 1_461_600 as unknown as bigint,
    });
    const unsafe = await buildCappedInitialLiquidityTestMintTransaction({
      plan,
      payerAddress: projectWallet,
      recentBlockhash,
      mintRentExemptLamports: BigInt(Number.MAX_SAFE_INTEGER) + 1n,
    });

    expect(blockerCodes(zero)).toContain('MINT_RENT_LAMPORTS_INVALID');
    expect(blockerCodes(number)).toContain('MINT_RENT_LAMPORTS_INVALID');
    expect(blockerCodes(unsafe)).toContain('MINT_RENT_LAMPORTS_INVALID');
  });

  it('rejects malformed or non-canonical recent blockhash input', async () => {
    const result = await buildCappedInitialLiquidityTestMintTransaction({
      plan: await testMintPlan(),
      payerAddress: projectWallet,
      recentBlockhash: 'not-a-solana-blockhash',
      mintRentExemptLamports,
    });

    expect(result.status).toBe('BLOCKED');
    expect(blockerCodes(result)).toContain('RECENT_BLOCKHASH_INVALID');
  });

  it('rejects a plan whose mint derivation, ATA, destination, or exact supply has been altered', async () => {
    const plan = await testMintPlan();
    const tampered = {
      ...plan,
      mint: {
        ...plan.mint,
        address: address(7),
        supplyAtomic: CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT + 1n,
      },
      projectTokenAta: {
        ...plan.projectTokenAta,
        mint: address(7),
      },
      initialMintDestination: {
        ...plan.initialMintDestination,
        address: address(9),
      },
    } as CappedInitialLiquidityTestMintSetupPlan;
    const result = await buildCappedInitialLiquidityTestMintTransaction({
      plan: tampered,
      payerAddress: projectWallet,
      recentBlockhash,
      mintRentExemptLamports,
    });

    expect(result.status).toBe('BLOCKED');
    expect(blockerCodes(result)).toEqual(expect.arrayContaining([
      'PLAN_MINT_CONFIGURATION_INVALID',
      'PLAN_DESTINATION_INVALID',
      'PLAN_MANIFEST_RECORD_INVALID',
    ]));
  });

  it('rejects direct cleanup and external destination requests from an untyped caller', async () => {
    const plan = {
      ...(await testMintPlan()),
      cleanupRequested: true,
      externalDestinationAddress: address(9),
    } as unknown as CappedInitialLiquidityTestMintSetupPlan;
    const result = await buildCappedInitialLiquidityTestMintTransaction({
      plan,
      payerAddress: projectWallet,
      recentBlockhash,
      mintRentExemptLamports,
    });

    expect(result.status).toBe('BLOCKED');
    expect(blockerCodes(result)).toContain('UNSAFE_DIRECT_REQUEST_FORBIDDEN');
  });
});
