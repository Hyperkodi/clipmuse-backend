import { describe, expect, it } from 'vitest';
import {
  canRunStage0RunReadinessDatabaseIntegrationTests,
  STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER,
} from './helpers/stage0RunReadinessDatabaseIntegration.js';

const loopbackScratchUrl =
  `postgresql://user:password@127.0.0.1:55433/${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}_20260815?schema=public`;

function optedInEnvironment(databaseUrl: string): Record<string, string> {
  return {
    DATABASE_URL: databaseUrl,
    LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
    LP_SHADOW_DATABASE_TEST_MARKER: STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER,
  };
}

describe('run-readiness database integration test gate', () => {
  it('does not treat a configured URL as permission to create immutable test rows', () => {
    expect(canRunStage0RunReadinessDatabaseIntegrationTests({
      DATABASE_URL: loopbackScratchUrl,
    })).toBe(false);
  });

  it('requires the exact readiness marker and exact scratch database name', () => {
    expect(canRunStage0RunReadinessDatabaseIntegrationTests({
      ...optedInEnvironment(loopbackScratchUrl),
      LP_SHADOW_DATABASE_TEST_MARKER: 'stage0_candidate_scratch',
    })).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment('postgresql://user:password@127.0.0.1:55433/not_a_scratch_database'),
    )).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(
        `postgresql://user:password@127.0.0.1:55433/prod_${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}_20260815`,
      ),
    )).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(
        `postgresql://user:password@127.0.0.1:55433/${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}_20260815_copy`,
      ),
    )).toBe(false);
  });

  it('rejects remote, non-numeric-loopback, wrong-port, or non-PostgreSQL URLs even when every marker is set', () => {
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(`postgresql://user:password@db.example.test:5432/${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}`),
    )).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(`https://localhost/${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}`),
    )).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(
        `postgresql://user:password@localhost:55433/${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}_20260815`,
      ),
    )).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(
        `postgresql://user:password@127.0.0.1:5432/${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}_20260815`,
      ),
    )).toBe(false);
  });

  it('rejects PostgreSQL query or hash values that could alter the connection target', () => {
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(`${loopbackScratchUrl}&host=db.example.test`),
    )).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(`${loopbackScratchUrl}&port=5432`),
    )).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(`${loopbackScratchUrl}&connection_limit=1`),
    )).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(
        `postgresql://user:password@127.0.0.1:55433/${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}_20260815?schema=public&schema=public`,
      ),
    )).toBe(false);
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(`${loopbackScratchUrl}#remote.example.test`),
    )).toBe(false);
  });

  it('allows only the numeric-loopback dedicated scratch database pattern', () => {
    expect(canRunStage0RunReadinessDatabaseIntegrationTests(
      optedInEnvironment(loopbackScratchUrl),
    )).toBe(true);
  });
});
