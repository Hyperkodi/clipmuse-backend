import { NATIVE_MINT } from '@solana/spl-token';
import { readFile } from 'node:fs/promises';
import * as web3 from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
} from '../src/devnet/cappedInitialLiquidityProxyPlan.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
  reviewCappedInitialLiquidityStage0,
  type CappedInitialLiquidityStage0ObservedFacts,
  type CappedInitialLiquidityStage0ReviewReport,
} from '../src/devnet/cappedInitialLiquidityStage0Review.js';
import {
  buildCappedInitialLiquidityStage0ReviewedTransaction,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedTransaction.js';
import * as signOnlyModule from '../src/devnet/cappedInitialLiquidityStage0SignOnly.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_SIGNING_DOMAIN,
  digestCappedInitialLiquidityStage0Message,
  signCappedInitialLiquidityStage0,
  type CappedInitialLiquidityStage0MessageSigner,
  type CappedInitialLiquidityStage0MessageSigningRequest,
  type CappedInitialLiquidityStage0SignOnlyApproval,
  type CappedInitialLiquidityStage0SignOnlyInput,
} from '../src/devnet/cappedInitialLiquidityStage0SignOnly.js';
import {
  buildCappedInitialLiquidityTestMintSetupPlan,
  deriveCappedInitialLiquidityTestMintAddress,
  type CappedInitialLiquidityTestMintSetupPlan,
} from '../src/devnet/cappedInitialLiquidityTestMintPlan.js';
import {
  assessCappedDevnetInitialLiquiditySafety,
  type CappedDevnetInitialLiquidityPolicyInput,
} from '../src/devnet/cappedInitialLiquidityPolicy.js';

const runId = 'devnet-stage0-signonly-20260814-a';
const recentBlockhash = new web3.PublicKey(Uint8Array.from({ length: 32 }, () => 22)).toBase58();
const differentRecentBlockhash = new web3.PublicKey(Uint8Array.from({ length: 32 }, () => 23)).toBase58();

type Fixture = {
  keypair: web3.Keypair;
  input: CappedInitialLiquidityStage0SignOnlyInput;
};

