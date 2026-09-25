import { describe, expect, it } from 'vitest';
import {
  canRunStage0ApprovalDatabaseIntegrationTests,
  STAGE0_APPROVAL_DATABASE_SCRATCH_MARKER,
  STAGE0_APPROVAL_DATABASE_SCRATCH_PORT,
} from './helpers/stage0ApprovalDatabaseIntegration.js';

const scratchDatabaseName = `${STAGE0_APPROVAL_DATABASE_SCRATCH_MARKER}_20260815`;
const scratchUrl =
  `postgresql://user:password@127.0.0.1:${STAGE0_APPROVAL_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`;

function optedInEnvironment(databaseUrl: string): Record<string, string> {
  return {
    DATABASE_URL: databaseUrl,
    LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
    LP_SHADOW_DATABASE_TEST_MARKER: STAGE0_APPROVAL_DATABASE_SCRATCH_MARKER,
  };
}

describe('Stage 0 approval-store database integration test gate', () => {
  it('does not treat a configured database URL as permission to mutate it', () => {
    expect(canRunStage0ApprovalDatabaseIntegrationTests({ DATABASE_URL: scratchUrl })).toBe(false);
  });

  it('requires the exact approval marker and date-suffixed scratch database name', () => {
    expect(canRunStage0ApprovalDatabaseIntegrationTests({
      ...optedInEnvironment(scratchUrl),
      LP_SHADOW_DATABASE_TEST_MARKER: 'stage0_candidate_scratch',
    })).toBe(false);
    for (const databaseName of [
      STAGE0_APPROVAL_DATABASE_SCRATCH_MARKER,
      `prod_${scratchDatabaseName}`,
      `${scratchDatabaseName}_copy`,
      `${scratchDatabaseName}/extra`,
    ]) {
      expect(canRunStage0ApprovalDatabaseIntegrationTests(
        optedInEnvironment(
          `postgresql://user:password@127.0.0.1:${STAGE0_APPROVAL_DATABASE_SCRATCH_PORT}/${databaseName}?schema=public`,
        ),
      )).toBe(false);
    }
  });

  it('rejects remote, DNS-loopback, wrong-port, or non-PostgreSQL URLs even with opt-in', () => {
    for (const databaseUrl of [
      `postgresql://user:password@db.example.test:${STAGE0_APPROVAL_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`,
      `postgresql://user:password@localhost:${STAGE0_APPROVAL_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`,
      `postgresql://user:password@127.0.0.1:5432/${scratchDatabaseName}?schema=public`,
      `https://127.0.0.1:${STAGE0_APPROVAL_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`,
    ]) {
      expect(canRunStage0ApprovalDatabaseIntegrationTests(
        optedInEnvironment(databaseUrl),
      )).toBe(false);
    }
  });

  it('rejects PostgreSQL query or hash values that could alter the connection target', () => {
    for (const databaseUrl of [
      `${scratchUrl}&host=db.example.test`,
      `${scratchUrl}&port=5432`,
      `${scratchUrl}&connection_limit=1`,
      `postgresql://user:password@127.0.0.1:${STAGE0_APPROVAL_DATABASE_SCRATCH_PORT}/${scratchDatabaseName}?schema=public&schema=public`,
      `${scratchUrl}#db.example.test`,
    ]) {
      expect(canRunStage0ApprovalDatabaseIntegrationTests(
        optedInEnvironment(databaseUrl),
      )).toBe(false);
    }
  });

  it('allows only the explicit numeric-loopback local-Docker scratch URL', () => {
    expect(canRunStage0ApprovalDatabaseIntegrationTests(
      optedInEnvironment(scratchUrl),
    )).toBe(true);
  });
});
