import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

async function source(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

describe('capped Devnet Stage 0 approval-store migration and CAS contract', () => {
  it('uses paired deferred constraint triggers to keep approval and consumption rows inseparable', async () => {
    const migration = await source('../prisma/migrations/20260814180000_stage0_approval_ledger/migration.sql');

    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_approval_consumption_consistency"()');
    expect(migration).toMatch(
      /CREATE CONSTRAINT TRIGGER "Stage0Approval_parent_consumption_consistency"\s+AFTER INSERT OR UPDATE ON "CappedDevnetStage0Approval"\s+DEFERRABLE INITIALLY DEFERRED\s+FOR EACH ROW\s+EXECUTE FUNCTION "enforce_stage0_approval_consumption_consistency"\(\);/s,
    );
    expect(migration).toMatch(
      /CREATE CONSTRAINT TRIGGER "Stage0ApprovalConsumption_parent_consistency"\s+AFTER INSERT OR UPDATE OR DELETE ON "CappedDevnetStage0ApprovalConsumption"\s+DEFERRABLE INITIALLY DEFERRED\s+FOR EACH ROW\s+EXECUTE FUNCTION "enforce_stage0_approval_consumption_consistency"\(\);/s,
    );

    // A deferred trigger permits the short parent/child write transaction, but
    // its function must reject every committed mismatch at transaction end.
    expect(migration).toContain("IF NEW.\"state\" = 'PENDING' THEN");
    expect(migration).toContain('PENDING Stage 0 approval % cannot retain a consumption row');
    expect(migration).toContain('OR child_state IS DISTINCT FROM NEW."state"');
    expect(migration).toContain('OR child_consumption_id IS DISTINCT FROM NEW."consumptionId"');
    expect(migration).toContain('OR child_failure_code IS DISTINCT FROM NEW."failureCode"');
    expect(migration).toContain("IF TG_OP = 'DELETE' THEN");
    expect(migration).toContain('cannot lose its required consumption row');
    expect(migration).toContain('OR parent_state IS DISTINCT FROM NEW."state"');
    expect(migration).toContain('OR parent_consumption_id IS DISTINCT FROM NEW."consumptionId"');
    expect(migration).toContain('OR parent_failure_code IS DISTINCT FROM NEW."failureCode"');
    expect(migration).toContain('"stateChangedAt" = "issuedAt"');
  });

  it('uses reviewed issue/claim inputs, restricted claimed recovery, and conditional CAS guards', async () => {
    const store = await source('../src/devnet/cappedInitialLiquidityStage0ApprovalStore.ts');

    expect(store).toContain('prepareCappedInitialLiquidityStage0Approval');
    expect(store).toContain('function opaqueIdentifier');
    expect(store).toContain("opaqueIdentifier('approval')");
    expect(store).toContain("opaqueIdentifier('consumption')");
    expect(store).toContain('class PrismaCappedInitialLiquidityStage0ApprovalStore');
    expect(store).not.toContain('export class PrismaCappedInitialLiquidityStage0ApprovalStore');
    expect(store).toContain('export function createPrismaCappedInitialLiquidityStage0ApprovalService');
    expect(store).toContain('issueReviewed(');
    expect(store).toContain('claimReviewed(');
    expect(store).toContain('consumeClaimed(');
    expect(store).toContain('failClaimed(');
    expect(store).not.toContain('consumeReviewed(');
    expect(store).not.toContain('failReviewed(');
    expect(store.match(/prepareReviewedScope\(input\)/g)).toHaveLength(2);

    expect(store).toContain('AND approval."state" = ${expectedState}');
    expect(store).toContain('AND approval."revision" = ${expectedRevision}');
    expect(store).toContain('AND approval."approvalDigest" = ${record.approvalDigest}');
    expect(store).toContain('AND (${requireUnexpired} = FALSE OR approval."expiresAt" > CURRENT_TIMESTAMP)');
    expect(store).toContain('approval."stateChangedAt" = approval."issuedAt"');
    expect(store).toContain('AND approval."projectWalletId" = ${context.projectWalletId}');
    expect(store).toContain('AND approval."approvedByTenantId" = ${context.approvedByTenantId}');
    expect(store).toContain('AND wallet."tenantId" = approval."approvedByTenantId"');
    expect(store).toContain('AND (${requireActiveTenant} = FALSE OR tenant."status" = \'ACTIVE\')');
    expect(store).toContain('AND "consumptionId" = ${next.consumptionId}');
    expect(store).toContain('AND "state" = \'CONSUMING\'');

    const claimStart = store.indexOf('async claimScope(');
    const claimCompareAndSwap = store.indexOf('const changed = await compareAndSwapApproval(', claimStart);
    const claimConsumptionInsert = store.indexOf('INSERT INTO "CappedDevnetStage0ApprovalConsumption"', claimStart);
    expect(claimStart).toBeGreaterThanOrEqual(0);
    expect(claimCompareAndSwap).toBeGreaterThan(claimStart);
    expect(claimConsumptionInsert).toBeGreaterThan(claimCompareAndSwap);
    expect(store.slice(claimCompareAndSwap, claimConsumptionInsert)).toContain('if (changed !== 1)');

    const claimedTerminalStart = store.indexOf('async terminalClaimed(');
    const preparationStart = store.indexOf('async function prepareReviewedScope(');
    const claimedTerminal = store.slice(claimedTerminalStart, preparationStart);
    expect(claimedTerminalStart).toBeGreaterThanOrEqual(0);
    expect(preparationStart).toBeGreaterThan(claimedTerminalStart);
    expect(claimedTerminal).not.toContain('prepareReviewedScope');
    expect(claimedTerminal).not.toContain('prepareCappedInitialLiquidityStage0Approval');
    expect(claimedTerminal).toContain('selectApproval(transaction, context, false)');
    expect(claimedTerminal).toContain('const consumptionId = record.consumptionId');
    expect(claimedTerminal).toContain('expectedFromRecord(record)');
    expect(claimedTerminal).toMatch(/false,\s+false,\s*\);/);
    expect(claimedTerminal).toContain('UPDATE "CappedDevnetStage0ApprovalConsumption"');
    expect(claimedTerminal).toContain('if (changed !== 1)');

    const publicClaimedRecovery = store.slice(store.indexOf('async consumeClaimed(input)'));
    expect(publicClaimedRecovery).not.toContain('prepareReviewedScope');
    expect(publicClaimedRecovery).toContain('actorContextFrom(input)');
    expect(publicClaimedRecovery).toContain('store.terminalClaimed(context, null)');
    expect(publicClaimedRecovery).toContain('failureCodeFromInput(input)');
    expect(publicClaimedRecovery).toContain('store.terminalClaimed(context, failureCode)');
  });

  it('keeps the persistence boundary free of signing, RPC, and transaction-submission imports', async () => {
    const store = await source('../src/devnet/cappedInitialLiquidityStage0ApprovalStore.ts');

    expect(store).not.toMatch(/\b(?:Connection|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
    expect(store).not.toMatch(/\b(?:createPrismaCustodySigner|signTransaction|ExecutionPipeline|DevnetRpc)\b/);
    expect(store).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
  });
});