function safetyInput(projectWallet: string): CappedDevnetInitialLiquidityPolicyInput {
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

async function setupPlan(projectWallet: string): Promise<CappedInitialLiquidityTestMintSetupPlan> {
  const disposableTokenMint = await deriveCappedInitialLiquidityTestMintAddress(projectWallet, runId);
  const blueprintReport = buildCappedInitialLiquidityProxyPlan({
    safetyReport: assessCappedDevnetInitialLiquiditySafety(safetyInput(projectWallet)),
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
  if (blueprintReport.blueprint === null) throw new Error('expected ready proxy blueprint');
  const planReport = await buildCappedInitialLiquidityTestMintSetupPlan(blueprintReport.blueprint);
  if (planReport.plan === null) throw new Error('expected ready test-mint setup plan');
  return planReport.plan;
}

function observed(
  projectWallet: string,
  plan: CappedInitialLiquidityTestMintSetupPlan,
): CappedInitialLiquidityStage0ObservedFacts {
  return {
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
  };
}

function signatureForMessage(keypair: web3.Keypair, message: Uint8Array): Uint8Array {
  const transaction = web3.Transaction.populate(web3.Message.from(message));
  transaction.partialSign(keypair);
  if (transaction.signature === null) throw new Error('expected in-memory Keypair signature');
  return Uint8Array.from(transaction.signature);
}

function signatureForDifferentValidMessage(keypair: web3.Keypair, message: Uint8Array): Uint8Array {
  const changedMessage = web3.Message.from(message);
  changedMessage.recentBlockhash = differentRecentBlockhash;
  const transaction = web3.Transaction.populate(changedMessage);
  transaction.partialSign(keypair);
  if (transaction.signature === null) throw new Error('expected altered in-memory Keypair signature');
  return Uint8Array.from(transaction.signature);
}

function inMemorySigner(keypair: web3.Keypair): CappedInitialLiquidityStage0MessageSigner {
  return {
    publicKey: keypair.publicKey.toBase58(),
    async signMessage(request) {
      return signatureForMessage(keypair, request.message);
    },
  };
}

async function fixture(): Promise<Fixture> {
  // Test-only ephemeral signer: it exists only in memory and is never persisted or injected into source code.
  const keypair = web3.Keypair.generate();
  const projectWallet = keypair.publicKey.toBase58();
  const plan = await setupPlan(projectWallet);
  const facts = observed(projectWallet, plan);
  const priorReview = await reviewCappedInitialLiquidityStage0({ plan, observed: facts });
  if (priorReview.status !== 'READY_FOR_HUMAN_REVIEW') throw new Error('expected ready review');
  const reviewed = await buildCappedInitialLiquidityStage0ReviewedTransaction({
    plan,
    observed: facts,
    priorReview,
  });
  if (reviewed.transaction === null) throw new Error('expected reviewed transaction');
  const approval: CappedInitialLiquidityStage0SignOnlyApproval = {
    schemaVersion: 1,
    kind: 'CAPPED_DEVNET_STAGE0_SIGN_ONLY_APPROVAL',
    approvalId: 'stage0-approval-20260814-a',
    authorization: 'SIGN_ONLY',
    approved: true,
    stage: 'TEST_MINT_SETUP',
    runId,
    projectWalletAddress: projectWallet,
    reviewDigest: priorReview.reviewDigest,
    messageSha256: digestCappedInitialLiquidityStage0Message(reviewed.transaction.serializeMessage()),
    maxStage0DebitLamports: priorReview.budget.stage0DebitLamports,
    expiresAtUnixMs: 2_000n,
  };
  return {
    keypair,
    input: {
      plan,
      observed: facts,
      priorReview,
      approval,
      signer: inMemorySigner(keypair),
      nowUnixMs: 1_000n,
    },
  };
}

function blockerCodes(result: Awaited<ReturnType<typeof signCappedInitialLiquidityStage0>>) {
  return result.blockers.map((blocker) => blocker.code);
}

describe('capped Devnet Stage 0 sign-only seam', () => {
  it('signs only the exact reviewed message with an in-memory Keypair fake and never exposes a submission interface', async () => {
    const prepared = await fixture();
    const requests: CappedInitialLiquidityStage0MessageSigningRequest[] = [];
    const signer: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage(request) {
        requests.push({ ...request, message: Uint8Array.from(request.message) });
        const signature = signatureForMessage(prepared.keypair, request.message);
        // Mutating the signer-owned copy must not change the internally rebuilt transaction.
        request.message.fill(0);
        return signature;
      },
    };

    const result = await signCappedInitialLiquidityStage0({ ...prepared.input, signer });

    expect(result).toMatchObject({
      status: 'SIGNED_NOT_BROADCAST',
      signingAuthorization: 'SIGN_ONLY_APPROVED',
      broadcastAuthorization: 'NOT_GRANTED_TO_BROADCAST',
      signAttempted: true,
      reviewDigest: prepared.input.priorReview.reviewDigest,
      requiredSignerAddress: prepared.keypair.publicKey.toBase58(),
      approvalId: prepared.input.approval.approvalId,
      blockers: [],
    });
    expect(requests).toHaveLength(1);
    const request = requests[0];
    if (request === undefined) throw new Error('expected one signing request');
    expect(Object.keys(request).sort()).toEqual([
      'domain',
      'message',
      'messageSha256',
      'requiredSignerAddress',
    ]);
    expect(request.domain).toBe(CAPPED_INITIAL_LIQUIDITY_STAGE0_SIGNING_DOMAIN);
    expect(request.messageSha256).toBe(result.messageSha256);
    const transaction = result.signedTransaction;
    if (transaction === null) throw new Error('expected locally signed transaction');
    expect(transaction.verifySignatures()).toBe(true);
    expect(digestCappedInitialLiquidityStage0Message(transaction.serializeMessage()))
      .toBe(prepared.input.approval.messageSha256);
    expect(Object.keys(signOnlyModule)).not.toEqual(expect.arrayContaining([
      'sendTransaction',
      'sendRawTransaction',
      'broadcast',
      'submit',
      'confirm',
    ]));
  });

  it('requires a separately approved, canonical approval identifier before attempting a signature', async () => {
    const prepared = await fixture();
    let calls = 0;
    const signer: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage(request) {
        calls += 1;
        return signatureForMessage(prepared.keypair, request.message);
      },
    };
    const missing = await signCappedInitialLiquidityStage0({
      ...prepared.input,
      signer,
      approval: undefined,
    } as unknown);
    const malformed = await signCappedInitialLiquidityStage0({
      ...prepared.input,
      signer,
      approval: { ...prepared.input.approval, approvalId: '' },
    } as unknown);

    expect(blockerCodes(missing)).toContain('APPROVAL_REQUIRED');
    expect(blockerCodes(malformed)).toContain('APPROVAL_SCHEMA_INVALID');
    expect(missing.signAttempted).toBe(false);
    expect(malformed.signAttempted).toBe(false);
    expect(calls).toBe(0);
  });

  it('rejects expired or explicitly unapproved approvals before invoking the signer', async () => {
    const prepared = await fixture();
    let calls = 0;
    const signer: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage(request) {
        calls += 1;
        return signatureForMessage(prepared.keypair, request.message);
      },
    };

    const expired = await signCappedInitialLiquidityStage0({
      ...prepared.input,
      signer,
      approval: { ...prepared.input.approval, expiresAtUnixMs: prepared.input.nowUnixMs },
    });
    const unapproved = await signCappedInitialLiquidityStage0({
      ...prepared.input,
      signer,
      approval: { ...prepared.input.approval, approved: false },
    } as unknown);

    expect(blockerCodes(expired)).toContain('APPROVAL_EXPIRED');
    expect(blockerCodes(unapproved)).toContain('APPROVAL_NOT_APPROVED');
    expect(expired.signAttempted).toBe(false);
    expect(unapproved.signAttempted).toBe(false);
    expect(calls).toBe(0);
  });

  it('rejects every approval field that could broaden the reviewed Stage 0 scope before signing', async () => {
    const prepared = await fixture();
    let calls = 0;
    const signer: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage(request) {
        calls += 1;
        return signatureForMessage(prepared.keypair, request.message);
      },
    };
    const wrongWallet = web3.Keypair.generate().publicKey.toBase58();
    const cases: readonly [unknown, string][] = [
      [{ ...prepared.input.approval, stage: 'POOL_CREATION' }, 'APPROVAL_STAGE_INVALID'],
      [{ ...prepared.input.approval, runId: 'another-stage0-run' }, 'APPROVAL_RUN_ID_MISMATCH'],
      [{ ...prepared.input.approval, projectWalletAddress: wrongWallet }, 'APPROVAL_PROJECT_WALLET_MISMATCH'],
      [{ ...prepared.input.approval, reviewDigest: 'sha256:wrong-review' }, 'APPROVAL_REVIEW_DIGEST_MISMATCH'],
      [
        {
          ...prepared.input.approval,
          maxStage0DebitLamports: prepared.input.approval.maxStage0DebitLamports + 1n,
        },
        'APPROVAL_DEBIT_CAP_MISMATCH',
      ],
    ];

    for (const [approval, expectedBlocker] of cases) {
      const result = await signCappedInitialLiquidityStage0({
        ...prepared.input,
        signer,
        approval,
      } as unknown);
      expect(blockerCodes(result)).toContain(expectedBlocker);
      expect(result.signAttempted).toBe(false);
    }
    expect(calls).toBe(0);
  });

  it('rejects a wrong signer or approval bound to a different message before signing', async () => {
    const prepared = await fixture();
    const wrongSignerKeypair = web3.Keypair.generate();
    let wrongSignerCalls = 0;
    const wrongSigner: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: wrongSignerKeypair.publicKey.toBase58(),
      async signMessage(request) {
        wrongSignerCalls += 1;
        return signatureForMessage(wrongSignerKeypair, request.message);
      },
    };
    const wrongSignerResult = await signCappedInitialLiquidityStage0({
      ...prepared.input,
      signer: wrongSigner,
    });
    const wrongMessageApproval = await signCappedInitialLiquidityStage0({
      ...prepared.input,
      approval: { ...prepared.input.approval, messageSha256: 'sha256:wrong-message' },
    });

    expect(blockerCodes(wrongSignerResult)).toContain('SIGNER_PROJECT_WALLET_MISMATCH');
    expect(blockerCodes(wrongMessageApproval)).toContain('APPROVAL_MESSAGE_DIGEST_MISMATCH');
    expect(wrongSignerResult.signAttempted).toBe(false);
    expect(wrongMessageApproval.signAttempted).toBe(false);
    expect(wrongSignerCalls).toBe(0);
  });

  it('rejects a forged prior review before invoking the signer', async () => {
    const prepared = await fixture();
    let calls = 0;
    const signer: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage(request) {
        calls += 1;
        return signatureForMessage(prepared.keypair, request.message);
      },
    };
    const forgedReview = {
      ...prepared.input.priorReview,
      budget: {
        ...prepared.input.priorReview.budget,
        stage0DebitLamports: prepared.input.priorReview.budget.stage0DebitLamports + 1n,
      },
    } as CappedInitialLiquidityStage0ReviewReport;

    const result = await signCappedInitialLiquidityStage0({
      ...prepared.input,
      signer,
      priorReview: forgedReview,
    });

    expect(blockerCodes(result)).toContain('REVIEWED_TRANSACTION_BLOCKED');
    expect(result.signAttempted).toBe(false);
    expect(calls).toBe(0);
  });

  it('rejects an unsigned return or a signature made for a mutated message without retrying', async () => {
    const prepared = await fixture();
    let unsignedCalls = 0;
    const unsignedSigner: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage() {
        unsignedCalls += 1;
        return new Uint8Array();
      },
    };
    const unsigned = await signCappedInitialLiquidityStage0({ ...prepared.input, signer: unsignedSigner });

    let mutatedCalls = 0;
    const mutatedMessageSigner: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage(request) {
        mutatedCalls += 1;
        return signatureForDifferentValidMessage(prepared.keypair, request.message);
      },
    };
    const mutated = await signCappedInitialLiquidityStage0({
      ...prepared.input,
      signer: mutatedMessageSigner,
    });

    expect(blockerCodes(unsigned)).toContain('SIGNATURE_LENGTH_INVALID');
    expect(blockerCodes(mutated)).toContain('SIGNED_TRANSACTION_SIGNATURES_INVALID');
    expect(unsigned.signAttempted).toBe(true);
    expect(mutated.signAttempted).toBe(true);
    expect(unsigned.signedTransaction).toBeNull();
    expect(mutated.signedTransaction).toBeNull();
    expect(unsignedCalls).toBe(1);
    expect(mutatedCalls).toBe(1);
  });

  it('fails closed when the signer throws, returns a non-byte value, or returns an invalid 64-byte signature', async () => {
    const prepared = await fixture();
    let thrownCalls = 0;
    const throwingSigner: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage() {
        thrownCalls += 1;
        throw new Error('test signer failure');
      },
    };
    let nonByteCalls = 0;
    const nonByteSigner: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage() {
        nonByteCalls += 1;
        return 'not-a-signature' as unknown as Uint8Array;
      },
    };
    let invalidSignatureCalls = 0;
    const invalidSignatureSigner: CappedInitialLiquidityStage0MessageSigner = {
      publicKey: prepared.keypair.publicKey.toBase58(),
      async signMessage() {
        invalidSignatureCalls += 1;
        return new Uint8Array(64);
      },
    };

    const thrown = await signCappedInitialLiquidityStage0({ ...prepared.input, signer: throwingSigner });
    const nonByte = await signCappedInitialLiquidityStage0({ ...prepared.input, signer: nonByteSigner });
    const invalidSignature = await signCappedInitialLiquidityStage0({
      ...prepared.input,
      signer: invalidSignatureSigner,
    });

    expect(blockerCodes(thrown)).toContain('SIGNER_FAILED');
    expect(blockerCodes(nonByte)).toContain('SIGNATURE_TYPE_INVALID');
    expect(blockerCodes(invalidSignature)).toContain('SIGNED_TRANSACTION_SIGNATURES_INVALID');
    expect(thrown.signAttempted).toBe(true);
    expect(nonByte.signAttempted).toBe(true);
    expect(invalidSignature.signAttempted).toBe(true);
    expect(thrown.signedTransaction).toBeNull();
    expect(nonByte.signedTransaction).toBeNull();
    expect(invalidSignature.signedTransaction).toBeNull();
    expect(thrownCalls).toBe(1);
    expect(nonByteCalls).toBe(1);
    expect(invalidSignatureCalls).toBe(1);
  });

  it('keeps the local sign-only source free of direct RPC, submission, and network imports', async () => {
    const source = await readFile(
      new URL('../src/devnet/cappedInitialLiquidityStage0SignOnly.ts', import.meta.url),
      'utf8',
    );

    expect(source).not.toMatch(/\b(?:Connection|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
    expect(source).not.toMatch(/\b(?:fetch|axios)\b/);
    expect(source).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
  });
});
