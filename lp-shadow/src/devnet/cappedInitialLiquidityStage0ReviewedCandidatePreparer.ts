/**
 * Server-only orchestration for creating a short-lived, reviewed Stage 0
 * confirmation candidate. The preparer accepts no request payload: it asks
 * an injected trusted snapshot source for the tenant-owned test-mint plan,
 * public signer address, and durable run facts, then sends only fresh
 * read-only facts to the durable candidate service.
 *
 * This is deliberately not a bot or general service API. It owns no RPC
 * client, database client, signer, custody adapter, transaction submission,
 * or execution pipeline. The supplied RPC port is already attenuated to
 * public reads, and the supplied candidate service can only persist a
 * reviewed, still-NOT_GRANTED confirmation candidate.
 */

import {
  collectCappedInitialLiquidityStage0ReadOnlyFacts,
  type CappedInitialLiquidityStage0ReadOnlyFactsRpc,
} from './cappedInitialLiquidityStage0ReadOnlyFacts.js';
import type {
  CappedInitialLiquidityStage0ReviewedCandidatePreview,
  CappedInitialLiquidityStage0ReviewedCandidateResult,
  CappedInitialLiquidityStage0ReviewedCandidateService,
  CappedInitialLiquidityStage0TrustedReviewedCandidateInput,
} from './cappedInitialLiquidityStage0ReviewedCandidateStore.js';
import type { CappedInitialLiquidityTestMintSetupPlan } from './cappedInitialLiquidityTestMintPlan.js';

/**
 * Trusted durable context only. A future worker constructs this from its own
 * tenant/wallet/run records; it is never parsed from Telegram, HTTP, or a
 * user-supplied callback. The plan remains an unsigned test-mint plan.
 */
export type CappedInitialLiquidityStage0TrustedCandidateSnapshot = Readonly<{
  projectWalletId: string;
  tenantId: string;
  plan: CappedInitialLiquidityTestMintSetupPlan;
  signerPublicAddress: string;
  run: Readonly<{
    runId: string;
    isFresh: boolean;
    isClean: boolean;
  }>;
}>;

/**
 * Deliberately no-argument source. Supplying the context from a caller would
 * turn this server-only preparation seam into a user-controlled API.
 */
export type CappedInitialLiquidityStage0TrustedCandidateSnapshotSource = Readonly<{
  loadTrustedStage0CandidateSnapshot(): Promise<CappedInitialLiquidityStage0TrustedCandidateSnapshot | null>;
}>;

/**
 * The broader internal candidate service is reduced to creation only. Its
 * confirmation/read methods are irrelevant to this preparer, and neither
 * bot nor regular LP service is given this capability.
 */
export type CappedInitialLiquidityStage0TrustedCandidateCreationService = Readonly<
  Pick<CappedInitialLiquidityStage0ReviewedCandidateService, 'createTrustedReviewedCandidate'>
>;

export type CappedInitialLiquidityStage0ReviewedCandidatePreparationBlocker = Readonly<{
  code:
    | 'SNAPSHOT_SOURCE_INVALID'
    | 'SNAPSHOT_UNAVAILABLE'
    | 'SNAPSHOT_INVALID'
    | 'CANDIDATE_SERVICE_INVALID'
    | 'FACT_COLLECTION_BLOCKED'
    | 'CANDIDATE_CREATION_BLOCKED'
    | 'CANDIDATE_CREATION_INVALID';
  message: string;
}>;

/**
 * A created candidate is still a review card, not a signature or authority to
 * change chain state. No raw plan, observed facts, review report, or unsigned
 * message is returned by this boundary.
 */
export type CappedInitialLiquidityStage0ReviewedCandidatePreparationReport = Readonly<{
  status: 'CREATED' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  candidate: CappedInitialLiquidityStage0ReviewedCandidatePreview | null;
  blockers: readonly CappedInitialLiquidityStage0ReviewedCandidatePreparationBlocker[];
}>;

export type CappedInitialLiquidityStage0ReviewedCandidatePreparer = Readonly<{
  prepareTrustedReviewedCandidate(): Promise<CappedInitialLiquidityStage0ReviewedCandidatePreparationReport>;
}>;

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as UnknownRecord
    : null;
}

function validNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.trim() === value;
}

