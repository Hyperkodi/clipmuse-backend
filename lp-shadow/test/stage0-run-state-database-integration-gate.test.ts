import { describe, expect, it } from 'vitest';
import {
  canRunStage0RunStateDatabaseIntegrationTests,
  STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER,
} from './helpers/stage0RunStateDatabaseIntegration.js';

const loopbackScratchUrl =
  `postgresql://user:password@127.0.0.1:55433/${STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER}_20260815?schema=public`;

function optedInEnvironment(databaseUrl: string): Record<string, string> {
  return {
    DATABASE_URL: databaseUrl,
    LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
    LP_SHADOW_DATABASE_TEST_MARKER: STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER,
  };
}

describe('run-state database integration test gate', () => {
  it('does not treat a configured URL as permission to create immutable event rows', () => {
    expect(canRunStage0RunStateDatabaseIntegrationTests({
      DATABASE_URL: loopbackScratchUrl,
    })).toBe(false);
  });

  it('requires the exact marker and date-suffixed scratch database name', () => {
    expect(canRunStage0RunStateDatabaseIntegrationTests({
      ...optedInEnvironment(loopbackScratchUrl),
      LP_SHADOW_DATABASE_TEST_MARKER: 'stage0_run_readiness_scratch',
    })).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment('postgresql://user:password@127.0.0.1:55433/not_a_scratch_database?schema=public'),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(
        `postgresql://user:password@127.0.0.1:55433/prod_${STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER}_20260815?schema=public`,
      ),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(
        `postgresql://user:password@127.0.0.1:55433/${STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER}_20260815_copy?schema=public`,
      ),
    )).toBe(false);
  });

  it('rejects remote, localhost, wrong-port, non-PostgreSQL, query override, and hash URLs', () => {
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(`postgresql://user:password@db.example.test:5432/${STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER}_20260815?schema=public`),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(`postgresql://user:password@localhost:55433/${STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER}_20260815?schema=public`),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(`postgresql://user:password@127.0.0.1:5432/${STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER}_20260815?schema=public`),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(`https://127.0.0.1:55433/${STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER}_20260815?schema=public`),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(`${loopbackScratchUrl}&host=db.example.test`),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(`${loopbackScratchUrl}&port=5432`),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(`${loopbackScratchUrl}&connection_limit=1`),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(`${loopbackScratchUrl}&schema=public`),
    )).toBe(false);
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(`${loopbackScratchUrl}#remote.example.test`),
    )).toBe(false);
  });

  it('allows only the exact dedicated numeric-loopback scratch database', () => {
    expect(canRunStage0RunStateDatabaseIntegrationTests(
      optedInEnvironment(loopbackScratchUrl),
    )).toBe(true);
  });
});
