import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

async function source(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

describe('private Stage 0 pre-sign work source contract', () => {
  it('uses one fixed no-argument, parameterized, read-only lookup with exact durable joins', async () => {
    const workSource = await source('../src/devnet/cappedInitialLiquidityStage0PreSignWorkSource.ts');
    const selectStart = workSource.indexOf('async function selectExactPreSignWork(');
    const factoryStart = workSource.indexOf('export function createPrismaCappedInitialLiquidityStage0PreSignWorkSource(');
    const select = workSource.slice(selectStart, factoryStart);

    expect(selectStart).toBeGreaterThanOrEqual(0);
    expect(factoryStart).toBeGreaterThan(selectStart);
    expect(select.match(/\$queryRaw/g)).toHaveLength(1);
    // The materialized one-row clock sample is part of this one tagged query,
    // not a second round trip. `$queryRaw` is the enforced single-query boundary.
    expect(select.match(/\bSELECT\b/g)).toHaveLength(2);
    expect(select).toContain('FROM "CappedDevnetStage0ReviewedCandidate" AS candidate');
    expect(select).toContain('INNER JOIN "CappedDevnetStage0Approval" AS approval');
    expect(select).toContain('approval."approvalId" = candidate."issuedApprovalId"');
    expect(select).toContain('INNER JOIN "CappedDevnetStage0RunReadiness" AS readiness');
    expect(select).toContain('INNER JOIN "ProjectWallet" AS wallet');
    expect(select).toContain('INNER JOIN "Tenant" AS tenant');
    expect(select).toContain('WITH clock AS MATERIALIZED');
    expect(select).toContain('clock_timestamp()::timestamp(3)');
    expect(select).toContain('CROSS JOIN clock');
    expect(select).not.toContain('CROSS JOIN LATERAL');
    expect(select).toContain('candidate."state" = \'ISSUED\'');
    expect(select).toContain('candidate."revision" = 2');
    expect(select).toContain('candidate."failureCode" IS NULL');
    expect(select).toContain('approval."state" = \'PENDING\'');
    expect(select).toContain('approval."revision" = 0');
    expect(select).toContain('approval."consumptionId" IS NULL');
    expect(select).toContain('approval."failureCode" IS NULL');
    expect(select).toContain('approval."expiresAt" > clock."now"');
    expect(select).toContain('readiness."state" = \'READY\'');
    expect(select).toContain('readiness."revision" = 0');
    expect(select).toContain('readiness."revocationCode" IS NULL');
    expect(select).toContain('readiness."expiresAt" > clock."now"');
    expect(select).toContain('readiness."expiresAt" >= approval."expiresAt"');
    expect(select).toContain('tenant."status" = \'ACTIVE\'');
    expect(select).toContain('LIMIT 2');
    expect(select).not.toMatch(/\b(?:ORDER\s+BY|FOR\s+UPDATE)\b/i);

    expect(workSource).toContain('async loadTrustedStage0PreSignWork():');
    expect(workSource).toContain('if (rows.length !== 1) return null;');
    expect(workSource).toContain('locatorFrom(locatorInput)');
    expect(workSource).toContain('Object.freeze({\n    candidateId: value.candidateId');
  });

  it('remains an unwired read-only source with no mutation, claim, signer, RPC, sender, or client-construction surface', async () => {
    const workSource = await source('../src/devnet/cappedInitialLiquidityStage0PreSignWorkSource.ts');

    expect(workSource).not.toMatch(/from\s+['"][^'"]*(?:bot|service|custody|execution|rpc|solana)[^'"]*['"]/i);
    expect(workSource).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
    expect(workSource).not.toMatch(/\b(?:getPrisma|new\s+PrismaClient|\$executeRaw|\$transaction|findFirst|create\(|update\(|delete\(|upsert\()\b/);
    expect(workSource).not.toMatch(/\b(?:claimCappedInitialLiquidityStage0Approval|consumeCappedInitialLiquidityStage0Approval|failCappedInitialLiquidityStage0Approval|revokeCappedInitialLiquidityStage0RunReadiness|expireCappedInitialLiquidityStage0RunReadiness)\b/);
    expect(workSource).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
    expect(workSource).not.toMatch(/\b(?:fetch|Date\.now|console)\b/);
    expect(workSource).not.toContain('ReviewedCandidateStore');

    const preSignReadiness = await source('../src/devnet/cappedInitialLiquidityStage0PreSignReadiness.ts');
    expect(preSignReadiness).not.toContain("from './cappedInitialLiquidityStage0PreSignWorkSource.js'");
    expect(preSignReadiness).not.toContain('../generated/prisma');
  });

  it('is not exposed through the bot or ordinary service facades', async () => {
    const sources = await Promise.all([
      source('../src/bot/bot.ts'),
      source('../src/bot/main.ts'),
      source('../src/service/api.ts'),
      source('../src/service/index.ts'),
      source('../src/service/stage0Approval.ts'),
      source('../src/service/types.ts'),
    ]);
    for (const facade of sources) {
      expect(facade).not.toContain('cappedInitialLiquidityStage0PreSignWorkSource');
      expect(facade).not.toContain('createPrismaCappedInitialLiquidityStage0PreSignWorkSource');
    }
  });
});
