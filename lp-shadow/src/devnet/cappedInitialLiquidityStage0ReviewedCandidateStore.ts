/**
 * Durable, server-owned confirmation-candidate boundary for capped Devnet
 * Stage 0. A candidate holds reviewed inputs only long enough for a future
 * user confirmation; it is neither a signing capability nor an execution
 * authorization. This module imports no custody adapter, RPC client, signer,
 * transaction sender, filesystem, or network capability.
 *
 * The only public read surface is a JSON-safe preview. Confirmation accepts a
 * tenant, opaque server-generated candidate ID, and the displayed review
 * digest; it never accepts plan/facts, a binding, an expiry, or an approval
 * identifier. Stored inputs are canonicalized, re-prepared, and matched to
 * the immutable row before the existing reviewed-approval service is called.
 */

import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { TransactionClient } from '../generated/prisma/internal/prismaNamespace.js';
import {
  createPrismaCappedInitialLiquidityStage0ApprovalService,
  type CappedInitialLiquidityStage0ApprovalService,
  type CappedInitialLiquidityStage0ReviewedApprovalInput,
} from './cappedInitialLiquidityStage0ApprovalStore.js';
import {
  prepareCappedInitialLiquidityStage0Approval,
  type CappedInitialLiquidityStage0ApprovalPreparationInput,
  type CappedInitialLiquidityStage0ReviewedApprovalScope,
} from './cappedInitialLiquidityStage0ApprovalPreparation.js';
import {
  deserializeCappedInitialLiquidityStage0ReviewedCandidateInput,
  digestCappedInitialLiquidityStage0ReviewedCandidateInput,
  digestCappedInitialLiquidityStage0ReviewedCandidateSerialization,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from './cappedInitialLiquidityStage0ReviewedCandidatePayload.js';
import { CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS } from './cappedInitialLiquidityProxyPlan.js';

/** Fixed server policy; neither bot nor caller can extend this DB-clock TTL. */
export const CAPPED_INITIAL_LIQUIDITY_STAGE0_REVIEWED_CANDIDATE_TTL_MS = 5n * 60n * 1_000n;

const CANDIDATE_SCHEMA_VERSION = 1 as const;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
const SHA256_DIGEST_PATTERN = /^sha256:[a-f0-9]{64}$/;
const MAX_REVIEWED_INPUT_JSON_LENGTH = 262_144;

export type CappedInitialLiquidityStage0ReviewedCandidateState =
  | 'PENDING_CONFIRMATION'
  | 'ISSUING'
  | 'ISSUED'
  | 'FAILED'
  | 'EXPIRED';

export type CappedInitialLiquidityStage0ReviewedCandidateFailureCode =
  | 'APPROVAL_ISSUANCE_BLOCKED'
  | 'CANDIDATE_INPUT_INVALID';

export type CappedInitialLiquidityStage0ReviewedCandidateBlocker = Readonly<{
  code:
    | 'CANDIDATE_CONTEXT_INVALID'
    | 'CANDIDATE_REVIEW_DIGEST_MISMATCH'
    | 'CANDIDATE_NOT_FOUND_OR_NOT_ACTIVE'
    | 'CANDIDATE_RECORD_INVALID'
    | 'CANDIDATE_INPUT_INVALID'
    | 'CANDIDATE_PREPARATION_BLOCKED'
    | 'CANDIDATE_SCOPE_MISMATCH'
    | 'CANDIDATE_RUN_ALREADY_APPROVED'
    | 'CANDIDATE_NOT_CREATED_OR_ALREADY_EXISTS'
    | 'CANDIDATE_CONFIRMATION_RACE_LOST'
    | 'CANDIDATE_PERSISTENCE_FAILED';
  message: string;
}>;

/**
 * JSON-safe output allowed to cross a future service/bot boundary. It exposes
 * only reviewed display facts, never raw plan, observed facts, review report,
 * blockhash, or persisted input JSON.
 */
export type CappedInitialLiquidityStage0ReviewedCandidatePreview = Readonly<{
  candidateId: string;
  runId: string;
  projectWalletAddress: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: string;
  expiresAt: string;
  state: CappedInitialLiquidityStage0ReviewedCandidateState;
  createdAt: string;
  stateChangedAt: string;
  issuedApprovalId: string | null;
  failureCode: CappedInitialLiquidityStage0ReviewedCandidateFailureCode | null;
  reviewedDisplay: Readonly<{
    deterministicMintAddress: string;
    projectTokenAtaAddress: string;
    tokenSupplyAtomic: string;
    tokenDecimals: number;
    stage0DebitLamports: string;
    futureLiquidityLamports: string;
    overallProjectedDebitLamports: string;
    projectedRemainingLamports: string;
    requiredMinimumReserveLamports: string;
  }>;
}>;

export type CappedInitialLiquidityStage0ReviewedCandidateResult = Readonly<{
  status: 'CREATED' | CappedInitialLiquidityStage0ReviewedCandidateState | 'BLOCKED';
  candidate: CappedInitialLiquidityStage0ReviewedCandidatePreview | null;
  blockers: readonly CappedInitialLiquidityStage0ReviewedCandidateBlocker[];
}>;

export type CappedInitialLiquidityStage0ReviewedCandidateListResult = Readonly<{
  status: 'LISTED' | 'BLOCKED';
  candidates: readonly CappedInitialLiquidityStage0ReviewedCandidatePreview[];
  blockers: readonly CappedInitialLiquidityStage0ReviewedCandidateBlocker[];
}>;

/** Server-only creation input. Bot/service confirmation callers never send it. */
export type CappedInitialLiquidityStage0TrustedReviewedCandidateInput = Readonly<{
  projectWalletId: string;
  approvedByTenantId: string;
} & CappedInitialLiquidityStage0ApprovalPreparationInput>;

export type CappedInitialLiquidityStage0ReviewedCandidateLookupInput = Readonly<{
  tenantId: string;
  candidateId: string;
}>;

export type CappedInitialLiquidityStage0ReviewedCandidateConfirmationInput =
  CappedInitialLiquidityStage0ReviewedCandidateLookupInput & Readonly<{
    expectedReviewDigest: string;
  }>;

/**
 * Server-internal candidate capability. `createTrustedReviewedCandidate` is
 * intentionally for a trusted future preparation worker only; it is not the
 * bot-facing surface. Read/confirm return previews and accept no raw reviewed
 * data. The raw Prisma store below is private to this module.
 */
export type CappedInitialLiquidityStage0ReviewedCandidateService = Readonly<{
  createTrustedReviewedCandidate(
    input: CappedInitialLiquidityStage0TrustedReviewedCandidateInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult>;
  listActiveReviewedCandidates(
    tenantId: string | unknown,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateListResult>;
  getActiveReviewedCandidate(
    input: CappedInitialLiquidityStage0ReviewedCandidateLookupInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult>;
  confirmReviewedCandidate(
    input: CappedInitialLiquidityStage0ReviewedCandidateConfirmationInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult>;
  reconcileReviewedCandidate(
    input: CappedInitialLiquidityStage0ReviewedCandidateLookupInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult>;
}>;

/**
 * JSON-safe capability intended for a service/bot facade. It deliberately
 * omits trusted candidate creation and recovery operations, so callers can
 * only read sanitized previews or confirm a displayed digest.
 */
export type CappedInitialLiquidityStage0ReviewedCandidateConfirmationService = Readonly<{
  listActiveReviewedCandidates(
    tenantId: string | unknown,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateListResult>;
  getActiveReviewedCandidate(
    input: CappedInitialLiquidityStage0ReviewedCandidateLookupInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult>;
  confirmReviewedCandidate(
    input: CappedInitialLiquidityStage0ReviewedCandidateConfirmationInput | unknown,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult>;
}>;

type CandidateDatabaseRow = {
  candidateId: string;
  schemaVersion: number;
  projectWalletId: string;
  approvedByTenantId: string;
  reviewedInputDigest: string;
  reviewedInputJson: string;
  runId: string;
  projectWalletAddress: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
  expiresAt: Date;
  state: string;
  revision: bigint;
  createdAt: Date;
  stateChangedAt: Date;
  issuanceAttemptId: string | null;
  issuedApprovalId: string | null;
  failureCode: string | null;
};

type CandidateActorContext = Readonly<{
  tenantId: string;
  candidateId: string;
}>;

type TrustedCandidateContext = Readonly<{
  projectWalletId: string;
  approvedByTenantId: string;
}>;

type HydratedCandidate = Readonly<{
  row: CandidateDatabaseRow;
  input: CappedInitialLiquidityStage0ApprovalPreparationInput;
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope;
}>;

type CandidateTransition = Readonly<{
  state: CappedInitialLiquidityStage0ReviewedCandidateState;
  revision: bigint;
  issuanceAttemptId: string | null;
  issuedApprovalId: string | null;
  failureCode: CappedInitialLiquidityStage0ReviewedCandidateFailureCode | null;
}>;

/** Internal only: distinguishes the caller that won PENDING -> ISSUING from
 * a later observer of the same in-flight candidate. Only the former may call
 * the approval service; observers reconcile and never reissue. */
type CandidateIssuanceClaim = Readonly<{
  result: CappedInitialLiquidityStage0ReviewedCandidateResult;
  claimedNow: boolean;
}>;

function frozenBlocker(
  code: CappedInitialLiquidityStage0ReviewedCandidateBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0ReviewedCandidateBlocker {
  return Object.freeze({ code, message });
}

function blocked(
  ...blockers: readonly CappedInitialLiquidityStage0ReviewedCandidateBlocker[]
): CappedInitialLiquidityStage0ReviewedCandidateResult {
  return Object.freeze({ status: 'BLOCKED', candidate: null, blockers: Object.freeze([...blockers]) });
}

function result(
  status: Exclude<CappedInitialLiquidityStage0ReviewedCandidateResult['status'], 'BLOCKED'>,
  candidate: CappedInitialLiquidityStage0ReviewedCandidatePreview,
  blockers: readonly CappedInitialLiquidityStage0ReviewedCandidateBlocker[] = [],
): CappedInitialLiquidityStage0ReviewedCandidateResult {
  return Object.freeze({ status, candidate, blockers: Object.freeze([...blockers]) });
}

function listed(
  candidates: readonly CappedInitialLiquidityStage0ReviewedCandidatePreview[],
): CappedInitialLiquidityStage0ReviewedCandidateListResult {
  return Object.freeze({ status: 'LISTED', candidates: Object.freeze([...candidates]), blockers: Object.freeze([]) });
}

function issuanceClaim(
  resultValue: CappedInitialLiquidityStage0ReviewedCandidateResult,
  claimedNow: boolean,
): CandidateIssuanceClaim {
  return Object.freeze({ result: resultValue, claimedNow });
}

function blockedList(
  ...blockers: readonly CappedInitialLiquidityStage0ReviewedCandidateBlocker[]
): CappedInitialLiquidityStage0ReviewedCandidateListResult {
  return Object.freeze({ status: 'BLOCKED', candidates: Object.freeze([]), blockers: Object.freeze([...blockers]) });
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER_PATTERN.test(value);
}

function actorContextFrom(value: unknown): CandidateActorContext | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  return isNonEmptyString(raw.tenantId) && isIdentifier(raw.candidateId)
    ? Object.freeze({ tenantId: raw.tenantId, candidateId: raw.candidateId })
    : null;
}

function trustedContextFrom(value: unknown): TrustedCandidateContext | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  return isNonEmptyString(raw.projectWalletId) && isNonEmptyString(raw.approvedByTenantId)
    ? Object.freeze({ projectWalletId: raw.projectWalletId, approvedByTenantId: raw.approvedByTenantId })
    : null;
}

function expectedReviewDigestFrom(value: unknown): string | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const digest = (value as Record<string, unknown>).expectedReviewDigest;
  return typeof digest === 'string' && SHA256_DIGEST_PATTERN.test(digest) ? digest : null;
}

function stateFromDatabase(value: string): CappedInitialLiquidityStage0ReviewedCandidateState | null {
  return value === 'PENDING_CONFIRMATION' || value === 'ISSUING' || value === 'ISSUED' ||
    value === 'FAILED' || value === 'EXPIRED'
    ? value
    : null;
}

function failureCodeFromDatabase(
  value: string | null,
): CappedInitialLiquidityStage0ReviewedCandidateFailureCode | null | undefined {
  if (value === null) return null;
  return value === 'APPROVAL_ISSUANCE_BLOCKED' ||
    value === 'CANDIDATE_INPUT_INVALID'
    ? value
    : undefined;
}

function validTimestamp(value: unknown): value is Date {
  return value instanceof Date && Number.isSafeInteger(value.getTime()) && value.getTime() >= 0;
}

function stateShapeIsValid(
  state: CappedInitialLiquidityStage0ReviewedCandidateState,
  revision: bigint,
  issuanceAttemptId: string | null,
  issuedApprovalId: string | null,
  failureCode: CappedInitialLiquidityStage0ReviewedCandidateFailureCode | null,
  createdAt: Date,
  stateChangedAt: Date,
): boolean {
  if (state === 'PENDING_CONFIRMATION') {
    return revision === 0n && issuanceAttemptId === null && issuedApprovalId === null &&
      failureCode === null && stateChangedAt.getTime() === createdAt.getTime();
  }
  if (state === 'ISSUING') {
    return revision === 1n && issuanceAttemptId !== null && issuedApprovalId === null && failureCode === null;
  }
  if (state === 'ISSUED') {
    return revision === 2n && issuanceAttemptId !== null && issuedApprovalId !== null && failureCode === null;
  }
  if (state === 'FAILED') {
    return revision === 2n && issuanceAttemptId !== null && issuedApprovalId === null && failureCode !== null;
  }
  return revision === 1n && issuanceAttemptId === null && issuedApprovalId === null && failureCode === null;
}

function rowIsStructurallyValid(row: CandidateDatabaseRow): boolean {
  const state = stateFromDatabase(row.state);
  const failureCode = failureCodeFromDatabase(row.failureCode);
  if (
    state === null ||
    failureCode === undefined ||
    row.schemaVersion !== CANDIDATE_SCHEMA_VERSION ||
    !isIdentifier(row.candidateId) ||
    !isNonEmptyString(row.projectWalletId) ||
    !isNonEmptyString(row.approvedByTenantId) ||
    !SHA256_DIGEST_PATTERN.test(row.reviewedInputDigest) ||
    !SHA256_DIGEST_PATTERN.test(row.reviewDigest) ||
    !SHA256_DIGEST_PATTERN.test(row.messageSha256) ||
    !isNonEmptyString(row.runId) ||
    !isNonEmptyString(row.projectWalletAddress) ||
    typeof row.reviewedInputJson !== 'string' ||
    row.reviewedInputJson.length === 0 ||
    row.reviewedInputJson.length > MAX_REVIEWED_INPUT_JSON_LENGTH ||
    typeof row.maxStage0DebitLamports !== 'bigint' ||
    row.maxStage0DebitLamports <= 0n ||
    row.maxStage0DebitLamports > 400_000_000n ||
    typeof row.revision !== 'bigint' ||
    !validTimestamp(row.expiresAt) ||
    !validTimestamp(row.createdAt) ||
    !validTimestamp(row.stateChangedAt) ||
    row.expiresAt.getTime() <= row.createdAt.getTime() ||
    BigInt(row.expiresAt.getTime() - row.createdAt.getTime()) > CAPPED_INITIAL_LIQUIDITY_STAGE0_REVIEWED_CANDIDATE_TTL_MS ||
    row.stateChangedAt.getTime() < row.createdAt.getTime() ||
    (row.issuanceAttemptId !== null && !isIdentifier(row.issuanceAttemptId)) ||
    (row.issuedApprovalId !== null && !isIdentifier(row.issuedApprovalId))
  ) {
    return false;
  }
  return stateShapeIsValid(
    state,
    row.revision,
    row.issuanceAttemptId,
    row.issuedApprovalId,
    failureCode,
    row.createdAt,
    row.stateChangedAt,
  );
}

function candidateScopeMatchesRow(
  scope: CappedInitialLiquidityStage0ReviewedApprovalScope,
  row: CandidateDatabaseRow,
): boolean {
  return scope.runId === row.runId &&
    scope.projectWalletAddress === row.projectWalletAddress &&
    scope.reviewDigest === row.reviewDigest &&
    scope.messageSha256 === row.messageSha256 &&
    scope.maxStage0DebitLamports === row.maxStage0DebitLamports;
}

function opaqueCandidateIdentifier(prefix: 'candidate' | 'issuance'): string {
  // Cryptographic randomness and the prefix are server-controlled; no caller
  // can choose an ID whose collision would block another candidate/claim.
  return `${prefix}_${randomBytes(24).toString('base64url')}`;
}

async function hydrateCandidate(row: CandidateDatabaseRow): Promise<HydratedCandidate | null> {
  if (!rowIsStructurallyValid(row)) return null;
  const input = deserializeCappedInitialLiquidityStage0ReviewedCandidateInput(row.reviewedInputJson);
  if (input === null) return null;
  const canonicalInput = serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  const inputDigest = digestCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  if (canonicalInput !== row.reviewedInputJson || inputDigest !== row.reviewedInputDigest) return null;
  try {
    const prepared = await prepareCappedInitialLiquidityStage0Approval(input);
    if (prepared.status !== 'READY' || prepared.scope === null || !candidateScopeMatchesRow(prepared.scope, row)) {
      return null;
    }
    return Object.freeze({ row, input, scope: prepared.scope });
  } catch {
    return null;
  }
}

function previewFromHydrated(candidate: HydratedCandidate): CappedInitialLiquidityStage0ReviewedCandidatePreview | null {
  const state = stateFromDatabase(candidate.row.state);
  const failureCode = failureCodeFromDatabase(candidate.row.failureCode);
  const { plan, priorReview } = candidate.input;
  const budget = priorReview.budget;
  if (
    state === null ||
    failureCode === undefined ||
    typeof plan.mint.address !== 'string' ||
    typeof plan.projectTokenAta.address !== 'string' ||
    typeof plan.mint.supplyAtomic !== 'bigint' ||
    typeof plan.mint.decimals !== 'number' ||
    typeof budget.stage0DebitLamports !== 'bigint' ||
    typeof budget.futureLiquidityLamports !== 'bigint' ||
    typeof budget.overallProjectedDebitLamports !== 'bigint' ||
    typeof budget.projectedRemainingLamports !== 'bigint'
  ) {
    return null;
  }
  return Object.freeze({
    candidateId: candidate.row.candidateId,
    runId: candidate.row.runId,
    projectWalletAddress: candidate.row.projectWalletAddress,
    reviewDigest: candidate.row.reviewDigest,
    messageSha256: candidate.row.messageSha256,
    maxStage0DebitLamports: candidate.row.maxStage0DebitLamports.toString(),
    expiresAt: candidate.row.expiresAt.toISOString(),
    state,
    createdAt: candidate.row.createdAt.toISOString(),
    stateChangedAt: candidate.row.stateChangedAt.toISOString(),
    issuedApprovalId: candidate.row.issuedApprovalId,
    failureCode,
    reviewedDisplay: Object.freeze({
      deterministicMintAddress: plan.mint.address,
      projectTokenAtaAddress: plan.projectTokenAta.address,
      tokenSupplyAtomic: plan.mint.supplyAtomic.toString(),
      tokenDecimals: plan.mint.decimals,
      stage0DebitLamports: budget.stage0DebitLamports.toString(),
      futureLiquidityLamports: budget.futureLiquidityLamports.toString(),
      overallProjectedDebitLamports: budget.overallProjectedDebitLamports.toString(),
      projectedRemainingLamports: budget.projectedRemainingLamports.toString(),
      requiredMinimumReserveLamports: CAPPED_INITIAL_LIQUIDITY_PROXY_MINIMUM_RESERVE_LAMPORTS.toString(),
    }),
  });
}

async function selectCandidate(
  transaction: TransactionClient,
  context: CandidateActorContext,
  requireActiveTenant: boolean,
): Promise<CandidateDatabaseRow | null> {
  const rows = await transaction.$queryRaw<CandidateDatabaseRow[]>`
    SELECT
      candidate."candidateId",
      candidate."schemaVersion",
      candidate."projectWalletId",
      candidate."approvedByTenantId",
      candidate."reviewedInputDigest",
      candidate."reviewedInputJson",
      candidate."runId",
      candidate."projectWalletAddress",
      candidate."reviewDigest",
      candidate."messageSha256",
      candidate."maxStage0DebitLamports",
      candidate."expiresAt",
      candidate."state",
      candidate."revision",
      candidate."createdAt",
      candidate."stateChangedAt",
      candidate."issuanceAttemptId",
      candidate."issuedApprovalId",
      candidate."failureCode"
    FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
    INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = candidate."projectWalletId"
    INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
    WHERE candidate."candidateId" = ${context.candidateId}
      AND candidate."approvedByTenantId" = ${context.tenantId}
      AND wallet."tenantId" = candidate."approvedByTenantId"
      AND wallet."publicKey" = candidate."projectWalletAddress"
      AND (${requireActiveTenant} = FALSE OR tenant."status" = 'ACTIVE')
    -- Serialize candidate reconciliation with the approval-insert gate in
    -- the migration. Once this row is locked, a matching approval insert
    -- either committed first (and is visible to the next query) or must wait
    -- until this transaction leaves the candidate in a compatible state.
    FOR UPDATE OF candidate
  `;
  return rows.length === 1 ? rows[0] ?? null : null;
}

async function findMatchingIssuedApproval(
  transaction: TransactionClient,
  row: CandidateDatabaseRow,
): Promise<string | null> {
  const rows = await transaction.$queryRaw<{ approvalId: string }[]>`
    SELECT approval."approvalId"
    FROM "CappedDevnetStage0Approval" AS approval
    INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = approval."projectWalletId"
    INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
    WHERE approval."projectWalletId" = ${row.projectWalletId}
      AND approval."approvedByTenantId" = ${row.approvedByTenantId}
      AND approval."runId" = ${row.runId}
      AND approval."projectWalletAddress" = ${row.projectWalletAddress}
      AND approval."reviewDigest" = ${row.reviewDigest}
      AND approval."messageSha256" = ${row.messageSha256}
      AND approval."maxStage0DebitLamports" = ${row.maxStage0DebitLamports}
      AND wallet."tenantId" = approval."approvedByTenantId"
      AND wallet."publicKey" = approval."projectWalletAddress"
      AND tenant."id" = approval."approvedByTenantId"
  `;
  return rows.length === 1 && isIdentifier(rows[0]?.approvalId) ? rows[0].approvalId : null;
}

/**
 * A Stage 0 approval is permanently unique for a project-wallet/run pair.
 * Older approval-ledger rows can legitimately predate the reviewed-candidate
 * ledger, so the approval-insert trigger intentionally permits an insert when
 * no candidate exists yet. Do not create a later candidate for that occupied
 * pair: it could only reach ISSUING and then remain unresolved when the
 * approval ledger correctly rejects a second approval.
 *
 * This checks the pair rather than the full immutable scope on purpose. Even
 * a differently scoped durable approval consumes the only approval slot for
 * the run and must fail candidate creation closed.
 */
async function hasDurableApprovalForWalletRun(
  transaction: TransactionClient,
  context: TrustedCandidateContext,
  runId: string,
): Promise<boolean> {
  const rows = await transaction.$queryRaw<{ approvalId: string }[]>`
    SELECT approval."approvalId"
    FROM "CappedDevnetStage0Approval" AS approval
    WHERE approval."projectWalletId" = ${context.projectWalletId}
      AND approval."runId" = ${runId}
    LIMIT 1
  `;
  // A malformed/corrupt durable row must still reserve the one approval slot.
  // Treat it as occupied instead of requiring a parseable approval ID.
  return rows.length > 0;
}

async function compareAndSwapCandidate(
  transaction: TransactionClient,
  context: CandidateActorContext,
  current: CandidateDatabaseRow,
  transition: CandidateTransition,
  requireUnexpired: boolean,
  requireExpired: boolean,
  requireActiveTenant: boolean,
): Promise<number> {
  return transaction.$executeRaw`
    UPDATE "CappedDevnetStage0ReviewedCandidate" AS candidate
    SET
      "state" = ${transition.state},
      "revision" = ${transition.revision},
      "stateChangedAt" = clock_timestamp(),
      "issuanceAttemptId" = ${transition.issuanceAttemptId},
      "issuedApprovalId" = ${transition.issuedApprovalId},
      "failureCode" = ${transition.failureCode}
    WHERE candidate."candidateId" = ${context.candidateId}
      AND candidate."approvedByTenantId" = ${context.tenantId}
      AND candidate."projectWalletId" = ${current.projectWalletId}
      AND candidate."state" = ${current.state}
      AND candidate."revision" = ${current.revision}
      -- The first claim can only consume a pristine pending confirmation.
      AND (candidate."state" <> 'PENDING_CONFIRMATION' OR candidate."stateChangedAt" = candidate."createdAt")
      AND candidate."reviewedInputDigest" = ${current.reviewedInputDigest}
      AND candidate."reviewedInputJson" = ${current.reviewedInputJson}
      AND candidate."runId" = ${current.runId}
      AND candidate."projectWalletAddress" = ${current.projectWalletAddress}
      AND candidate."reviewDigest" = ${current.reviewDigest}
      AND candidate."messageSha256" = ${current.messageSha256}
      AND candidate."maxStage0DebitLamports" = ${current.maxStage0DebitLamports}
      AND candidate."issuanceAttemptId" IS NOT DISTINCT FROM ${current.issuanceAttemptId}
      AND candidate."issuedApprovalId" IS NOT DISTINCT FROM ${current.issuedApprovalId}
      AND candidate."failureCode" IS NOT DISTINCT FROM ${current.failureCode}
      AND (${requireUnexpired} = FALSE OR candidate."expiresAt" > clock_timestamp())
      AND (${requireExpired} = FALSE OR candidate."expiresAt" <= clock_timestamp())
      AND EXISTS (
        SELECT 1
        FROM "ProjectWallet" AS wallet
        INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
        WHERE wallet."id" = candidate."projectWalletId"
          AND wallet."tenantId" = candidate."approvedByTenantId"
          AND wallet."publicKey" = candidate."projectWalletAddress"
          AND (${requireActiveTenant} = FALSE OR tenant."status" = 'ACTIVE')
      )
  `;
}

async function expirePendingCandidate(
  transaction: TransactionClient,
  context: CandidateActorContext,
  current: CandidateDatabaseRow,
  requireActiveTenant: boolean,
): Promise<boolean> {
  if (current.state !== 'PENDING_CONFIRMATION' || current.revision !== 0n) return false;
  const changed = await compareAndSwapCandidate(
    transaction,
    context,
    current,
    Object.freeze({
      state: 'EXPIRED',
      revision: 1n,
      issuanceAttemptId: null,
      issuedApprovalId: null,
      failureCode: null,
    }),
    false,
    true,
    requireActiveTenant,
  );
  return changed === 1;
}

async function loadPreview(
  transaction: TransactionClient,
  context: CandidateActorContext,
  requireActiveTenant: boolean,
): Promise<CappedInitialLiquidityStage0ReviewedCandidatePreview | null> {
  const row = await selectCandidate(transaction, context, requireActiveTenant);
  if (row === null) return null;
  const hydrated = await hydrateCandidate(row);
  return hydrated === null ? null : previewFromHydrated(hydrated);
}

/** Raw persistence operations remain private; callers receive the service only. */
class PrismaCappedInitialLiquidityStage0ReviewedCandidateStore {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly approvalService: CappedInitialLiquidityStage0ApprovalService,
  ) {}

  /**
   * The partial one-in-flight-wallet index deliberately treats an expired
   * PENDING row as in-flight until it is terminally reconciled. Do that before
   * creating another reviewed run so an invisible expired row cannot strand a
   * wallet. An ISSUING candidate always stays blocking until reconciliation
   * finds its exact approval or the original issuer reports a known failure;
   * a timer may never fail an unknown in-flight issue and create an orphan.
   */
  async reconcileInFlightCandidateForWallet(context: TrustedCandidateContext): Promise<void> {
    const rows = await this.prisma.$queryRaw<{ candidateId: string }[]>`
      SELECT candidate."candidateId"
      FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
      INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = candidate."projectWalletId"
      WHERE candidate."projectWalletId" = ${context.projectWalletId}
        AND candidate."approvedByTenantId" = ${context.approvedByTenantId}
        AND wallet."tenantId" = candidate."approvedByTenantId"
        AND candidate."state" IN ('PENDING_CONFIRMATION', 'ISSUING')
      ORDER BY candidate."createdAt" ASC, candidate."candidateId" ASC
      LIMIT 2
    `;
    // The partial unique index makes more than one row impossible. If database
    // integrity is somehow violated, leave it fail-closed for the insert.
    if (rows.length !== 1 || !isIdentifier(rows[0]?.candidateId)) return;
    await this.reconcile(Object.freeze({
      tenantId: context.approvedByTenantId,
      candidateId: rows[0].candidateId,
    }));
  }

  async createTrusted(
    context: TrustedCandidateContext,
    input: CappedInitialLiquidityStage0ApprovalPreparationInput,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult> {
    // Snapshot first. Preparation is async, so deriving a scope from a mutable
    // caller object and serializing it later could otherwise bind different
    // values. Every subsequent operation uses only this canonical snapshot.
    const serializedInput = serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);
    if (serializedInput === null || serializedInput.length > MAX_REVIEWED_INPUT_JSON_LENGTH) {
      return blocked(frozenBlocker(
        'CANDIDATE_INPUT_INVALID',
        'The reviewed Stage 0 inputs could not be safely canonicalized for durable storage.',
      ));
    }
    const snapshot = deserializeCappedInitialLiquidityStage0ReviewedCandidateInput(serializedInput);
    const canonicalSnapshot = snapshot === null
      ? null
      : serializeCappedInitialLiquidityStage0ReviewedCandidateInput(snapshot);
    const inputDigest = digestCappedInitialLiquidityStage0ReviewedCandidateSerialization(serializedInput);
    if (snapshot === null || canonicalSnapshot !== serializedInput || inputDigest === null) {
      return blocked(frozenBlocker(
        'CANDIDATE_INPUT_INVALID',
        'The reviewed Stage 0 inputs could not form a canonical durable snapshot.',
      ));
    }
    let prepared: Awaited<ReturnType<typeof prepareCappedInitialLiquidityStage0Approval>>;
    try {
      prepared = await prepareCappedInitialLiquidityStage0Approval(snapshot);
    } catch {
      return blocked(frozenBlocker('CANDIDATE_PREPARATION_BLOCKED', 'The reviewed Stage 0 candidate could not be prepared.'));
    }
    if (prepared.status !== 'READY' || prepared.scope === null) {
      return blocked(frozenBlocker(
        'CANDIDATE_PREPARATION_BLOCKED',
        prepared.blockers.length > 0
          ? `The reviewed Stage 0 candidate was blocked (${prepared.blockers.map((item) => item.code).join(', ')}).`
          : 'The reviewed Stage 0 candidate was blocked.',
      ));
    }
    try {
      await this.reconcileInFlightCandidateForWallet(context);
    } catch {
      return blocked(frozenBlocker('CANDIDATE_PERSISTENCE_FAILED', 'An earlier candidate could not be reconciled; no new candidate was created.'));
    }
    const candidateId = opaqueCandidateIdentifier('candidate');
    const scope = prepared.scope;
    try {
      return await this.prisma.$transaction(async (transaction) => {
        if (await hasDurableApprovalForWalletRun(transaction, context, scope.runId)) {
          return blocked(frozenBlocker(
            'CANDIDATE_RUN_ALREADY_APPROVED',
            'A durable Stage 0 approval already occupies this wallet and run; no reviewed candidate was created.',
          ));
        }
        const rows = await transaction.$queryRaw<CandidateDatabaseRow[]>`
          INSERT INTO "CappedDevnetStage0ReviewedCandidate" (
            "candidateId", "schemaVersion", "projectWalletId", "approvedByTenantId",
            "reviewedInputDigest", "reviewedInputJson", "runId", "projectWalletAddress",
            "reviewDigest", "messageSha256", "maxStage0DebitLamports", "expiresAt",
            "state", "revision", "createdAt", "stateChangedAt", "issuanceAttemptId",
            "issuedApprovalId", "failureCode"
          )
          SELECT
            ${candidateId},
            ${CANDIDATE_SCHEMA_VERSION},
            wallet."id",
            ${context.approvedByTenantId},
            ${inputDigest},
            ${serializedInput},
            ${scope.runId},
            ${scope.projectWalletAddress},
            ${scope.reviewDigest},
            ${scope.messageSha256},
            ${scope.maxStage0DebitLamports},
            clock."now" + INTERVAL '5 minutes',
            'PENDING_CONFIRMATION',
            0,
            clock."now",
            clock."now",
            NULL,
            NULL,
            NULL
          FROM "ProjectWallet" AS wallet
          INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
          CROSS JOIN (SELECT clock_timestamp() AS "now") AS clock
          WHERE wallet."id" = ${context.projectWalletId}
            AND wallet."tenantId" = ${context.approvedByTenantId}
            AND wallet."publicKey" = ${scope.projectWalletAddress}
            AND tenant."status" = 'ACTIVE'
          ON CONFLICT DO NOTHING
          RETURNING
            "candidateId", "schemaVersion", "projectWalletId", "approvedByTenantId",
            "reviewedInputDigest", "reviewedInputJson", "runId", "projectWalletAddress",
            "reviewDigest", "messageSha256", "maxStage0DebitLamports", "expiresAt",
            "state", "revision", "createdAt", "stateChangedAt", "issuanceAttemptId",
            "issuedApprovalId", "failureCode"
        `;
        const row = rows.length === 1 ? rows[0] ?? null : null;
        if (row === null) {
          return blocked(frozenBlocker(
            'CANDIDATE_NOT_CREATED_OR_ALREADY_EXISTS',
            'The active tenant-owned wallet rejected this reviewed candidate or an immutable candidate already exists for the run.',
          ));
        }
        const hydrated = await hydrateCandidate(row);
        const preview = hydrated === null ? null : previewFromHydrated(hydrated);
        // Returning a blocked result would commit an unusable PENDING record.
        // Throw so Prisma rolls back the just-inserted candidate instead.
        if (preview === null) throw new Error('new candidate failed post-insert integrity verification');
        return result('CREATED', preview);
      });
    } catch {
      return blocked(frozenBlocker('CANDIDATE_PERSISTENCE_FAILED', 'The candidate was not created; no approval may be issued.'));
    }
  }

  async listActive(tenantId: string): Promise<CappedInitialLiquidityStage0ReviewedCandidateListResult> {
    try {
      const rows = await this.prisma.$queryRaw<CandidateDatabaseRow[]>`
        SELECT
          candidate."candidateId", candidate."schemaVersion", candidate."projectWalletId",
          candidate."approvedByTenantId", candidate."reviewedInputDigest", candidate."reviewedInputJson",
          candidate."runId", candidate."projectWalletAddress", candidate."reviewDigest",
          candidate."messageSha256", candidate."maxStage0DebitLamports", candidate."expiresAt",
          candidate."state", candidate."revision", candidate."createdAt", candidate."stateChangedAt",
          candidate."issuanceAttemptId", candidate."issuedApprovalId", candidate."failureCode"
        FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
        INNER JOIN "ProjectWallet" AS wallet ON wallet."id" = candidate."projectWalletId"
        INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
        WHERE candidate."approvedByTenantId" = ${tenantId}
          AND wallet."tenantId" = candidate."approvedByTenantId"
          AND wallet."publicKey" = candidate."projectWalletAddress"
          AND tenant."status" = 'ACTIVE'
          AND (
            (candidate."state" = 'PENDING_CONFIRMATION' AND candidate."expiresAt" > clock_timestamp())
            OR candidate."state" = 'ISSUING'
          )
        ORDER BY candidate."createdAt" ASC, candidate."candidateId" ASC
      `;
      const previews = (await Promise.all(rows.map(async (row) => {
        const hydrated = await hydrateCandidate(row);
        return hydrated === null ? null : previewFromHydrated(hydrated);
      }))).filter((preview): preview is CappedInitialLiquidityStage0ReviewedCandidatePreview => preview !== null);
      return listed(previews);
    } catch {
      return blockedList(frozenBlocker('CANDIDATE_PERSISTENCE_FAILED', 'Active candidates could not be read; no confirmation may proceed.'));
    }
  }

  async getActive(
    context: CandidateActorContext,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult> {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const row = await selectCandidate(transaction, context, true);
        if (row === null || (row.state !== 'PENDING_CONFIRMATION' && row.state !== 'ISSUING')) {
          return blocked(frozenBlocker('CANDIDATE_NOT_FOUND_OR_NOT_ACTIVE', 'No active tenant-owned reviewed candidate is available.'));
        }
        const hydrated = await hydrateCandidate(row);
        const preview = hydrated === null ? null : previewFromHydrated(hydrated);
        if (preview === null) {
          return blocked(frozenBlocker('CANDIDATE_RECORD_INVALID', 'The stored reviewed candidate failed integrity validation.'));
        }
        // Do not reveal an already expired record through the active preview.
        const active = await transaction.$queryRaw<{ active: boolean }[]>`
          SELECT (
            (candidate."state" = 'PENDING_CONFIRMATION' AND candidate."expiresAt" > clock_timestamp())
            OR candidate."state" = 'ISSUING'
          ) AS "active"
          FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
          WHERE candidate."candidateId" = ${context.candidateId}
            AND candidate."approvedByTenantId" = ${context.tenantId}
            AND candidate."state" IN ('PENDING_CONFIRMATION', 'ISSUING')
        `;
        return active[0]?.active === true
          ? result(preview.state, preview)
          : blocked(frozenBlocker('CANDIDATE_NOT_FOUND_OR_NOT_ACTIVE', 'No active tenant-owned reviewed candidate is available.'));
      });
    } catch {
      return blocked(frozenBlocker('CANDIDATE_PERSISTENCE_FAILED', 'The reviewed candidate could not be read; no confirmation may proceed.'));
    }
  }

  async claimForIssuance(
    context: CandidateActorContext,
    expectedReviewDigest: string,
  ): Promise<CandidateIssuanceClaim> {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const row = await selectCandidate(transaction, context, true);
        if (row === null) {
          return issuanceClaim(blocked(frozenBlocker('CANDIDATE_NOT_FOUND_OR_NOT_ACTIVE', 'No active tenant-owned reviewed candidate is available to confirm.')), false);
        }
        if (row.reviewDigest !== expectedReviewDigest) {
          return issuanceClaim(blocked(frozenBlocker('CANDIDATE_REVIEW_DIGEST_MISMATCH', 'The displayed review digest no longer matches this candidate.')), false);
        }
        const hydrated = await hydrateCandidate(row);
        const preview = hydrated === null ? null : previewFromHydrated(hydrated);
        if (hydrated === null || preview === null) {
          return issuanceClaim(blocked(frozenBlocker('CANDIDATE_INPUT_INVALID', 'The stored candidate inputs no longer derive the reviewed scope.')), false);
        }
        if (row.state === 'PENDING_CONFIRMATION') {
          const changed = await compareAndSwapCandidate(
            transaction,
            context,
            row,
            Object.freeze({
              state: 'ISSUING',
              revision: 1n,
              issuanceAttemptId: opaqueCandidateIdentifier('issuance'),
              issuedApprovalId: null,
              failureCode: null,
            }),
            true,
            false,
            true,
          );
          if (changed !== 1) {
            const expired = await expirePendingCandidate(transaction, context, row, true);
            if (expired) {
              const expiredPreview = await loadPreview(transaction, context, true);
              return issuanceClaim(
                expiredPreview === null
                  ? blocked(frozenBlocker('CANDIDATE_CONFIRMATION_RACE_LOST', 'The candidate changed before confirmation could be recorded.'))
                  : result('EXPIRED', expiredPreview),
                false,
              );
            }
            return issuanceClaim(blocked(frozenBlocker('CANDIDATE_CONFIRMATION_RACE_LOST', 'The candidate changed or expired before confirmation could be recorded.')), false);
          }
          const claimedRow = await selectCandidate(transaction, context, true);
          const claimed = claimedRow === null ? null : await hydrateCandidate(claimedRow);
          const claimedPreview = claimed === null ? null : previewFromHydrated(claimed);
          return issuanceClaim(
            claimedPreview === null || claimed?.row.state !== 'ISSUING'
              ? blocked(frozenBlocker('CANDIDATE_CONFIRMATION_RACE_LOST', 'The candidate claim could not be verified.'))
              : result('ISSUING', claimedPreview),
            claimedPreview !== null && claimed?.row.state === 'ISSUING',
          );
        }
        return issuanceClaim(result(preview.state, preview), false);
      });
    } catch {
      return issuanceClaim(blocked(frozenBlocker('CANDIDATE_PERSISTENCE_FAILED', 'Confirmation could not be durably claimed; no approval may be issued.')), false);
    }
  }

  async finalizeIssuance(
    context: CandidateActorContext,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult> {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const row = await selectCandidate(transaction, context, false);
        if (row === null) {
          return blocked(frozenBlocker('CANDIDATE_NOT_FOUND_OR_NOT_ACTIVE', 'The claimed candidate no longer belongs to this tenant-owned wallet.'));
        }
        // Match a durable approval before touching the candidate payload. A
        // post-issue data-corruption signal must never hide an already-issued
        // exact approval and turn this candidate into FAILED.
        const matchingApprovalId = row.state === 'ISSUING'
          ? await findMatchingIssuedApproval(transaction, row)
          : null;
        if (matchingApprovalId !== null) {
          const changed = await compareAndSwapCandidate(
            transaction,
            context,
            row,
            Object.freeze({
              state: 'ISSUED',
              revision: 2n,
              issuanceAttemptId: row.issuanceAttemptId,
              issuedApprovalId: matchingApprovalId,
              failureCode: null,
            }),
            false,
            false,
            false,
          );
          if (changed !== 1) {
            const currentPreview = await loadPreview(transaction, context, false);
            return currentPreview === null
              ? blocked(frozenBlocker('CANDIDATE_CONFIRMATION_RACE_LOST', 'The candidate changed while its approval was being reconciled.'))
              : result(currentPreview.state, currentPreview);
          }
          const issuedPreview = await loadPreview(transaction, context, false);
          return issuedPreview === null
            ? blocked(frozenBlocker('CANDIDATE_RECORD_INVALID', 'The issued candidate state could not be safely rendered.'))
            : result('ISSUED', issuedPreview);
        }

        const hydrated = await hydrateCandidate(row);
        const preview = hydrated === null ? null : previewFromHydrated(hydrated);
        if (preview === null) {
          return blocked(frozenBlocker('CANDIDATE_INPUT_INVALID', 'The claimed candidate inputs no longer derive its immutable reviewed scope.'));
        }
        // A reported non-issuance result does not prove that a separate
        // approval transaction cannot still commit after this lookup. Leave
        // every unresolved ISSUING candidate reconciling; only a durable exact
        // approval link may make this confirmation terminal. An operator can
        // investigate a permanently unresolved candidate without reopening a
        // one-use approval race.
        return result(preview.state, preview);
      });
    } catch {
      return blocked(frozenBlocker('CANDIDATE_PERSISTENCE_FAILED', 'The approval result could not be reconciled; it remains fail-closed.'));
    }
  }

  async reconcile(
    context: CandidateActorContext,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult> {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        const row = await selectCandidate(transaction, context, false);
        if (row === null) {
          return blocked(frozenBlocker('CANDIDATE_NOT_FOUND_OR_NOT_ACTIVE', 'No tenant-owned reviewed candidate is available to reconcile.'));
        }
        if (row.state === 'PENDING_CONFIRMATION') {
          const expiredRows = await transaction.$queryRaw<{ expired: boolean }[]>`
            SELECT candidate."expiresAt" <= clock_timestamp() AS "expired"
            FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
            WHERE candidate."candidateId" = ${context.candidateId}
              AND candidate."approvedByTenantId" = ${context.tenantId}
          `;
          if (expiredRows[0]?.expired === true) {
            const changed = await expirePendingCandidate(transaction, context, row, false);
            if (changed) {
              const expiredPreview = await loadPreview(transaction, context, false);
              return expiredPreview === null
                ? blocked(frozenBlocker('CANDIDATE_RECORD_INVALID', 'The expired candidate was terminally cleared but could not be safely rendered.'))
                : result('EXPIRED', expiredPreview);
            }
            return blocked(frozenBlocker('CANDIDATE_CONFIRMATION_RACE_LOST', 'The candidate changed while expiry was being reconciled.'));
          }
        }

        // The approval ledger is authoritative for an already committed
        // issuance. Search by the immutable scalar scope before attempting to
        // deserialize/hydrate candidate input, so corrupted candidate JSON
        // cannot cause an existing approval to be orphaned.
        const approvalId = row.state === 'ISSUING'
          ? await findMatchingIssuedApproval(transaction, row)
          : null;
        if (approvalId !== null) {
          const changed = await compareAndSwapCandidate(
            transaction,
            context,
            row,
            Object.freeze({
              state: 'ISSUED',
              revision: 2n,
              issuanceAttemptId: row.issuanceAttemptId,
              issuedApprovalId: approvalId,
              failureCode: null,
            }),
            false,
            false,
            false,
          );
          if (changed) {
            const issuedPreview = await loadPreview(transaction, context, false);
            return issuedPreview === null
              ? blocked(frozenBlocker('CANDIDATE_RECORD_INVALID', 'The issued candidate state could not be verified.'))
              : result('ISSUED', issuedPreview);
          }
          return blocked(frozenBlocker('CANDIDATE_CONFIRMATION_RACE_LOST', 'The candidate changed while its approval was being reconciled.'));
        }

        const hydrated = await hydrateCandidate(row);
        const preview = hydrated === null ? null : previewFromHydrated(hydrated);
        if (preview === null) {
          return blocked(frozenBlocker('CANDIDATE_INPUT_INVALID', 'The candidate inputs no longer derive its immutable reviewed scope.'));
        }
        if (row.state === 'PENDING_CONFIRMATION') return result('PENDING_CONFIRMATION', preview);
        if (row.state !== 'ISSUING') return result(preview.state, preview);

        // Absence of an approval is not proof that the issuer crashed: it may
        // be between transactions or still executing. Do not turn ISSUING
        // into FAILED on a lease/timer, because that could allow a concurrent
        // issue to commit an orphan approval after the candidate is terminal.
        // The same confirmation is never retried; a trusted operator/recovery
        // path must establish a concrete terminal outcome instead.
        return result('ISSUING', preview);
      });
    } catch {
      return blocked(frozenBlocker('CANDIDATE_PERSISTENCE_FAILED', 'The candidate could not be reconciled; no retry under this confirmation is allowed.'));
    }
  }

  async confirm(
    context: CandidateActorContext,
    expectedReviewDigest: string,
  ): Promise<CappedInitialLiquidityStage0ReviewedCandidateResult> {
    const claim = await this.claimForIssuance(context, expectedReviewDigest);
    if (!claim.claimedNow || claim.result.status !== 'ISSUING' || claim.result.candidate === null) {
      // A concurrent/repeated confirmation must observe/reconcile only; it
      // cannot invoke issueReviewed again under the same confirmation.
      return claim.result.status === 'ISSUING' ? this.reconcile(context) : claim.result;
    }

    // Claim commits before this independent approval transaction. A crash at
    // either boundary leaves ISSUING, which reconciliation checks by immutable
    // scope. It never retries an unknown issue or timeouts it to FAILED.
    try {
      const rowResult = await this.prisma.$transaction(async (transaction) => selectCandidate(transaction, context, false));
      const row = rowResult;
      const candidate = row === null ? null : await hydrateCandidate(row);
      if (candidate === null || candidate.row.state !== 'ISSUING') {
        return blocked(frozenBlocker('CANDIDATE_CONFIRMATION_RACE_LOST', 'The claimed candidate changed before approval issuance began.'));
      }
      const reviewedInput: CappedInitialLiquidityStage0ReviewedApprovalInput = {
        projectWalletId: candidate.row.projectWalletId,
        approvedByTenantId: candidate.row.approvedByTenantId,
        plan: candidate.input.plan,
        observed: candidate.input.observed,
        priorReview: candidate.input.priorReview,
      };
      await this.approvalService.issueReviewed(reviewedInput);
    } catch {
      // Do not call the approval service a second time. Reconciliation will
      // discover a durably created matching approval or leave the candidate
      // safely reconciling for operator review.
      return this.reconcile(context);
    }
    return this.finalizeIssuance(context);
  }
}

