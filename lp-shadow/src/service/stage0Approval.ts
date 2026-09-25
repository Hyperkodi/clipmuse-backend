/**
 * Service-facing facade for the Devnet Stage 0 review/approval ceremony.
 *
 * The bot receives only this facade's sanitized DTOs. It cannot see a raw
 * plan, observed chain facts, unsigned message, approval identifier, custody
 * handle, signer, or submission capability. Candidate preparation is a
 * separate trusted server-only step; this module only reads and confirms an
 * already durable candidate.
 */

import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_MAX_OVERHEAD_LAMPORTS,
} from '../devnet/cappedInitialLiquidityStage0Review.js';
import type {
  CappedInitialLiquidityStage0ReviewedCandidatePreview,
  CappedInitialLiquidityStage0ReviewedCandidateResult,
  CappedInitialLiquidityStage0ReviewedCandidateConfirmationService,
} from '../devnet/cappedInitialLiquidityStage0ReviewedCandidateStore.js';
import { ServiceError } from './errors.js';
import type {
  DevnetStage0ApprovalReceipt,
  DevnetStage0ApprovalRequest,
  DevnetStage0BotPort,
  DevnetStage0ReviewCandidate,
  TenantRef,
} from './types.js';

export type DevnetStage0ApprovalFacade = Readonly<{
  getReviewCandidate(tenantId: string): Promise<DevnetStage0ReviewCandidate>;
  recordApproval(
    tenantId: string,
    input: DevnetStage0ApprovalRequest,
  ): Promise<DevnetStage0ApprovalReceipt>;
}>;

const LAMPORTS = /^\d+$/;

function validTenantId(value: string): boolean {
  return value.trim().length > 0 && value.trim() === value;
}

/**
 * A bot-only port receives this object only after bot ingress has validated
 * the direct private chat and loaded its active tenant. This check deliberately
 * validates shape, not Telegram provenance: plain values cannot authenticate a
 * caller. The composition root keeps the port out of the generic service API.
 */
function tenantIdFromTrustedBotTenant(tenant: TenantRef | unknown): string {
  if (
    tenant === null ||
    typeof tenant !== 'object' ||
    Array.isArray(tenant) ||
    typeof (tenant as TenantRef).tenantId !== 'string' ||
    typeof (tenant as TenantRef).telegramChatId !== 'string' ||
    !validTenantId((tenant as TenantRef).tenantId) ||
    (tenant as TenantRef).telegramChatId.trim().length === 0
  ) {
    throw new ServiceError(
      'DEVNET_STAGE0_REVIEW_UNAVAILABLE',
      'A trusted active bot tenant is required for the Devnet Stage 0 review.',
    );
  }
  return (tenant as TenantRef).tenantId;
}

function validRequest(input: DevnetStage0ApprovalRequest): boolean {
  return input !== null &&
    typeof input === 'object' &&
    typeof input.candidateId === 'string' &&
    input.candidateId.length > 0 &&
    typeof input.expectedReviewDigest === 'string' &&
    /^sha256:[a-f0-9]{64}$/.test(input.expectedReviewDigest);
}

function candidateIsSafeForBot(candidate: CappedInitialLiquidityStage0ReviewedCandidatePreview): boolean {
  const display = candidate.reviewedDisplay;
  return candidate.state === 'PENDING_CONFIRMATION' &&
    candidate.issuedApprovalId === null &&
    candidate.failureCode === null &&
    display.tokenDecimals === 6 &&
    [
      candidate.maxStage0DebitLamports,
      display.tokenSupplyAtomic,
      display.stage0DebitLamports,
      display.futureLiquidityLamports,
      display.overallProjectedDebitLamports,
      display.projectedRemainingLamports,
      display.requiredMinimumReserveLamports,
    ].every((value) => LAMPORTS.test(value));
}

function toBotCandidate(candidate: CappedInitialLiquidityStage0ReviewedCandidatePreview): DevnetStage0ReviewCandidate {
  if (!candidateIsSafeForBot(candidate)) {
    throw new ServiceError(
      'DEVNET_STAGE0_REVIEW_STALE',
      'The stored Devnet review no longer passes its safe display checks.',
    );
  }
  return Object.freeze({
    candidateId: candidate.candidateId,
    state: 'PENDING_CONFIRMATION',
    expiresAt: candidate.expiresAt,
    runId: candidate.runId,
    projectWalletAddress: candidate.projectWalletAddress,
    disposableMintAddress: candidate.reviewedDisplay.deterministicMintAddress,
    projectTokenAtaAddress: candidate.reviewedDisplay.projectTokenAtaAddress,
    supplyAtomic: candidate.reviewedDisplay.tokenSupplyAtomic,
    tokenDecimals: 6,
    stage0DebitLamports: candidate.reviewedDisplay.stage0DebitLamports,
    maximumStage0DebitLamports: CAPPED_INITIAL_LIQUIDITY_STAGE0_MAX_OVERHEAD_LAMPORTS.toString(),
    minimumReserveLamports: candidate.reviewedDisplay.requiredMinimumReserveLamports,
    projectedRemainingLamports: candidate.reviewedDisplay.projectedRemainingLamports,
    reviewDigest: candidate.reviewDigest,
    messageSha256: candidate.messageSha256,
    executionAuthorization: 'NOT_GRANTED',
  });
}

