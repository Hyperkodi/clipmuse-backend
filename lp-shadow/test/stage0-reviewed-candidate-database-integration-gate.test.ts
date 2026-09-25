import { describe, expect, it } from 'vitest';
import {
  canRunStage0ReviewedCandidateDatabaseIntegrationTests,
  STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_MARKER,
  STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT,
} from './helpers/stage0ReviewedCandidateDatabaseIntegration.js';

const scratchDatabaseName = `${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_MARKER}_20260815`;
const loopbackScratchUrl =
  `postgresql://user:password@127.0.0.1:${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`;

function optedInEnvironment(databaseUrl: string): Record<string, string> {
  return {
    DATABASE_URL: databaseUrl,
    LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
    LP_SHADOW_DATABASE_TEST_MARKER: STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_MARKER,
  };
}

describe('reviewed-candidate database integration test gate', () => {
  it('does not treat a configured URL as permission to create immutable test rows', () => {
    expect(canRunStage0ReviewedCandidateDatabaseIntegrationTests({
      DATABASE_URL: loopbackScratchUrl,
    })).toBe(false);
  });

  it('requires the exact candidate marker and date-suffixed scratch database name', () => {
    expect(canRunStage0ReviewedCandidateDatabaseIntegrationTests({
      ...optedInEnvironment(loopbackScratchUrl),
      LP_SHADOW_DATABASE_TEST_MARKER: 'stage0_approval_scratch',
    })).toBe(false);
    expect(canRunStage0ReviewedCandidateDatabaseIntegrationTests(
      optedInEnvironment(`postgresql://user:password@127.0.0.1:${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT}/not_a_scratch_database?schema=public`),
    )).toBe(false);
    for (const databaseName of [
      STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_MARKER,
      `prod_${scratchDatabaseName}`,
      `${scratchDatabaseName}_copy`,
      `${scratchDatabaseName}/extra`,
    ]) {
      expect(canRunStage0ReviewedCandidateDatabaseIntegrationTests(
        optedInEnvironment(
          `postgresql://user:password@127.0.0.1:${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT}/${databaseName}?schema=public`,
        ),
      )).toBe(false);
    }
  });

  it('rejects remote, DNS-loopback, wrong-port, or non-PostgreSQL URLs even if every marker is set', () => {
    for (const databaseUrl of [
      `postgresql://user:password@db.example.test:${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`,
      `postgresql://user:password@localhost:${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`,
      `postgresql://user:password@127.0.0.1:5432/${scratchDatabaseName}?schema=public`,
      `https://127.0.0.1:${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`,
    ]) {
      expect(canRunStage0ReviewedCandidateDatabaseIntegrationTests(
        optedInEnvironment(databaseUrl),
      )).toBe(false);
    }
  });

  it('rejects PostgreSQL query or hash values that could alter the connection target', () => {
    for (const databaseUrl of [
      `${loopbackScratchUrl}&host=db.example.test`,
      `${loopbackScratchUrl}&port=5432`,
      `${loopbackScratchUrl}&connection_limit=1`,
      `postgresql://user:password@127.0.0.1:${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public&schema=public`,
      `${loopbackScratchUrl}#db.example.test`,
    ]) {
      expect(canRunStage0ReviewedCandidateDatabaseIntegrationTests(
        optedInEnvironment(databaseUrl),
      )).toBe(false);
    }
  });

  it('allows only the explicit numeric-loopback local-Docker scratch URL', () => {
    expect(canRunStage0ReviewedCandidateDatabaseIntegrationTests(
      optedInEnvironment(loopbackScratchUrl),
    )).toBe(true);
  });
});
