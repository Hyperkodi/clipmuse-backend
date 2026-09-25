import { describe, expect, it } from 'vitest';
import {
  deserializeCappedInitialLiquidityStage0ReviewedCandidateInput,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidatePayload.js';
import type { CappedInitialLiquidityStage0ApprovalPreparationInput } from '../src/devnet/cappedInitialLiquidityStage0ApprovalPreparation.js';
import type { CappedInitialLiquidityStage0ObservedFacts, CappedInitialLiquidityStage0ReviewReport } from '../src/devnet/cappedInitialLiquidityStage0Review.js';
import type { CappedInitialLiquidityTestMintSetupPlan } from '../src/devnet/cappedInitialLiquidityTestMintPlan.js';

// This is the actual persisted Stage-0 plan shape, including the legitimate
// nested null that every SPL-legacy disposable mint carries. It guards against
// treating JSON null as the codec's failure sentinel.
function realPlanWithNullAndBigint(): CappedInitialLiquidityTestMintSetupPlan {
  return {
    schemaVersion: 1,
    status: 'UNSIGNED_TEST_MINT_SETUP_PLAN',
    executionAuthorization: 'NOT_GRANTED',
    cluster: 'devnet',
    runId: 'candidate-null-regression',
    projectWalletAddress: '11111111111111111111111111111111',
    mint: {
      address: '11111111111111111111111111111111',
      derivation: 'CREATE_WITH_SEED',
      baseProjectWalletAddress: '11111111111111111111111111111111',
      seed: 'lpbot-dv1-null-regression',
      seedMaxLength: 32,
      tokenProgram: 'SPL_LEGACY',
      tokenProgramId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      decimals: 6,
      supplyAtomic: 1_000_000_000n,
      mintAuthority: 'PROJECT_WALLET',
      freezeAuthority: null,
      runnerMustVerifyAddressIsUnallocated: true,
    },
    projectTokenAta: {
      address: '11111111111111111111111111111111',
      owner: '11111111111111111111111111111111',
      mint: '11111111111111111111111111111111',
      tokenProgramId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      derivation: 'ASSOCIATED_TOKEN_ACCOUNT',
    },
    initialMintDestination: {
      kind: 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
      address: '11111111111111111111111111111111',
      owner: '11111111111111111111111111111111',
      externalDestinationAllowed: false,
    },
    allowedSetupActions: [
      'CREATE_MINT_ACCOUNT_WITH_SEED',
      'INITIALIZE_SPL_LEGACY_MINT',
      'CREATE_PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
      'MINT_EXACT_SUPPLY_TO_PROJECT_ATA',
    ],
    cleanup: { requested: false, executionAuthorization: 'NOT_GRANTED' },
    manifestSetupRecord: {
      schemaVersion: 1,
      kind: 'CAPPED_DEVNET_DISPOSABLE_TEST_MINT_SETUP',
      executionAuthorization: 'NOT_GRANTED',
      cluster: 'devnet',
      runId: 'candidate-null-regression',
      projectWalletAddress: '11111111111111111111111111111111',
      splTokenProgram: {
        family: 'SPL_LEGACY',
        programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
      },
      mint: {
        address: '11111111111111111111111111111111',
        derivation: 'CREATE_WITH_SEED',
        baseProjectWalletAddress: '11111111111111111111111111111111',
        seed: 'lpbot-dv1-null-regression',
        seedMaxLength: 32,
        decimals: 6,
        supplyAtomic: '1000000000',
        runnerMustVerifyAddressIsUnallocated: true,
      },
      projectTokenAta: {
        address: '11111111111111111111111111111111',
        owner: '11111111111111111111111111111111',
        mint: '11111111111111111111111111111111',
        tokenProgramId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
        derivation: 'ASSOCIATED_TOKEN_ACCOUNT',
      },
      initialMintDestination: {
        kind: 'PROJECT_ASSOCIATED_TOKEN_ACCOUNT',
        address: '11111111111111111111111111111111',
        owner: '11111111111111111111111111111111',
        externalDestinationAllowed: false,
      },
      cleanup: { requested: false, executionAuthorization: 'NOT_GRANTED' },
    },
  };
}

function reviewedInput(): CappedInitialLiquidityStage0ApprovalPreparationInput {
  const observed: CappedInitialLiquidityStage0ObservedFacts = {
    genesisHash: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1',
    signerPublicAddress: '11111111111111111111111111111111',
    run: { runId: 'candidate-null-regression', isFresh: true, isClean: true },
    mint: { address: '11111111111111111111111111111111', isUnallocated: true },
    projectTokenAta: { address: '11111111111111111111111111111111', isUnallocated: true },
    walletBalanceLamports: 5_000_000_000n,
    quote: {
      mintAccountRentLamports: 1_461_600n,
      projectTokenAtaRentLamports: 2_039_280n,
      feeLamports: 5_000n,
      blockhash: '11111111111111111111111111111111',
    },
    recentBlockhash: { value: '11111111111111111111111111111111', isRecent: true },
  };
  const priorReview: CappedInitialLiquidityStage0ReviewReport = {
    status: 'READY_FOR_HUMAN_REVIEW',
    executionAuthorization: 'NOT_GRANTED',
    reviewDigest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
    budget: {
      stage0DebitLamports: 3_505_880n,
      futureLiquidityLamports: 2_000_000_000n,
      overallProjectedDebitLamports: 2_003_505_880n,
      walletBalanceLamports: 5_000_000_000n,
      projectedRemainingLamports: 2_996_494_120n,
    },
    blockers: [],
  };
  return { plan: realPlanWithNullAndBigint(), observed, priorReview };
}

describe('Stage 0 reviewed-candidate payload null regression', () => {
  it('round-trips a real plan null and bigint rather than confusing null with codec rejection', () => {
    const input = reviewedInput();
    const serialized = serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);

    expect(serialized).not.toBeNull();
    expect(serialized).toContain('"freezeAuthority":null');
    expect(serialized).toContain('"$stage0CandidateBigInt":"1000000000"');
    expect(deserializeCappedInitialLiquidityStage0ReviewedCandidateInput(serialized ?? '')).toEqual(input);
  });
});
