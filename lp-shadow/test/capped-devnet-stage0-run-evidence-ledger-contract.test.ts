import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

async function source(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

const MIGRATION = '../prisma/migrations/20260816090000_stage0_run_evidence_ledger/migration.sql';

describe('capped Devnet Stage 0 append-only evidence-ledger persistence contract', () => {
  it('adds two typed evidence children to the immutable run-state header without changing snapshot events', async () => {
    const schema = await source('../prisma/schema.prisma');
    const migration = await source(MIGRATION);

    expect(schema).toContain('model CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent {');
    expect(schema).toContain('model CappedDevnetStage0RunStateRunArtifactEvidenceEvent {');
    expect(schema).toContain(
      'walletAssetInventoryEvidenceEvents CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent[]',
    );
    expect(schema).toContain(
      'runArtifactEvidenceEvents CappedDevnetStage0RunStateRunArtifactEvidenceEvent[]',
    );
    expect(schema).toContain('inventoryCanonicalJson              String @db.Text');
    expect(schema).toContain('artifactEvidenceCanonicalJson       String @db.Text');
    expect(schema).toContain('@@unique([runStateId, revision])');

    expect(migration).toContain(
      'CREATE TABLE "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"',
    );
    expect(migration).toContain(
      'CREATE TABLE "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"',
    );
    expect(migration).toContain('CAPPED_DEVNET_STAGE0_WALLET_ASSET_INVENTORY');
    expect(migration).toContain('CAPPED_DEVNET_STAGE0_RUN_ARTIFACT_EVIDENCE');
    expect(migration).toContain('CAPPED_DEVNET_STAGE0_PRE_READINESS_SCOPE');
    expect(migration).toContain('octet_length("inventoryCanonicalJson") <= 1048576');
    expect(migration).toContain('octet_length("artifactEvidenceCanonicalJson") <= 16384');
    expect(migration).toContain('"stage0_is_u64_decimal"("observedSlot")');
    expect(migration).toContain('"preReadinessScopeDigest" ~ \'^sha256:[a-f0-9]{64}$\'');
    expect(migration).toContain('Stage0InvEvidence_runState_revision_key');
    expect(migration).toContain('Stage0ArtifactEvidence_runState_revision_key');
  });

  it('locks and revalidates active exact scope before each append, then records one post-lock database clock', async () => {
    const migration = await source(MIGRATION);
    const scopeStart = migration.indexOf('CREATE OR REPLACE FUNCTION "lock_stage0_evidence_header_scope"(');
    const inventoryStart = migration.indexOf(
      'CREATE OR REPLACE FUNCTION "enforce_stage0_wallet_asset_inventory_evidence_event"()',
    );
    const artifactStart = migration.indexOf(
      'CREATE OR REPLACE FUNCTION "enforce_stage0_run_artifact_evidence_event"()',
    );
    const inventoryTrigger = migration.indexOf('CREATE TRIGGER "Stage0InvEvidence_append_only"');
    const artifactTrigger = migration.indexOf('CREATE TRIGGER "Stage0ArtifactEvidence_append_only"');
    const scope = migration.slice(scopeStart, inventoryStart);
    const inventory = migration.slice(inventoryStart, artifactStart);
    const artifact = migration.slice(artifactStart, artifactTrigger);

    expect(scopeStart).toBeGreaterThanOrEqual(0);
    expect(inventoryStart).toBeGreaterThan(scopeStart);
    expect(artifactStart).toBeGreaterThan(inventoryStart);
    expect(inventoryTrigger).toBeGreaterThan(inventoryStart);
    expect(inventoryTrigger).toBeLessThan(artifactStart);
    expect(artifactTrigger).toBeGreaterThan(artifactStart);
    expect(scope).toContain('wallet -> tenant -> candidate -> approval -> header');
    expect(scope).toContain('FROM "ProjectWallet" AS wallet');
    expect(scope).toContain('WHERE wallet."id" = p_project_wallet_id\n  FOR SHARE;');
    expect(scope).toContain('FROM "Tenant" AS tenant');
    expect(scope).toContain('WHERE tenant."id" = wallet_tenant_id\n  FOR SHARE;');
    expect(scope).toContain('WHERE candidate."candidateId" = p_candidate_id\n  FOR KEY SHARE;');
    expect(scope).toContain('WHERE approval."approvalId" = p_approval_id\n  FOR UPDATE;');
    expect(scope).toContain('WHERE header."runStateId" = p_run_state_id\n  FOR KEY SHARE;');
    expect(scope).toContain("tenant_status IS DISTINCT FROM 'ACTIVE'");
    expect(scope).toContain("candidate_state IS DISTINCT FROM 'ISSUED'");
    expect(scope).toContain('candidate_revision IS DISTINCT FROM 2');
    expect(scope).toContain("approval_state IS DISTINCT FROM 'PENDING'");
    expect(scope).toContain('approval_revision IS DISTINCT FROM 0');
    expect(scope).toContain('approval_consumption_id IS NOT NULL');
    expect(scope).toContain('approval_failure_code IS NOT NULL');
    expect(scope).toContain('header_approval_digest IS DISTINCT FROM p_approval_digest');
    expect(scope).toContain('candidate_review_digest IS DISTINCT FROM approval_review_digest');
    expect(scope).toContain('candidate_message_sha256 IS DISTINCT FROM approval_message_sha256');
    expect(scope).toContain(
      'candidate_max_stage0_debit_lamports IS DISTINCT FROM approval_max_stage0_debit_lamports',
    );

    for (const trigger of [inventory, artifact]) {
      expect(trigger).toContain('AND event."revision" = NEW."revision" - 1\n    FOR UPDATE;');
      expect(trigger).toContain('database_now := clock_timestamp()::timestamp(3)');
      expect(trigger).toContain('IF approval_expires_at <= database_now THEN');
      expect(trigger).toContain('IF NEW."observedAt" > database_now THEN');
      expect(trigger).toContain('NEW."recordedAt" := database_now;');
      expect(trigger).toContain('must be an exact successor revision');
      expect(trigger).toContain("IF TG_OP <> 'INSERT' THEN");

      const finalClock = trigger.indexOf('database_now := clock_timestamp()::timestamp(3)');
      const recordedAt = trigger.indexOf('NEW."recordedAt" := database_now;');
      expect(finalClock).toBeGreaterThan(trigger.lastIndexOf('payload_observed_at IS DISTINCT FROM NEW."observedAt"'));
      expect(recordedAt).toBeGreaterThan(finalClock);
      expect(trigger.slice(finalClock, recordedAt)).not.toContain('payload :=');
      expect(trigger.slice(finalClock, recordedAt)).not.toContain('scope_payload :=');
    }
    expect(artifact.indexOf('database_now := clock_timestamp()::timestamp(3)')).toBeGreaterThan(
      artifact.indexOf('scope_expires_at IS DISTINCT FROM approval_expires_at'),
    );
  });

  it('keeps the evidence payloads tied to their explicit header projections and never asserts CLEAN', async () => {
    const migration = await source(MIGRATION);

    expect(migration).toContain("payload ->> 'projectWalletAddress' IS DISTINCT FROM NEW.\"projectWalletAddress\"");
    expect(migration).toContain("payload ->> 'scopeDigest' IS DISTINCT FROM NEW.\"preReadinessScopeDigest\"");
    expect(migration).toContain("scope_payload ->> 'candidateId' IS DISTINCT FROM NEW.\"candidateId\"");
    expect(migration).toContain("scope_payload ->> 'approvalId' IS DISTINCT FROM NEW.\"approvalId\"");
    expect(migration).toContain("scope_payload ->> 'approvalDigest' IS DISTINCT FROM NEW.\"approvalDigest\"");
    expect(migration).toContain("scope_payload ->> 'runId' IS DISTINCT FROM NEW.\"runId\"");
    expect(migration).toContain(
      "scope_payload ->> 'originalReviewDigest' IS DISTINCT FROM locked_review_digest",
    );
    expect(migration).toContain(
      "scope_payload ->> 'originalMessageSha256' IS DISTINCT FROM locked_message_sha256",
    );
    expect(migration).toContain(
      "scope_payload ->> 'maxStage0DebitLamports' IS DISTINCT FROM locked_max_stage0_debit_lamports::TEXT",
    );
    expect(migration).toContain('scope_issued_at IS DISTINCT FROM locked_approval_issued_at');
    expect(migration).toContain('scope_expires_at IS DISTINCT FROM approval_expires_at');
    expect(migration).toContain('"stage0_unix_ms_timestamp"(payload ->> \'observedAtUnixMs\')');
    expect(migration).toContain('payload_observed_at IS DISTINCT FROM NEW."observedAt"');
    expect(migration).not.toMatch(/"state"\s*=\s*'CLEAN'/);
    expect(migration).not.toMatch(/\b(?:signTransaction|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
  });
});
