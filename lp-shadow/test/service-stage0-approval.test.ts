import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import {
  createDevnetStage0ApprovalFacade,
} from '../src/service/stage0Approval.js';
import { ServiceError } from '../src/service/errors.js';
import type {
  CappedInitialLiquidityStage0ReviewedCandidatePreview,
  CappedInitialLiquidityStage0ReviewedCandidateConfirmationService,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidateStore.js';

const TENANT_ID = 'tenant_stage0_test';
const CANDIDATE_ID = 'candidate_stage0_test';
const REVIEW_DIGEST = `sha256:${'a'.repeat(64)}`;
const MESSAGE_SHA256 = `sha256:${'b'.repeat(64)}`;

function candidate(
  overrides: Partial<CappedInitialLiquidityStage0ReviewedCandidatePreview> = {},
): CappedInitialLiquidityStage0ReviewedCandidatePreview {
  return {
    candidateId: CANDIDATE_ID,
    runId: 'devnet-stage0-safe-run',
    projectWalletAddress: '11111111111111111111111111111111',
    reviewDigest: REVIEW_DIGEST,
    messageSha256: MESSAGE_SHA256,
    maxStage0DebitLamports: '400000000',
    expiresAt: '2026-08-15T12:05:00.000Z',
    state: 'PENDING_CONFIRMATION',
    createdAt: '2026-08-15T12:00:00.000Z',
    stateChangedAt: '2026-08-15T12:00:00.000Z',
    issuedApprovalId: null,
    failureCode: null,
    reviewedDisplay: {
      deterministicMintAddress: 'So11111111111111111111111111111111111111112',
      projectTokenAtaAddress: '11111111111111111111111111111111',
      tokenSupplyAtomic: '151515151515',
      tokenDecimals: 6,
      stage0DebitLamports: '400000000',
      futureLiquidityLamports: '2000000000',
      overallProjectedDebitLamports: '2400000000',
      projectedRemainingLamports: '2600000000',
      requiredMinimumReserveLamports: '2500000000',
    },
    ...overrides,
  };
}

function candidateService(input: {
  listed?: readonly CappedInitialLiquidityStage0ReviewedCandidatePreview[];
  confirm?: (value: { tenantId: string; candidateId: string; expectedReviewDigest: string }) => unknown;
} = {}): CappedInitialLiquidityStage0ReviewedCandidateConfirmationService {
  return {
    listActiveReviewedCandidates: async () => ({
      status: 'LISTED', candidates: input.listed ?? [candidate()], blockers: [],
    }),
    getActiveReviewedCandidate: async () => ({
      status: 'BLOCKED', candidate: null, blockers: [],
    }),
    confirmReviewedCandidate: async (value: {
      tenantId: string;
      candidateId: string;
      expectedReviewDigest: string;
    }) => input.confirm?.(value) ?? ({
      status: 'BLOCKED', candidate: null, blockers: [],
    }),
  } as unknown as CappedInitialLiquidityStage0ReviewedCandidateConfirmationService;
}

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ code });
}

