import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

async function source(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

describe('capped Devnet Stage 0 run-readiness persistence contract', () => {
  it('adds an isolated durable schema with database-clock lifetime, tenant-wallet ownership, and monotonic terminal states', async () => {
    const schema = await source('../prisma/schema.prisma');
    const migration = await source('../prisma/migrations/20260815110000_stage0_run_readiness_ledger/migration.sql');
    const transitionClockMigration = await source(
      '../prisma/migrations/20260815120000_stage0_run_readiness_transition_clock/migration.sql',
    );

    expect(schema).toContain('model CappedDevnetStage0RunReadiness');
    expect(schema).toContain('stage0RunReadinessRecords CappedDevnetStage0RunReadiness[]');
    expect(schema).toContain('@@unique([projectWalletId, runId])');
    expect(schema).toContain('evidenceCanonicalJson String @db.Text');
    expect(schema).toContain('revocationCode       String?');

    expect(migration).toContain('CREATE TABLE "CappedDevnetStage0RunReadiness"');
    expect(migration).toContain('CappedDevnetStage0RunReadiness_projectWalletId_runId_key');
    expect(migration).toContain('"expiresAt" <= "issuedAt" + INTERVAL \'5 minutes\'');
    expect(migration).toContain('"assessedAt" >= "issuedAt" - INTERVAL \'1 minute\'');
    expect(migration).toContain('"state" = \'READY\'');
    expect(migration).toContain('"state" = \'REVOKED\'');
    expect(migration).toContain('"state" = \'EXPIRED\'');
    expect(migration).toContain('"stateChangedAt" = "issuedAt"');
    expect(migration).toContain('AND "revocationCode" IS NOT NULL');
    expect(migration).toContain('DURABLE_RUN_NO_LONGER_FRESH');
    expect(migration).toContain('DURABLE_RUN_NO_LONGER_CLEAN');
    expect(migration).toContain('PROJECT_WALLET_SCOPE_CHANGED');
    expect(migration).toContain('OPERATOR_REVOKED');

    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_database_clock_issuance"()');
    expect(migration).toContain('database_now := clock_timestamp()::timestamp(3)');
    expect(migration).toContain('NEW."issuedAt" < database_now - INTERVAL \'1 second\'');
    expect(migration).toContain('NEW."issuedAt" > database_now + INTERVAL \'1 second\'');
    expect(migration).toContain('CREATE TRIGGER "Stage0RunReadiness_database_clock_issuance"');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_immutable_scope"()');
    expect(migration).toContain('NEW."evidenceCanonicalJson" IS DISTINCT FROM OLD."evidenceCanonicalJson"');
    expect(migration).toContain('NEW."evidenceDigest" IS DISTINCT FROM OLD."evidenceDigest"');
    expect(migration).toContain('CREATE TRIGGER "Stage0RunReadiness_immutable_scope"');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_transition"()');
    expect(migration).toContain('OLD."state" = \'READY\'');
    expect(migration).toContain('clock_timestamp() < OLD."expiresAt"');
    expect(migration).toContain('clock_timestamp() >= OLD."expiresAt"');
    expect(migration).toContain('AND NEW."revocationCode" IS NOT NULL');
    expect(migration).toContain('durable and cannot be deleted');
    expect(migration).toContain('CREATE TRIGGER "Stage0RunReadiness_monotonic_transition"');
    expect(migration).toContain('CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_wallet_owner"()');
    expect(migration).toContain('wallet_tenant_id IS DISTINCT FROM NEW."tenantId"');
    expect(migration).toContain('wallet_public_key IS DISTINCT FROM NEW."projectWalletAddress"');
    expect(migration).toContain('wallet_tenant_status IS DISTINCT FROM \'ACTIVE\'');
    expect(migration).toContain('CREATE TRIGGER "Stage0RunReadiness_wallet_owner"');

    expect(transitionClockMigration).toContain(
      'CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_transition"()',
    );
    expect(transitionClockMigration).toContain('database_now := clock_timestamp()::timestamp(3)');
    expect(transitionClockMigration).toContain(
      'NEW."stateChangedAt" < database_now - INTERVAL \'1 second\'',
    );
    expect(transitionClockMigration).toContain(
      'NEW."stateChangedAt" > database_now + INTERVAL \'1 second\'',
    );
    expect(transitionClockMigration).toContain(
      'terminal transition must use a current database wall clock',
    );
    expect(transitionClockMigration).toContain('AND database_now < OLD."expiresAt"');
    expect(transitionClockMigration).toContain('AND database_now >= OLD."expiresAt"');
  });

  it('keeps issuance server-only, derives all authoritative receipt fields from the database clock, and uses exact CAS guards', async () => {
    const store = await source('../src/devnet/cappedInitialLiquidityStage0RunReadinessStore.ts');

    expect(store).toContain('export function createPrismaCappedInitialLiquidityStage0RunReadinessService');
    expect(store).toContain('class PrismaCappedInitialLiquidityStage0RunReadinessStore');
    expect(store).not.toContain('export class PrismaCappedInitialLiquidityStage0RunReadinessStore');
    expect(store).toContain('issueTrustedRunReadiness(');
    expect(store).toContain('getRunReadiness(');
    expect(store).toContain('revokeRunReadiness(');
    expect(store).toContain('expireRunReadiness(');
    expect(store).toContain('SELECT clock_timestamp()::timestamp(3) AS "now"');
    expect(store).toContain('function opaqueReadinessIdentifier');
    expect(store).toContain('issueCappedInitialLiquidityStage0RunReadiness');
    expect(store).toContain('persistenceForCappedInitialLiquidityStage0RunReadiness');
    expect(store).toContain('inspectCappedInitialLiquidityStage0RunReadiness');
    expect(store).toContain('FOR KEY SHARE OF wallet');
    expect(store).toContain('AND ${issuedAt} >= clock_timestamp()::timestamp(3) - INTERVAL \'1 second\'');
    expect(store).toContain('AND ${issuedAt} <= clock_timestamp()::timestamp(3) + INTERVAL \'1 second\'');
    expect(store).toContain('ON CONFLICT DO NOTHING');
    expect(store).toContain('AND readiness."state" = ${atomicWrite.expectedState}');
    expect(store).toContain('AND readiness."revision" = ${atomicWrite.expectedRevision}');
    expect(store).toContain('AND readiness."evidenceDigest" = ${atomicWrite.evidenceDigest}');
    expect(store).toContain('readiness."stateChangedAt" = readiness."issuedAt"');
    expect(store).toContain('readiness."expiresAt" > clock_timestamp()::timestamp(3)');
    expect(store).toContain('readiness."expiresAt" <= clock_timestamp()::timestamp(3)');
    expect(store).toContain('wallet."tenantId" = readiness."tenantId"');
    expect(store).toContain('wallet."publicKey" = readiness."projectWalletAddress"');
    expect(store.match(/tenant\."status" = 'ACTIVE'/g)).toHaveLength(4);

    const issueTrustedStart = store.indexOf('async issueTrusted(');
    const getStart = store.indexOf('async get(', issueTrustedStart);
    const issueTrusted = store.slice(issueTrustedStart, getStart);
    expect(issueTrusted.indexOf('selectOwnedActiveWallet(transaction, assessment)')).toBeLessThan(
      issueTrusted.indexOf('const now = await databaseNow(transaction)'),
    );

    const issueInputStart = store.indexOf('export type CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput');
    const lookupInputStart = store.indexOf('export type CappedInitialLiquidityStage0RunReadinessLookupInput');
    const issueInput = store.slice(issueInputStart, lookupInputStart);
    expect(issueInputStart).toBeGreaterThanOrEqual(0);
    expect(lookupInputStart).toBeGreaterThan(issueInputStart);
    expect(issueInput).toContain('projectWalletId: string');
    expect(issueInput).toContain('tenantId: string');
    expect(issueInput).toContain('runId: string');
    expect(issueInput).toContain('assessmentDigest: string');
    expect(issueInput).toContain('assessedAtUnixMs: bigint');
    expect(issueInput).not.toMatch(/\b(?:readinessId|projectWalletAddress|evidenceDigest|evidenceCanonicalJson|issuedAt|expiresAt)\s*:/);
  });

  it('does not import signer, RPC, custody, bot, or transaction-submission capability', async () => {
    const store = await source('../src/devnet/cappedInitialLiquidityStage0RunReadinessStore.ts');

    expect(store).not.toMatch(/from\s+['"][^'"]*(?:custody|execution|bot|service)[^'"]*['"]/i);
    expect(store).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage)\b/);
    expect(store).not.toMatch(/\b(?:sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(store).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
    expect(store).not.toMatch(/\bfetch\s*\(/);
  });
});