function blocker(
  code: CappedInitialLiquidityStage0ReviewedCandidatePreparationBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0ReviewedCandidatePreparationBlocker {
  return Object.freeze({ code, message });
}

function blocked(
  ...blockers: readonly CappedInitialLiquidityStage0ReviewedCandidatePreparationBlocker[]
): CappedInitialLiquidityStage0ReviewedCandidatePreparationReport {
  return Object.freeze({
    status: 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    candidate: null,
    blockers: Object.freeze([...blockers]),
  });
}

function created(
  candidate: CappedInitialLiquidityStage0ReviewedCandidatePreview,
): CappedInitialLiquidityStage0ReviewedCandidatePreparationReport {
  return Object.freeze({
    status: 'CREATED',
    executionAuthorization: 'NOT_GRANTED',
    candidate,
    blockers: Object.freeze([]),
  });
}

function isSnapshotSource(
  value: unknown,
): value is CappedInitialLiquidityStage0TrustedCandidateSnapshotSource {
  const source = asRecord(value);
  return source !== null && typeof source.loadTrustedStage0CandidateSnapshot === 'function';
}

function isCandidateCreationService(
  value: unknown,
): value is CappedInitialLiquidityStage0TrustedCandidateCreationService {
  const service = asRecord(value);
  return service !== null && typeof service.createTrustedReviewedCandidate === 'function';
}

/**
 * Validate only the envelope that the preparer itself owns. The existing
 * read-only collector and pure review gate validate the complete plan and
 * facts before a candidate can be persisted.
 */
function trustedSnapshotFrom(value: unknown): CappedInitialLiquidityStage0TrustedCandidateSnapshot | null {
  const snapshot = asRecord(value);
  const plan = asRecord(snapshot?.plan);
  const run = asRecord(snapshot?.run);
  if (
    snapshot === null ||
    plan === null ||
    run === null ||
    !validNonEmptyString(snapshot.projectWalletId) ||
    !validNonEmptyString(snapshot.tenantId) ||
    !validNonEmptyString(snapshot.signerPublicAddress) ||
    !validNonEmptyString(run.runId) ||
    typeof run.isFresh !== 'boolean' ||
    typeof run.isClean !== 'boolean' ||
    plan.status !== 'UNSIGNED_TEST_MINT_SETUP_PLAN' ||
    plan.executionAuthorization !== 'NOT_GRANTED' ||
    plan.cluster !== 'devnet' ||
    plan.runId !== run.runId ||
    plan.projectWalletAddress !== snapshot.signerPublicAddress
  ) {
    return null;
  }
  return Object.freeze({
    projectWalletId: snapshot.projectWalletId,
    tenantId: snapshot.tenantId,
    plan: snapshot.plan as CappedInitialLiquidityTestMintSetupPlan,
    signerPublicAddress: snapshot.signerPublicAddress,
    run: Object.freeze({
      runId: run.runId,
      isFresh: run.isFresh,
      isClean: run.isClean,
    }),
  });
}

function candidateCreationSucceeded(
  value: unknown,
  snapshot: CappedInitialLiquidityStage0TrustedCandidateSnapshot,
  reviewDigest: string,
): value is CappedInitialLiquidityStage0ReviewedCandidateResult & Readonly<{
  status: 'CREATED';
  candidate: CappedInitialLiquidityStage0ReviewedCandidatePreview;
}> {
  const result = asRecord(value);
  const candidate = asRecord(result?.candidate);
  return result !== null &&
    result.status === 'CREATED' &&
    Array.isArray(result.blockers) &&
    result.blockers.length === 0 &&
    candidate !== null &&
    candidate.state === 'PENDING_CONFIRMATION' &&
    candidate.issuedApprovalId === null &&
    candidate.failureCode === null &&
    validNonEmptyString(candidate.candidateId) &&
    validNonEmptyString(candidate.expiresAt) &&
    candidate.runId === snapshot.run.runId &&
    candidate.projectWalletAddress === snapshot.plan.projectWalletAddress &&
    candidate.reviewDigest === reviewDigest;
}

/**
 * Construct a worker-only preparer. Its sole public method has no arguments,
 * so no chat payload can substitute a wallet, run, plan, signer, fact, cap,
 * or review digest. The durable candidate service remains responsible for its
 * own canonicalization, immutable scope, server clock, and tenant checks.
 */
export function createCappedInitialLiquidityStage0ReviewedCandidatePreparer(
  snapshotSource: CappedInitialLiquidityStage0TrustedCandidateSnapshotSource | unknown,
  rpc: CappedInitialLiquidityStage0ReadOnlyFactsRpc | unknown,
  candidates: CappedInitialLiquidityStage0TrustedCandidateCreationService | unknown,
): CappedInitialLiquidityStage0ReviewedCandidatePreparer {
  return Object.freeze({
    async prepareTrustedReviewedCandidate() {
      if (!isSnapshotSource(snapshotSource)) {
        return blocked(blocker(
          'SNAPSHOT_SOURCE_INVALID',
          'Stage 0 candidate preparation requires the trusted no-argument snapshot source.',
        ));
      }
      if (!isCandidateCreationService(candidates)) {
        return blocked(blocker(
          'CANDIDATE_SERVICE_INVALID',
          'Stage 0 candidate preparation requires the trusted durable candidate-creation service.',
        ));
      }

      let sourceValue: CappedInitialLiquidityStage0TrustedCandidateSnapshot | null;
      try {
        sourceValue = await snapshotSource.loadTrustedStage0CandidateSnapshot();
      } catch {
        return blocked(blocker(
          'SNAPSHOT_UNAVAILABLE',
          'The trusted Stage 0 snapshot could not be loaded; no candidate was created.',
        ));
      }
      if (sourceValue === null) {
        return blocked(blocker(
          'SNAPSHOT_UNAVAILABLE',
          'There is no trusted Stage 0 snapshot ready for candidate preparation.',
        ));
      }
      const snapshot = trustedSnapshotFrom(sourceValue);
      if (snapshot === null) {
        return blocked(blocker(
          'SNAPSHOT_INVALID',
          'The trusted Stage 0 snapshot did not retain its unsigned Devnet plan and durable run binding.',
        ));
      }

      let facts: Awaited<ReturnType<typeof collectCappedInitialLiquidityStage0ReadOnlyFacts>>;
      try {
        facts = await collectCappedInitialLiquidityStage0ReadOnlyFacts(rpc, {
          plan: snapshot.plan,
          signerPublicAddress: snapshot.signerPublicAddress,
          run: snapshot.run,
        });
      } catch {
        return blocked(blocker(
          'FACT_COLLECTION_BLOCKED',
          'Fresh Stage 0 public facts could not be collected; no candidate was created.',
        ));
      }
      if (
        facts.status !== 'READY' ||
        facts.executionAuthorization !== 'NOT_GRANTED' ||
        facts.observed === null ||
        facts.review === null ||
        facts.review.status !== 'READY_FOR_HUMAN_REVIEW' ||
        facts.review.executionAuthorization !== 'NOT_GRANTED' ||
        facts.review.blockers.length !== 0 ||
        facts.blockers.length !== 0
      ) {
        return blocked(blocker(
          'FACT_COLLECTION_BLOCKED',
          'Fresh Stage 0 public facts did not pass the no-authorization review gate; no candidate was created.',
        ));
      }

      const input: CappedInitialLiquidityStage0TrustedReviewedCandidateInput = Object.freeze({
        projectWalletId: snapshot.projectWalletId,
        approvedByTenantId: snapshot.tenantId,
        plan: snapshot.plan,
        observed: facts.observed,
        priorReview: facts.review,
      });
      let creation: CappedInitialLiquidityStage0ReviewedCandidateResult;
      try {
        creation = await candidates.createTrustedReviewedCandidate(input);
      } catch {
        return blocked(blocker(
          'CANDIDATE_CREATION_BLOCKED',
          'The durable Stage 0 candidate could not be created; no approval may be shown.',
        ));
      }
      if (creation.status !== 'CREATED' || creation.candidate === null) {
        return blocked(blocker(
          'CANDIDATE_CREATION_BLOCKED',
          'The durable Stage 0 candidate service rejected this reviewed snapshot.',
        ));
      }
      if (!candidateCreationSucceeded(creation, snapshot, facts.review.reviewDigest)) {
        return blocked(blocker(
          'CANDIDATE_CREATION_INVALID',
          'The durable Stage 0 candidate result did not bind the fresh reviewed snapshot.',
        ));
      }
      return created(creation.candidate);
    },
  });
}
