import { readFile } from 'node:fs/promises';
import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
} from '../src/devnet/cappedInitialLiquidityProxyPlan.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
} from '../src/devnet/cappedInitialLiquidityStage0Review.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_RPC_CALLS,
  collectCappedInitialLiquidityStage0ReadOnlyFacts,
  type CappedInitialLiquidityStage0ReadOnlyFactsRpc,
} from '../src/devnet/cappedInitialLiquidityStage0ReadOnlyFacts.js';
import {
  buildCappedInitialLiquidityTestMintSetupPlan,
  deriveCappedInitialLiquidityTestMintAddress,
  type CappedInitialLiquidityTestMintSetupPlan,
} from '../src/devnet/cappedInitialLiquidityTestMintPlan.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../src/devnet/cappedInitialLiquidityPolicy.js';

const address = (byte: number) =>
  new PublicKey(Uint8Array.from({ length: 32 }, () => byte)).toBase58();

const projectWallet = address(81);
const runId = 'devnet-stage0-read-only-facts-20260815-a';
const recentBlockhash = address(82);

function safetyInput(): CappedDevnetInitialLiquidityPolicyInput {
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
  };
}

async function setupPlan(): Promise<CappedInitialLiquidityTestMintSetupPlan> {
  const disposableTokenMint = await deriveCappedInitialLiquidityTestMintAddress(projectWallet, runId);
  const blueprint = buildCappedInitialLiquidityProxyPlan({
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
  if (blueprint.blueprint === null) throw new Error('expected ready proxy blueprint');
  const setup = await buildCappedInitialLiquidityTestMintSetupPlan(blueprint.blueprint);
  if (setup.plan === null) throw new Error('expected ready test-mint plan');
  return setup.plan;
}

function request(plan: CappedInitialLiquidityTestMintSetupPlan) {
  return {
    plan,
    signerPublicAddress: projectWallet,
    run: { runId, isFresh: true, isClean: true },
  };
}

function fakeRpc(
  calls: string[],
  overrides: Partial<CappedInitialLiquidityStage0ReadOnlyFactsRpc> = {},
): CappedInitialLiquidityStage0ReadOnlyFactsRpc {
  return {
    getGenesisHash: async () => {
      calls.push('getGenesisHash');
      return CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH;
    },
    getBalanceLamports: async () => {
      calls.push('getBalanceLamports');
      return 5_000_000_000n;
    },
    getAccountAllocation: async () => {
      calls.push('getAccountAllocation');
      return 'UNALLOCATED';
    },
    getLatestBlockhash: async () => {
      calls.push('getLatestBlockhash');
      return { value: recentBlockhash, isRecent: true };
    },
    getRentExemptLamports: async (kind) => {
      calls.push(`getRentExemptLamports:${kind}`);
      return kind === 'SPL_LEGACY_MINT' ? 1_461_600n : 2_039_280n;
    },
    getFeeLamportsForMessage: async (message) => {
      calls.push(`getFeeLamportsForMessage:${message.length}`);
      return 5_000n;
    },
    ...overrides,
  };
}

describe('capped Devnet Stage 0 read-only facts boundary', () => {
  it('maps the complete narrow public-read surface into exact review facts', async () => {
    const plan = await setupPlan();
    const calls: string[] = [];
    const result = await collectCappedInitialLiquidityStage0ReadOnlyFacts(
      fakeRpc(calls),
      request(plan),
    );

    expect(CAPPED_INITIAL_LIQUIDITY_STAGE0_READ_ONLY_RPC_CALLS).toEqual([
      'getGenesisHash',
      'getBalanceLamports',
      'getAccountAllocation',
      'getLatestBlockhash',
      'getRentExemptLamports',
      'getFeeLamportsForMessage',
    ]);
    expect(result.status, JSON.stringify(result.blockers)).toBe('READY');
    expect(result.executionAuthorization).toBe('NOT_GRANTED');
    expect(result.review?.status).toBe('READY_FOR_HUMAN_REVIEW');
    expect(result.observed).toEqual({
      genesisHash: CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
      signerPublicAddress: projectWallet,
      run: { runId, isFresh: true, isClean: true },
      mint: { address: plan.mint.address, isUnallocated: true },
      projectTokenAta: { address: plan.projectTokenAta.address, isUnallocated: true },
      walletBalanceLamports: 5_000_000_000n,
      quote: {
        mintAccountRentLamports: 1_461_600n,
        projectTokenAtaRentLamports: 2_039_280n,
        feeLamports: 5_000n,
        blockhash: recentBlockhash,
      },
      recentBlockhash: { value: recentBlockhash, isRecent: true },
    });
    expect(Object.isFrozen(result.observed)).toBe(true);
    expect(calls).toContain('getGenesisHash');
    expect(calls).toContain('getBalanceLamports');
    expect(calls.filter((call) => call === 'getAccountAllocation')).toHaveLength(2);
    expect(calls).toContain('getLatestBlockhash');
    expect(calls).toContain('getRentExemptLamports:SPL_LEGACY_MINT');
    expect(calls).toContain('getRentExemptLamports:SPL_LEGACY_TOKEN_ACCOUNT');
    expect(calls.some((call) => call.startsWith('getFeeLamportsForMessage:'))).toBe(true);
  });

  it('does not touch the adapter when durable run facts are not fresh', async () => {
    const plan = await setupPlan();
    const calls: string[] = [];
    const result = await collectCappedInitialLiquidityStage0ReadOnlyFacts(fakeRpc(calls), {
      ...request(plan),
      run: { runId, isFresh: false, isClean: true },
    });

    expect(result.status).toBe('BLOCKED');
    expect(result.observed).toBeNull();
    expect(result.review).toBeNull();
    expect(result.blockers.map((blocker) => blocker.code)).toContain('RUN_NOT_FRESH');
    expect(calls).toEqual([]);
  });

  it('fails closed when the node cannot quote the exact unsigned message', async () => {
    const plan = await setupPlan();
    const calls: string[] = [];
    const result = await collectCappedInitialLiquidityStage0ReadOnlyFacts(
      fakeRpc(calls, { getFeeLamportsForMessage: async () => null }),
      request(plan),
    );

    expect(result.status).toBe('BLOCKED');
    expect(result.observed).toBeNull();
    expect(result.review).toBeNull();
    expect(result.blockers.map((blocker) => blocker.code)).toContain('FEE_QUOTE_UNAVAILABLE');
  });

  it('does not surface facts as ready when the deterministic mint is allocated', async () => {
    const plan = await setupPlan();
    const calls: string[] = [];
    const result = await collectCappedInitialLiquidityStage0ReadOnlyFacts(
      fakeRpc(calls, { getAccountAllocation: async () => 'ALLOCATED' }),
      request(plan),
    );

    expect(result.status).toBe('BLOCKED');
    expect(result.observed).toBeNull();
    expect(result.review).toBeNull();
    expect(result.blockers).toEqual([
      expect.objectContaining({ code: 'REVIEW_BLOCKED' }),
    ]);
    expect(result.blockers[0]?.message).toContain('MINT_ALREADY_ALLOCATED');
  });

  it('contains no real RPC client, signer, or chain-write dependency', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0ReadOnlyFacts.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/from\s+['"]@solana\/web3\.js['"]/);
    expect(source).not.toMatch(/import\s+(?:type\s+)?\{[^}]*\bConnection\b/);
    expect(source).not.toMatch(/\b(?:sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
    expect(source).not.toMatch(/\b(?:Keypair|signTransaction|createPrismaCustodySigner|ExecutionPipeline)\b/);
    expect(source).not.toMatch(/from\s+['"](?:.*\/custody\/|.*\/execution\/|.*\/rpc\.js)/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
  });
});
