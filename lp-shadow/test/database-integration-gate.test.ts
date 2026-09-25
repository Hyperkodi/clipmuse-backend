import { describe, expect, it } from 'vitest';
import {
  canRunLegacyDatabaseIntegrationTests,
  LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
  LEGACY_DATABASE_INTEGRATION_SCRATCH_PORT,
} from './helpers/databaseIntegration.js';

const scratchDatabaseName = `${LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER}_20260815`;
const scratchUrl =
  `postgresql://user:password@127.0.0.1:${LEGACY_DATABASE_INTEGRATION_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`;

describe('legacy database integration test gate', () => {
  it('does not treat a configured database URL as permission to mutate it', () => {
    expect(canRunLegacyDatabaseIntegrationTests({ DATABASE_URL: scratchUrl })).toBe(false);
  });

  it('requires the operator opt-in and matching marker independently', () => {
    expect(
      canRunLegacyDatabaseIntegrationTests({
        DATABASE_URL: scratchUrl,
        LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
      }),
    ).toBe(false);
    expect(
      canRunLegacyDatabaseIntegrationTests({
        DATABASE_URL: scratchUrl,
        LP_SHADOW_DATABASE_TEST_MARKER: LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
      }),
    ).toBe(false);
  });

  it('rejects an explicitly marked non-scratch database', () => {
    expect(
      canRunLegacyDatabaseIntegrationTests({
        DATABASE_URL: 'postgresql://user:password@127.0.0.1:5432/production',
        LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
        LP_SHADOW_DATABASE_TEST_MARKER: LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
      }),
    ).toBe(false);
  });

  it('rejects a remotely hosted scratch-named database even with explicit opt-in', () => {
    expect(
      canRunLegacyDatabaseIntegrationTests({
        DATABASE_URL: `postgresql://user:password@aws-0-ca-central-1.pooler.supabase.com:5432/${LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER}`,
        LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
        LP_SHADOW_DATABASE_TEST_MARKER: LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
      }),
    ).toBe(false);
  });

  it('rejects remote, DNS-loopback, non-numeric-loopback, and wrong-port URLs', () => {
    for (const host of ['db.example.test', 'localhost', '127.0.0.2', '[::1]', '127.0.0.1.example.test']) {
      expect(
        canRunLegacyDatabaseIntegrationTests({
          DATABASE_URL: `postgresql://user:password@${host}:${LEGACY_DATABASE_INTEGRATION_SCRATCH_PORT}/${scratchDatabaseName}?schema=public`,
          LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
          LP_SHADOW_DATABASE_TEST_MARKER: LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
        }),
      ).toBe(false);
    }
    expect(
      canRunLegacyDatabaseIntegrationTests({
        DATABASE_URL: `postgresql://user:password@127.0.0.1:5432/${scratchDatabaseName}?schema=public`,
        LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
        LP_SHADOW_DATABASE_TEST_MARKER: LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
      }),
    ).toBe(false);
  });

  it('requires the marker to be in a PostgreSQL database name, not merely the URL', () => {
    expect(
      canRunLegacyDatabaseIntegrationTests({
        DATABASE_URL: `https://example.test/${LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER}`,
        LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
        LP_SHADOW_DATABASE_TEST_MARKER: LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
      }),
    ).toBe(false);
  });

  it('does not accept the separate Stage 0 approval-store scratch marker', () => {
    expect(
      canRunLegacyDatabaseIntegrationTests({
        DATABASE_URL: 'postgresql://user:password@127.0.0.1:5432/stage0_approval_scratch',
        LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
        LP_SHADOW_DATABASE_TEST_MARKER: 'stage0_approval_scratch',
      }),
    ).toBe(false);
  });

  it('rejects loose or nested database-name matches', () => {
    for (const databaseName of [
      LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
      `prod_${scratchDatabaseName}`,
      `${scratchDatabaseName}_copy`,
      `${scratchDatabaseName}/extra`,
    ]) {
      expect(
        canRunLegacyDatabaseIntegrationTests({
          DATABASE_URL: `postgresql://user:password@127.0.0.1:${LEGACY_DATABASE_INTEGRATION_SCRATCH_PORT}/${databaseName}?schema=public`,
          LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
          LP_SHADOW_DATABASE_TEST_MARKER: LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
        }),
      ).toBe(false);
    }
  });

  it('rejects PostgreSQL query or hash values that could alter the connection target', () => {
    for (const databaseUrl of [
      `${scratchUrl}&host=db.example.test`,
      `${scratchUrl}&port=5432`,
      `${scratchUrl}&connection_limit=1`,
      `postgresql://user:password@127.0.0.1:${LEGACY_DATABASE_INTEGRATION_SCRATCH_PORT}/${scratchDatabaseName}?schema=public&schema=public`,
      `${scratchUrl}#db.example.test`,
    ]) {
      expect(
        canRunLegacyDatabaseIntegrationTests({
          DATABASE_URL: databaseUrl,
          LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
          LP_SHADOW_DATABASE_TEST_MARKER: LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
        }),
      ).toBe(false);
    }
  });

  it('allows only an explicitly opted-in numeric-loopback local-Docker scratch URL', () => {
    expect(
      canRunLegacyDatabaseIntegrationTests({
        DATABASE_URL: scratchUrl,
        LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS: 'true',
        LP_SHADOW_DATABASE_TEST_MARKER: LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER,
      }),
    ).toBe(true);
  });
});
