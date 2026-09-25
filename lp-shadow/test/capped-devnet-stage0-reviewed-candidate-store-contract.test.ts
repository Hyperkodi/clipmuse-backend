import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

async function source(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

describe('capped Devnet Stage 0 reviewed-candidate durable contract', () => {
  it('persists a constrained short-lived candidate state machine and exact issued-approval binding', async () => {
    const migration = await source('../prisma/migrations/20260815090000_stage0_reviewed_candidate_ledger/migration.sql');

    expect(migration).toContain('CREATE TABLE "CappedDevnetStage0ReviewedCandidate"');
    expect(migration).toContain('"expiresAt" <= "createdAt" + INTERVAL \'5 minutes\'');
    expect(migration).toContain('"state" = \'PENDING_CONFIRMATION\'');
    expect(migration).toContain('"state" = \'ISSUING\'');
    expect(migration).toContain('"state" = \'ISSUED\'');
    expect(migration).toContain('"state" = \'FAILED\'');
    expect(migration).toContain('"state" = \'EXPIRED\'');
    expect(migration).toContain('"stateChangedAt" = "createdAt"');
    expect(migration).toContain('CappedDevnetStage0ReviewedCandidate_one_active_wallet_key');
    expect(migration).toContain("WHERE \"state\" IN ('PENDING_CONFIRMATION', 'ISSUING')");
    expect(migration).toContain('Stage0ReviewedCandidate_issued_approval_fkey');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_reviewed_candidate_immutable_scope"()');
    expect(migration).toContain('CREATE TRIGGER "Stage0ReviewedCandidate_immutable_scope"');
    expect(migration).toContain('NEW."candidateId" IS DISTINCT FROM OLD."candidateId"');
    expect(migration).toContain('NEW."reviewedInputJson" IS DISTINCT FROM OLD."reviewedInputJson"');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_reviewed_candidate_transition"()');
    expect(migration).toContain('CREATE TRIGGER "Stage0ReviewedCandidate_monotonic_transition"');
    expect(migration).toContain("OLD.\"expiresAt\" <= clock_timestamp()");
    expect(migration).toContain('Stage 0 reviewed candidate % is durable and cannot be deleted');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_reviewed_candidate_wallet_owner"()');
    expect(migration).toContain('CREATE TRIGGER "Stage0ReviewedCandidate_wallet_owner"');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_reviewed_candidate_approval_consistency"()');
    expect(migration).toContain('Stage0ReviewedCandidate_issued_approval_consistency');
    expect(migration).toContain('Stage0Approval_reviewed_candidate_consistency');
    expect(migration).toContain('approval_message_sha256 IS DISTINCT FROM candidate_message_sha256');
    expect(migration).toContain('approval_max_debit IS DISTINCT FROM candidate_max_debit');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_approval_candidate_issuance_gate"()');
    expect(migration).toContain('CREATE TRIGGER "Stage0Approval_candidate_issuance_gate"');
    expect(migration).toContain('FOR UPDATE;');
    expect(migration).toContain("candidate_state <> 'ISSUING'");
  });

  it('keeps creation, preview, confirmation, and reconciliation behind a narrow no-send service', async () => {
    const store = await source('../src/devnet/cappedInitialLiquidityStage0ReviewedCandidateStore.ts');

    expect(store).toContain('export function createPrismaCappedInitialLiquidityStage0ReviewedCandidateService');
    expect(store).toContain('export function createPrismaCappedInitialLiquidityStage0ReviewedCandidateConfirmationService');
    expect(store).toContain('CappedInitialLiquidityStage0ReviewedCandidateConfirmationService');
    expect(store).toContain('class PrismaCappedInitialLiquidityStage0ReviewedCandidateStore');
    expect(store).not.toContain('export class PrismaCappedInitialLiquidityStage0ReviewedCandidateStore');
    expect(store).toContain('createTrustedReviewedCandidate(');
    expect(store).toContain('listActiveReviewedCandidates(');
    expect(store).toContain('getActiveReviewedCandidate(');
    expect(store).toContain('confirmReviewedCandidate(');
    expect(store).toContain('reconcileReviewedCandidate(');
    expect(store).toContain('expectedReviewDigest');
    expect(store).toContain('row.reviewDigest !== expectedReviewDigest');
    expect(store).toContain('opaqueCandidateIdentifier(\'candidate\')');
    expect(store).toContain('opaqueCandidateIdentifier(\'issuance\')');
    expect(store).toContain('prepareCappedInitialLiquidityStage0Approval');
    expect(store).toContain('serializeCappedInitialLiquidityStage0ReviewedCandidateInput');
    expect(store).toContain('deserializeCappedInitialLiquidityStage0ReviewedCandidateInput');
    expect(store).toContain('candidateScopeMatchesRow');
    expect(store).toContain('approvalService.issueReviewed(reviewedInput)');
    expect(store).toContain('findMatchingIssuedApproval');
    expect(store).toContain('reconcileInFlightCandidateForWallet');
    expect(store).toContain('claim.claimedNow');
    expect(store).toContain('return claim.result.status === \'ISSUING\' ? this.reconcile(context) : claim.result;');

    // Every write is conditional on state/revision/immutable scope; a pending
    // candidate must still have its original timestamp before it can claim.
    expect(store).toContain('AND candidate."state" = ${current.state}');
    expect(store).toContain('AND candidate."revision" = ${current.revision}');
    expect(store).toContain('candidate."stateChangedAt" = candidate."createdAt"');
    expect(store).toContain('candidate."expiresAt" > clock_timestamp()');
    expect(store).toContain('candidate."expiresAt" <= clock_timestamp()');
    expect(store).toContain('"stateChangedAt" = clock_timestamp()');
    expect(store).toContain('clock."now" + INTERVAL \'5 minutes\'');
    expect(store).toContain('FOR UPDATE OF candidate');

    // Unknown ISSUING work must remain reconciled/in-flight: a timer cannot
    // fail it while the original issuer might still commit an approval.
    const reconcileStart = store.indexOf('async reconcile(');
    const confirmStart = store.indexOf('async confirm(');
    const reconcile = store.slice(reconcileStart, confirmStart);
    expect(reconcileStart).toBeGreaterThanOrEqual(0);
    expect(confirmStart).toBeGreaterThan(reconcileStart);
    expect(reconcile).toContain("return result('ISSUING', preview);");
    expect(reconcile).not.toContain('CURRENT_TIMESTAMP - INTERVAL');
    expect(reconcile).not.toContain("failureCode: 'APPROVAL_ISSUANCE_UNRESOLVED'");
    expect(reconcile.indexOf('if (row.state === \'PENDING_CONFIRMATION\')')).toBeLessThan(
      reconcile.indexOf('const hydrated = await hydrateCandidate(row);'),
    );

    // Once confirmed, no issuer return value or elapsed time can terminally
    // fail an unresolved candidate. Only a matching durable approval can
    // change ISSUING to ISSUED, which prevents a lookup-to-failure orphan race.
    const finalizeStart = store.indexOf('async finalizeIssuance(');
    const reconcileAfterFinalize = store.indexOf('async reconcile(');
    const finalize = store.slice(finalizeStart, reconcileAfterFinalize);
    expect(finalizeStart).toBeGreaterThanOrEqual(0);
    expect(reconcileAfterFinalize).toBeGreaterThan(finalizeStart);
    expect(finalize).toContain('return result(preview.state, preview);');
    expect(finalize).not.toContain("state: 'FAILED'");
    expect(finalize).not.toContain("failureCode: 'APPROVAL_ISSUANCE_BLOCKED'");

    // Candidate creation snapshots before the async reviewed preparation, and
    // rolls back rather than committing an invalid active candidate.
    const createStart = store.indexOf('async createTrusted(');
    const listStart = store.indexOf('async listActive(');
    const create = store.slice(createStart, listStart);
    expect(createStart).toBeGreaterThanOrEqual(0);
    expect(listStart).toBeGreaterThan(createStart);
    expect(create.indexOf('serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input)')).toBeLessThan(
      create.indexOf('await prepareCappedInitialLiquidityStage0Approval(snapshot)'),
    );
    expect(create).toContain('digestCappedInitialLiquidityStage0ReviewedCandidateSerialization(serializedInput)');
    expect(create).toContain('throw new Error(\'new candidate failed post-insert integrity verification\')');
    expect(create).toContain('hasDurableApprovalForWalletRun(transaction, context, scope.runId)');
    expect(create).toContain("'CANDIDATE_RUN_ALREADY_APPROVED'");

    // The approval ledger's unique key is wallet/run, even for older rows
    // created before the reviewed-candidate ledger existed. Reject every
    // occupied wallet/run pair rather than comparing an exact scope, so a
    // mismatched historical approval cannot leave a later candidate stuck in
    // ISSUING when the ledger rightly refuses a second approval.
    const approvalGuardStart = store.indexOf('async function hasDurableApprovalForWalletRun(');
    const approvalGuardEnd = store.indexOf('async function compareAndSwapCandidate(');
    const approvalGuard = store.slice(approvalGuardStart, approvalGuardEnd);
    expect(approvalGuardStart).toBeGreaterThanOrEqual(0);
    expect(approvalGuardEnd).toBeGreaterThan(approvalGuardStart);
    expect(approvalGuard).toContain('FROM "CappedDevnetStage0Approval" AS approval');
    expect(approvalGuard).toContain('approval."projectWalletId" = ${context.projectWalletId}');
    expect(approvalGuard).toContain('approval."runId" = ${runId}');
    expect(approvalGuard).not.toContain('approval."reviewDigest"');

    // Preview type intentionally offers review-card fields only. The source
    // can handle raw input internally, but the exported preview has no raw
    // plan/facts/review payload fields.
    const previewStart = store.indexOf('export type CappedInitialLiquidityStage0ReviewedCandidatePreview');
    const previewEnd = store.indexOf('export type CappedInitialLiquidityStage0ReviewedCandidateResult');
    const preview = store.slice(previewStart, previewEnd);
    expect(preview).toContain('reviewedDisplay');
    expect(preview).toContain('deterministicMintAddress');
    expect(preview).toContain('projectedRemainingLamports');
    expect(preview).not.toMatch(/\b(?:plan|observed|priorReview|reviewedInputJson)\s*:/);
  });

  it('does not import signer, RPC, custody, or transaction-submission capability', async () => {
    const store = await source('../src/devnet/cappedInitialLiquidityStage0ReviewedCandidateStore.ts');

    expect(store).not.toMatch(/\b(?:Connection|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
    expect(store).not.toMatch(/\b(?:createPrismaCustodySigner|signTransaction|ExecutionPipeline|DevnetRpc)\b/);
    expect(store).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
    expect(store).not.toContain('Date.now');
  });

  it('makes the service receipt verify the exact requested candidate ID', async () => {
    const facade = await source('../src/service/stage0Approval.ts');

    expect(facade).toContain('candidate.candidateId !== input.candidateId');
    expect(facade).toContain('candidate.reviewDigest !== input.expectedReviewDigest');
    expect(facade).toContain('candidates.confirmReviewedCandidate');
  });
});