describe('Devnet Stage 0 approval service facade', () => {
  it('maps one safe server-owned preview to a presentation-only review card', async () => {
    const facade = createDevnetStage0ApprovalFacade(candidateService());

    const result = await facade.getReviewCandidate(TENANT_ID);

    expect(result).toEqual({
      candidateId: CANDIDATE_ID,
      state: 'PENDING_CONFIRMATION',
      expiresAt: '2026-08-15T12:05:00.000Z',
      runId: 'devnet-stage0-safe-run',
      projectWalletAddress: '11111111111111111111111111111111',
      disposableMintAddress: 'So11111111111111111111111111111111111111112',
      projectTokenAtaAddress: '11111111111111111111111111111111',
      supplyAtomic: '151515151515',
      tokenDecimals: 6,
      stage0DebitLamports: '400000000',
      maximumStage0DebitLamports: '400000000',
      minimumReserveLamports: '2500000000',
      projectedRemainingLamports: '2600000000',
      reviewDigest: REVIEW_DIGEST,
      messageSha256: MESSAGE_SHA256,
      executionAuthorization: 'NOT_GRANTED',
    });
    expect(result).not.toHaveProperty('issuedApprovalId');
    expect(result).not.toHaveProperty('reviewedDisplay');
    expect(result).not.toHaveProperty('observed');
  });

  it('fails closed when no candidate, multiple candidates, an in-flight issuance, or unsafe display data is returned', async () => {
    await expectCode(
      createDevnetStage0ApprovalFacade(candidateService({ listed: [] })).getReviewCandidate(TENANT_ID),
      'DEVNET_STAGE0_REVIEW_UNAVAILABLE',
    );
    await expectCode(
      createDevnetStage0ApprovalFacade(candidateService({ listed: [candidate(), candidate({ candidateId: 'candidate_stage0_other' })] })).getReviewCandidate(TENANT_ID),
      'DEVNET_STAGE0_REVIEW_AMBIGUOUS',
    );
    await expectCode(
      createDevnetStage0ApprovalFacade(candidateService({
        listed: [candidate({ state: 'ISSUING' })],
      })).getReviewCandidate(TENANT_ID),
      'DEVNET_STAGE0_APPROVAL_RECONCILING',
    );
    await expectCode(
      createDevnetStage0ApprovalFacade(candidateService({
        listed: [candidate({
          reviewedDisplay: { ...candidate().reviewedDisplay, tokenDecimals: 9 },
        })],
      })).getReviewCandidate(TENANT_ID),
      'DEVNET_STAGE0_REVIEW_STALE',
    );
  });

  it('forwards only opaque confirmation fields and returns a no-sign/no-broadcast receipt', async () => {
    let received: unknown = null;
    const issued = candidate({
      state: 'ISSUED',
      issuedApprovalId: 'approval_private_to_store',
      stateChangedAt: '2026-08-15T12:01:00.000Z',
    });
    const facade = createDevnetStage0ApprovalFacade(candidateService({
      confirm: (value) => {
        received = value;
        return { status: 'ISSUED', candidate: issued, blockers: [] };
      },
    }));

    const receipt = await facade.recordApproval(TENANT_ID, {
      candidateId: CANDIDATE_ID,
      expectedReviewDigest: REVIEW_DIGEST,
    });

    expect(received).toEqual({
      tenantId: TENANT_ID,
      candidateId: CANDIDATE_ID,
      expectedReviewDigest: REVIEW_DIGEST,
    });
    expect(receipt).toEqual({
      status: 'APPROVAL_RECORDED',
      candidateId: CANDIDATE_ID,
      reviewDigest: REVIEW_DIGEST,
      approvalState: 'PENDING',
      signingAuthorization: 'NOT_GRANTED',
      broadcastAuthorization: 'NOT_GRANTED',
    });
    expect(receipt).not.toHaveProperty('approvalId');
    expect(receipt).not.toHaveProperty('signature');
    expect(receipt).not.toHaveProperty('transaction');
  });

  it('never accepts a mismatched result or invalid request as a recorded approval', async () => {
    let calls = 0;
    const facade = createDevnetStage0ApprovalFacade(candidateService({
      confirm: () => {
        calls += 1;
        return {
          status: 'ISSUED',
          candidate: candidate({
            candidateId: 'candidate_stage0_substituted',
            state: 'ISSUED',
            issuedApprovalId: 'approval_private_to_store',
          }),
          blockers: [],
        };
      },
    }));

    await expectCode(facade.recordApproval(TENANT_ID, {
      candidateId: CANDIDATE_ID,
      expectedReviewDigest: REVIEW_DIGEST,
    }), 'DEVNET_STAGE0_APPROVAL_BLOCKED');
    expect(calls).toBe(1);

    await expectCode(facade.recordApproval(TENANT_ID, {
      candidateId: CANDIDATE_ID,
      expectedReviewDigest: 'sha256:not-a-digest',
    }), 'DEVNET_STAGE0_APPROVAL_BLOCKED');
    expect(calls).toBe(1);
  });

  it('does not make ServiceError messages part of the facade contract', () => {
    const error = new ServiceError('DEVNET_STAGE0_REVIEW_UNAVAILABLE', 'internal diagnostic');
    expect(error.code).toBe('DEVNET_STAGE0_REVIEW_UNAVAILABLE');
  });

  it('keeps Stage 0 out of the generic service and confines the no-send port to bot bootstrap', async () => {
    const [api, types, facade, candidates] = await Promise.all([
      readFile(new URL('../src/service/api.ts', import.meta.url), 'utf8'),
      readFile(new URL('../src/service/types.ts', import.meta.url), 'utf8'),
      readFile(new URL('../src/service/stage0Approval.ts', import.meta.url), 'utf8'),
      readFile(new URL('../src/devnet/cappedInitialLiquidityStage0ReviewedCandidateStore.ts', import.meta.url), 'utf8'),
    ]);

    expect(api).toContain('createBotRuntime');
    expect(api).toContain('createDevnetStage0BotPort');
    expect(api).not.toContain('DevnetStage0PrivateChatActor');
    expect(types).toContain('DevnetStage0BotTenantCapability');
    expect(types).not.toMatch(/getDevnetStage0ReviewCandidate\s*\(/);
    expect(types).not.toMatch(/recordDevnetStage0Approval\s*\(/);
    expect(facade).not.toContain('createTrustedReviewedCandidate');
    expect(facade).not.toContain('reconcileReviewedCandidate');

    for (const source of [api, facade, candidates]) {
      expect(source).not.toMatch(
        /\b(?:sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|createPrismaCustodySigner|ExecutionPipeline|LocalKmsAdapter)\b/,
      );
    }
  });
});