function candidateConfirmationFailure(
  result: CappedInitialLiquidityStage0ReviewedCandidateResult,
): never {
  if (result.status === 'ISSUING') {
    throw new ServiceError(
      'DEVNET_STAGE0_APPROVAL_RECONCILING',
      'A prior approval request is being reconciled; no second approval will be created.',
    );
  }
  if (result.status === 'EXPIRED' || result.status === 'FAILED') {
    throw new ServiceError(
      'DEVNET_STAGE0_REVIEW_STALE',
      'The Devnet review expired or changed before its one-time approval could be recorded.',
    );
  }
  const codes = new Set(result.blockers.map((blocker) => blocker.code));
  if (
    codes.has('CANDIDATE_REVIEW_DIGEST_MISMATCH') ||
    codes.has('CANDIDATE_NOT_FOUND_OR_NOT_ACTIVE') ||
    codes.has('CANDIDATE_CONFIRMATION_RACE_LOST') ||
    codes.has('CANDIDATE_INPUT_INVALID') ||
    codes.has('CANDIDATE_SCOPE_MISMATCH')
  ) {
    throw new ServiceError(
      'DEVNET_STAGE0_REVIEW_STALE',
      'The displayed Devnet review no longer matches a fresh server-owned candidate.',
    );
  }
  throw new ServiceError(
    'DEVNET_STAGE0_APPROVAL_BLOCKED',
    'The durable one-time approval could not be recorded.',
  );
}

/**
 * Construct the only approval-only surface the regular LP service exposes.
 * The candidate service remains behind this facade so chat cannot create a
 * candidate from arbitrary data or invoke claim/terminal approval operations.
 */
export function createDevnetStage0ApprovalFacade(
  candidates: CappedInitialLiquidityStage0ReviewedCandidateConfirmationService,
): DevnetStage0ApprovalFacade {
  return Object.freeze({
    async getReviewCandidate(tenantId) {
      if (!validTenantId(tenantId)) {
        throw new ServiceError('DEVNET_STAGE0_REVIEW_UNAVAILABLE', 'A valid tenant is required.');
      }
      const listed = await candidates.listActiveReviewedCandidates(tenantId);
      if (listed.status === 'BLOCKED') {
        throw new ServiceError(
          'DEVNET_STAGE0_REVIEW_UNAVAILABLE',
          'The current Devnet review could not be loaded safely.',
        );
      }
      if (listed.candidates.length === 0) {
        throw new ServiceError('DEVNET_STAGE0_REVIEW_UNAVAILABLE', 'No current Devnet review is waiting.');
      }
      if (listed.candidates.length !== 1) {
        throw new ServiceError(
          'DEVNET_STAGE0_REVIEW_AMBIGUOUS',
          'More than one Devnet review is active for this tenant.',
        );
      }
      const candidate = listed.candidates[0]!;
      if (candidate.state === 'ISSUING') {
        throw new ServiceError(
          'DEVNET_STAGE0_APPROVAL_RECONCILING',
          'A prior approval request is being reconciled; no second approval will be created.',
        );
      }
      return toBotCandidate(candidate);
    },

    async recordApproval(tenantId, input) {
      if (!validTenantId(tenantId) || !validRequest(input)) {
        throw new ServiceError('DEVNET_STAGE0_APPROVAL_BLOCKED', 'The approval request was incomplete.');
      }
      const result = await candidates.confirmReviewedCandidate({
        tenantId,
        candidateId: input.candidateId,
        expectedReviewDigest: input.expectedReviewDigest,
      });
      if (result.status !== 'ISSUED' || result.candidate === null) {
        return candidateConfirmationFailure(result);
      }
      const candidate = result.candidate;
      if (
        candidate.candidateId !== input.candidateId ||
        candidate.issuedApprovalId === null ||
        candidate.state !== 'ISSUED' ||
        candidate.reviewDigest !== input.expectedReviewDigest
      ) {
        throw new ServiceError('DEVNET_STAGE0_APPROVAL_BLOCKED', 'The approval result could not be verified safely.');
      }
      return Object.freeze({
        status: 'APPROVAL_RECORDED',
        candidateId: candidate.candidateId,
        reviewDigest: candidate.reviewDigest,
        approvalState: 'PENDING',
        signingAuthorization: 'NOT_GRANTED',
        broadcastAuthorization: 'NOT_GRANTED',
      });
    },
  });
}

/**
 * Build the least-authority Stage 0 object handed to the bot composition root.
 * The public `LpShadowService` does not expose this port. A tenant-scoped
 * capability captures its tenant ID privately, so the subsequent bot callback
 * calls carry only the opaque candidate and displayed digest.
 *
 * This is an in-process object-capability boundary, not a cryptographic
 * authentication boundary. Do not expose this port to HTTP, IPC, plugins, or
 * other untrusted code; those deployments need independently verified ingress.
 */
export function createDevnetStage0BotPort(
  approvals: DevnetStage0ApprovalFacade,
): DevnetStage0BotPort {
  return Object.freeze({
    forTrustedBotTenant(tenant) {
      const tenantId = tenantIdFromTrustedBotTenant(tenant);
      return Object.freeze({
        getReviewCandidate: () => approvals.getReviewCandidate(tenantId),
        recordApproval: (input) => approvals.recordApproval(tenantId, input),
      });
    },
  });
}