function createInputFrom(value: unknown): CappedInitialLiquidityStage0ApprovalPreparationInput | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!('plan' in raw) || !('observed' in raw) || !('priorReview' in raw)) return null;
  return {
    plan: raw.plan,
    observed: raw.observed,
    priorReview: raw.priorReview,
  } as CappedInitialLiquidityStage0ApprovalPreparationInput;
}

/**
 * Create the only public candidate capability. A future service may retain
 * this object privately and expose just list/get/confirm to the bot; nothing
 * here constructs, signs, or broadcasts a transaction.
 */
export function createPrismaCappedInitialLiquidityStage0ReviewedCandidateService(
  prisma: PrismaClient,
  approvalService: CappedInitialLiquidityStage0ApprovalService =
    createPrismaCappedInitialLiquidityStage0ApprovalService(prisma),
): CappedInitialLiquidityStage0ReviewedCandidateService {
  const store = new PrismaCappedInitialLiquidityStage0ReviewedCandidateStore(prisma, approvalService);
  return Object.freeze({
    async createTrustedReviewedCandidate(input) {
      const context = trustedContextFrom(input);
      const reviewedInput = createInputFrom(input);
      if (context === null || reviewedInput === null) {
        return blocked(frozenBlocker('CANDIDATE_CONTEXT_INVALID', 'A trusted tenant-owned wallet, plan, observed facts, and review are required.'));
      }
      return store.createTrusted(context, reviewedInput);
    },

    async listActiveReviewedCandidates(tenantId) {
      if (!isNonEmptyString(tenantId)) {
        return blockedList(frozenBlocker('CANDIDATE_CONTEXT_INVALID', 'A tenant identifier is required to list active candidates.'));
      }
      return store.listActive(tenantId);
    },

    async getActiveReviewedCandidate(input) {
      const context = actorContextFrom(input);
      if (context === null) {
        return blocked(frozenBlocker('CANDIDATE_CONTEXT_INVALID', 'A tenant identifier and canonical candidate identifier are required.'));
      }
      return store.getActive(context);
    },

    async confirmReviewedCandidate(input) {
      const context = actorContextFrom(input);
      const expectedReviewDigest = expectedReviewDigestFrom(input);
      if (context === null || expectedReviewDigest === null) {
        return blocked(frozenBlocker('CANDIDATE_CONTEXT_INVALID', 'A tenant, candidate ID, and displayed review digest are required to confirm.'));
      }
      return store.confirm(context, expectedReviewDigest);
    },

    async reconcileReviewedCandidate(input) {
      const context = actorContextFrom(input);
      if (context === null) {
        return blocked(frozenBlocker('CANDIDATE_CONTEXT_INVALID', 'A tenant identifier and canonical candidate identifier are required to reconcile.'));
      }
      return store.reconcile(context);
    },
  });
}

/**
 * Return only the preview/confirm capability for a future bot-facing service.
 * The broader factory above remains for a separately trusted server worker
 * that creates candidates from its own read-only facts collection.
 */
export function createPrismaCappedInitialLiquidityStage0ReviewedCandidateConfirmationService(
  prisma: PrismaClient,
  approvalService: CappedInitialLiquidityStage0ApprovalService =
    createPrismaCappedInitialLiquidityStage0ApprovalService(prisma),
): CappedInitialLiquidityStage0ReviewedCandidateConfirmationService {
  const service = createPrismaCappedInitialLiquidityStage0ReviewedCandidateService(prisma, approvalService);
  return Object.freeze({
    listActiveReviewedCandidates: (tenantId) => service.listActiveReviewedCandidates(tenantId),
    getActiveReviewedCandidate: (input) => service.getActiveReviewedCandidate(input),
    confirmReviewedCandidate: (input) => service.confirmReviewedCandidate(input),
  });
}
