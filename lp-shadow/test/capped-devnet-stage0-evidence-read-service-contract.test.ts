import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

async function source(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, import.meta.url), 'utf8');
}

describe('capped Devnet Stage 0 evidence read service contract', () => {
  it('uses one tagged SELECT-only snapshot to fetch complete unfiltered revision chains', async () => {
    const reader = await source('../src/devnet/cappedInitialLiquidityStage0EvidenceReadService.ts');
    const selectStart = reader.indexOf('async function selectExactEvidence(');
    const foundStart = reader.indexOf('\nfunction found(', selectStart);
    const select = reader.slice(selectStart, foundStart);

    expect(selectStart).toBeGreaterThanOrEqual(0);
    expect(foundStart).toBeGreaterThan(selectStart);
    expect(select.match(/\$queryRaw/g)).toHaveLength(1);
    expect(select).toContain('WITH db_clock AS MATERIALIZED');
    expect(select).toContain('clock_timestamp()::timestamp(3)');
    expect(select).toContain('FROM "CappedDevnetStage0RunState" AS header');
    expect(select).toContain('FROM "CappedDevnetStage0RunStateSnapshotEvent" AS event');
    expect(select).toContain('FROM "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent" AS event');
    expect(select).toContain('FROM "CappedDevnetStage0RunStateRunArtifactEvidenceEvent" AS event');
    expect(select.match(/ORDER BY event\."revision" ASC/g)).toHaveLength(3);
    expect(select).toContain('candidate."reviewedInputJson" AS "candidateReviewedInputJson"');
    expect(select).toContain('candidate."reviewedInputDigest" AS "candidateReviewedInputDigest"');
    expect(select).not.toMatch(/\b(?:FOR\s+(?:UPDATE|SHARE|KEY\s+SHARE)|INSERT|UPDATE|DELETE|MERGE)\b/i);
    expect(select).not.toMatch(
      /event\."(?:projectWalletId|tenantId|candidateId|approvalId|approvalDigest|runId|projectWalletAddress)"\s*=\s*header_rows\./,
    );
  });

  it('keeps public lookup and output advisory, sanitized, and separate from write/signing/RPC boundaries', async () => {
    const reader = await source('../src/devnet/cappedInitialLiquidityStage0EvidenceReadService.ts');
    const lookupStart = reader.indexOf('export type CappedInitialLiquidityStage0EvidenceLookupInput');
    const lookupEnd = reader.indexOf('\n}>;', lookupStart) + 4;
    const serviceStart = reader.indexOf('export type CappedInitialLiquidityStage0EvidenceReadService');
    const serviceEnd = reader.indexOf('\n}>;', serviceStart) + 4;
    const resultStart = reader.indexOf('export type CappedInitialLiquidityStage0EvidenceReadResult');
    const resultEnd = reader.indexOf('\n}>;', resultStart) + 4;
    const lookup = reader.slice(lookupStart, lookupEnd);
    const service = reader.slice(serviceStart, serviceEnd);
    const result = reader.slice(resultStart, resultEnd);

    expect(lookup).toContain('tenantId: string;');
    expect(lookup).toContain('projectWalletId: string;');
    expect(lookup).toContain('runId: string;');
    expect(lookup).not.toMatch(/(?:candidateId|approvalId)\s*:/);
    expect(service).toContain('getEvidence(');
    expect(service).not.toMatch(/\b(?:append|claim|issue|create|update|delete|transition)[A-Z]\w*\s*\(/);
    expect(result).toContain("executionAuthorization: 'NOT_GRANTED';");
    expect(result).toContain("signingAuthorization: 'NOT_GRANTED';");
    expect(result).toContain("broadcastAuthorization: 'NOT_GRANTED';");
    expect(result).not.toMatch(/(?:CanonicalJson|ArtifactReference|candidateId|approvalId)\s*:/);

    expect(reader).toContain('deserializeCappedInitialLiquidityStage0ReviewedCandidateInput');
    expect(reader).toContain('serializeCappedInitialLiquidityStage0ReviewedCandidateInput');
    expect(reader).toContain('rehydrateRunStateChain');
    expect(reader).toContain('rehydrateInventoryChain');
    expect(reader).toContain('rehydrateArtifactChain');
    expect(reader).toContain('CURRENT_INVENTORY_MISMATCH');
    expect(reader).not.toMatch(/from\s+['"][^'"\r\n]*(?:bot|service|custody|execution|rpc)[^'"\r\n]*['"]/i);
    expect(reader).not.toMatch(/from\s+['"]@solana\//);
    expect(reader).not.toMatch(/\b(?:PrismaClient|TransactionClient|getPrisma|\$executeRaw|\$transaction)\b/);
    expect(reader).not.toMatch(/\b(?:Connection|Keypair|signTransaction|partialSign|signMessage)\b/);
    expect(reader).not.toMatch(/\b(?:sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction|simulateTransaction)\b/);
    expect(reader).not.toMatch(/from\s+['"]node:(?:fs|http|https|net|tls|dgram|child_process)['"]/);
    expect(reader).not.toMatch(/\b(?:fetch|Date\.now|console)\b/);
  });
});
