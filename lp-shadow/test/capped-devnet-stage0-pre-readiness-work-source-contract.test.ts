import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

async function source(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

describe('private Stage 0 pre-readiness work source contract', () => {
  it('uses one fixed no-argument, parameterized, read-only lookup with the exact durable links', async () => {
    const workSource = await source('../src/devnet/cappedInitialLiquidityStage0PreReadinessWorkSource.ts');
    const selectStart = workSource.indexOf('async function selectExactPreReadinessWork(');
    const factoryStart = workSource.indexOf('export function createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource(');
    const select = workSource.slice(selectStart, factoryStart);

    expect(selectStart).toBeGreaterThanOrEqual(0);
    expect(factoryStart).toBeGreaterThan(selectStart);
    expect(select.match(/\$queryRaw/g)).toHaveLength(1);
    expect(select.match(/\bSELECT\b/g)).toHaveLength(2);
    expect(select).toContain('FROM "CappedDevnetStage0ReviewedCandidate" AS candidate');
    expect(select).toContain('INNER JOIN "CappedDevnetStage0Approval" AS approval');
    expect(select).toContain('approval."approvalId" = candidate."issuedApprovalId"');
    expect(select).toContain('INNER JOIN "ProjectWallet" AS wallet');
    expect(select).toContain('INNER JOIN "Tenant" AS tenant');
    expect(select).toContain('WITH clock AS MATERIALIZED');
    expect(select).toContain('clock_timestamp()::timestamp(3)');
    expect(select).toContain('CROSS JOIN clock');
    expect(select).toContain('candidate."state" = \'ISSUED\'');
    expect(select).toContain('candidate."revision" = 2');
    expect(select).toContain('candidate."failureCode" IS NULL');
    expect(select).toContain('approval."state" = \'PENDING\'');
    expect(select).toContain('approval."revision" = 0');
    expect(select).toContain('approval."consumptionId" IS NULL');
    expect(select).toContain('approval."failureCode" IS NULL');
    expect(select).toContain('approval."expiresAt" > clock."now"');
    expect(select).toContain('wallet."tenantId" = candidate."approvedByTenantId"');
    expect(select).toContain('wallet."publicKey" = candidate."projectWalletAddress"');
    expect(select).toContain('tenant."status" = \'ACTIVE\'');
    expect(select).toContain('LIMIT 2');
    expect(select).not.toMatch(/\b(?:ORDER\s+BY|FOR\s+UPDATE|CROSS\s+JOIN\s+LATERAL)\b/i);
    expect(select).not.toContain('CappedDevnetStage0RunReadiness');
    expect(select).not.toContain('CappedDevnetStage0RunState');

    expect(workSource).toContain('async loadTrustedStage0PreReadinessWork():');
    expect(workSource).toContain('if (!Array.isArray(rows) || rows.length !== 1)');
    expect(workSource).toContain('locatorFrom(locatorInput)');
    expect(workSource).toContain('const trustedPreReadinessWorkResults = new WeakSet<object>();');
    expect(workSource).toContain('const trustedPreReadinessWorkScopes = new WeakMap<');
  });

  it('remains an unwired read-only boundary with no readiness, state, mutation, signer, RPC, issuer, or raw-artifact surface', async () => {
    const workSource = await source('../src/devnet/cappedInitialLiquidityStage0PreReadinessWorkSource.ts');

    expect(workSource).not.toMatch(/from\s+['"][^'"]*(?:bot|service|custody|execution|rpc|solana)[^'"]*['"]/i);
    expect(workSource).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
    expect(workSource).not.toMatch(/\b(?:RunReadiness|RunState|CappedDevnetStage0RunReadiness|CappedDevnetStage0RunState)\b/);
    expect(workSource).not.toMatch(/\b(?:getPrisma|new\s+PrismaClient|\$executeRaw|\$transaction|findFirst|create\(|update\(|delete\(|upsert\()\b/);
    expect(workSource).not.toMatch(/\bissueCappedInitialLiquidityStage0[A-Za-z]+\b/);
    expect(workSource).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(workSource).not.toMatch(/\b(?:fetch|Date\.now|console)\b/);
    expect(workSource).not.toMatch(/\b(?:plan|observed|priorReview)\s*:/);

    const publicSources = await Promise.all([
      source('../src/bot/bot.ts'),
      source('../src/bot/main.ts'),
      source('../src/service/api.ts'),
      source('../src/service/index.ts'),
      source('../src/service/stage0Approval.ts'),
      source('../src/service/types.ts'),
    ]);
    for (const publicSource of publicSources) {
      expect(publicSource).not.toContain('cappedInitialLiquidityStage0PreReadinessWorkSource');
      expect(publicSource).not.toContain('createPrismaCappedInitialLiquidityStage0PreReadinessWorkSource');
    }
  });
});
