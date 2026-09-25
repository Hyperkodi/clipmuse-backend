import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

async function source(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

describe('capped Devnet Stage 0 append-only run-state persistence contract', () => {
  it('uses an immutable scope header and append-only canonical revision events', async () => {
    const schema = await source('../prisma/schema.prisma');
    const migration = await source(
      '../prisma/migrations/20260815130000_stage0_run_state_ledger/migration.sql',
    );

    expect(schema).toContain('model CappedDevnetStage0RunState {');
    expect(schema).toContain('model CappedDevnetStage0RunStateSnapshotEvent {');
    expect(schema).toContain('snapshotEvents       CappedDevnetStage0RunStateSnapshotEvent[]');
    expect(schema).toContain('@@unique([runStateId, revision])');
    expect(schema).toContain('snapshotCanonicalJson               String  @db.Text');

    expect(migration).toContain('CREATE TABLE "CappedDevnetStage0RunState"');
    expect(migration).toContain('CREATE TABLE "CappedDevnetStage0RunStateSnapshotEvent"');
    expect(migration).toContain('CappedDevnetStage0RunStateSnapshotEvent_runStateId_revision_key');
    expect(migration).toContain('"revision" DESC');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_run_state_header"()');
    expect(migration).toContain('Stage 0 run-state header % is immutable');
    expect(migration).toContain('Stage 0 run-state header % is durable and cannot be deleted');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_run_state_event"()');
    expect(migration).toContain('Stage 0 run-state snapshot event % is append-only');
    expect(migration).toContain('initial Stage 0 run-state event must be UNASSESSED');
    expect(migration).toContain('Stage0RunState_requires_initial_event');
    expect(migration).toContain('requires an initial UNASSESSED snapshot event');
  });

  it('locks exact active scope in a stable order and gates only CLEAN on a live approval and fresh inventory', async () => {
    const migration = await source(
      '../prisma/migrations/20260815130000_stage0_run_state_ledger/migration.sql',
    );

    expect(migration).toContain('wallet -> candidate -> approval -> header -> predecessor event');
    expect(migration).toContain('FOR KEY SHARE OF wallet');
    expect(migration).toContain('WHERE candidate."candidateId" = NEW."candidateId"\n  FOR KEY SHARE;');
    expect(migration).toContain('WHERE approval."approvalId" = NEW."approvalId"\n  FOR UPDATE;');
    expect(migration).toContain('WHERE header."runStateId" = NEW."runStateId"\n  FOR KEY SHARE;');
    expect(migration).toContain('AND event."revision" = NEW."revision" - 1\n  FOR UPDATE;');
    expect(migration).toContain('tenant_status IS DISTINCT FROM \'ACTIVE\'');
    expect(migration).toContain('candidate_state IS DISTINCT FROM \'ISSUED\'');
    expect(migration).toContain('candidate_issued_approval_id IS DISTINCT FROM NEW."approvalId"');
    expect(migration).toContain('IF NEW."state" = \'CLEAN\' THEN');
    expect(migration).toContain('approval_state IS DISTINCT FROM \'PENDING\'');
    expect(migration).toContain('approval_revision IS DISTINCT FROM 0');
    expect(migration).toContain('approval_consumption_id IS NOT NULL');
    expect(migration).toContain('approval_failure_code IS NOT NULL');
    expect(migration).toContain('approval_expires_at <= database_now');
    expect(migration).toContain('NEW."assetInventoryObservedAt" < database_now - INTERVAL \'1 minute\'');
    expect(migration).toContain('NEW."assetInventoryObservedAt" > database_now');
    expect(migration).toContain('DIRTY and EXECUTION_OBSERVED history remains');
    expect(migration).toContain('database_now := clock_timestamp()::timestamp(3)');
    expect(migration).toContain('NEW."stateChangedAt" < database_now - INTERVAL \'1 second\'');
    expect(migration).toContain('NEW."stateChangedAt" > database_now + INTERVAL \'1 second\'');

    const headerStart = migration.indexOf('CREATE OR REPLACE FUNCTION "enforce_stage0_run_state_header"()');
    const headerEnd = migration.indexOf('CREATE TRIGGER "Stage0RunState_immutable_header"', headerStart);
    const headerFunction = migration.slice(headerStart, headerEnd);
    const headerApprovalLock = headerFunction.indexOf(
      'WHERE approval."approvalId" = NEW."approvalId"\n  FOR UPDATE;',
    );
    const headerClock = headerFunction.indexOf('database_now := clock_timestamp()::timestamp(3)', headerApprovalLock);
    expect(headerStart).toBeGreaterThanOrEqual(0);
    expect(headerEnd).toBeGreaterThan(headerStart);
    expect(headerApprovalLock).toBeGreaterThanOrEqual(0);
    expect(headerClock).toBeGreaterThan(headerApprovalLock);

    const eventStart = migration.indexOf('CREATE OR REPLACE FUNCTION "enforce_stage0_run_state_event"()');
    const eventEnd = migration.indexOf('CREATE TRIGGER "Stage0RunStateEvent_append_only_transition"', eventStart);
    const eventFunction = migration.slice(eventStart, eventEnd);
    const predecessorLock = eventFunction.indexOf(
      'AND event."revision" = NEW."revision" - 1\n  FOR UPDATE;',
    );
    const finalClock = eventFunction.indexOf('database_now := clock_timestamp()::timestamp(3)', predecessorLock);
    expect(eventStart).toBeGreaterThanOrEqual(0);
    expect(eventEnd).toBeGreaterThan(eventStart);
    expect(predecessorLock).toBeGreaterThanOrEqual(0);
    expect(finalClock).toBeGreaterThan(predecessorLock);
  });

  it('keeps the exported store read-only while retaining a private exact predecessor CAS for a future branded composer', async () => {
    const store = await source('../src/devnet/cappedInitialLiquidityStage0RunStateStore.ts');
    const readServiceStart = store.indexOf('export type CappedInitialLiquidityStage0RunStateReadService');
    const readServiceEnd = store.indexOf('\n}>;', readServiceStart) + 4;
    const sourceExportStart = store.indexOf('export function createPrismaCappedInitialLiquidityStage0RunStateReadService');
    const readService = store.slice(readServiceStart, readServiceEnd);

    expect(readServiceStart).toBeGreaterThanOrEqual(0);
    expect(readServiceEnd).toBeGreaterThan(readServiceStart);
    expect(sourceExportStart).toBeGreaterThan(readServiceStart);
    expect(readService).toContain('getRunState(');
    expect(readService).not.toMatch(/\b(?:append|transition|create|issue|revoke|expire)[A-Z]\w*\s*\(/);
    expect(store).toContain('async function _appendTrustedRunStateEvent(');
    expect(store).not.toContain('export function _appendTrustedRunStateEvent');
    expect(store).toContain('previous."revision" = ${current.revision}');
    expect(store).toContain('previous."snapshotDigest" = ${expected.snapshotDigest}');
    expect(store).toContain('previous."stateChangedAt" = ${currentStateChangedAt}');
    expect(store).toContain('ON CONFLICT ("runStateId", "revision") DO NOTHING');
    expect(store).toContain('ORDER BY event."revision" ASC');
    expect(store).not.toContain('FOR UPDATE OF approval');
    expect(store).toContain('WITH db_clock AS MATERIALIZED');
    expect(store).toContain('SELECT clock_timestamp()::timestamp(3) AS "now"');
    expect(store).toContain('CROSS JOIN db_clock');
    expect(store).toContain('db_clock."now" AS "databaseNow"');
    expect(store).not.toContain('async function databaseNow(');
    expect(store).toContain('function currentSnapshotFromRows(');
    expect(store).toContain("next.revision !== BigInt(index)");
    expect(store).toContain("next.revision !== 0n || next.state !== 'UNASSESSED'");
    expect(store).toContain('transitionCappedInitialLiquidityStage0RunState({');
    expect(store).not.toContain('LIMIT 2');

    const selectStart = store.indexOf('async function selectLatestRunStateEvents(');
    const selectEnd = store.indexOf('\n}\n\n/**\n * Strictly decode', selectStart);
    const readQuery = store.slice(selectStart, selectEnd);
    expect(selectStart).toBeGreaterThanOrEqual(0);
    expect(selectEnd).toBeGreaterThan(selectStart);
    expect(readQuery).not.toMatch(
      /AND event\."(?:projectWalletId|tenantId|candidateId|approvalId|approvalDigest|runId|projectWalletAddress)"\s*=\s*header\./,
    );
  });

  it('strictly decodes canonical JSON bigint strings and stays free of signing, RPC, custody, and network capability', async () => {
    const store = await source('../src/devnet/cappedInitialLiquidityStage0RunStateStore.ts');

    expect(store).toContain('function strictDecimalBigint(');
    expect(store).toContain('function decodeCanonicalSnapshotJson(');
    expect(store).toContain('serialized !== value ? null : snapshot');
    expect(store).toContain('snapshotMatchesEventProjection');
    expect(store).toContain('function approvalIsLiveForClean(');
    expect(store).toContain('function databaseNowFromRows(');
    expect(store).toContain('A future private composer must re-read and lock exact state/approval');
    expect(store).toContain("'RUN_STATE_APPROVAL_NOT_LIVE'");
    expect(store).not.toMatch(/from\s+['"][^'"]*(?:custody|execution|bot|service)[^'"]*['"]/i);
    expect(store).not.toMatch(/from\s+['"]@solana\//);
    expect(store).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage)\b/);
    expect(store).not.toMatch(/\b(?:sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(store).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
    expect(store).not.toMatch(/\bfetch\s*\(/);
    expect(store).not.toMatch(/\bDate\.now\b/);
  });
});
