/**
 * Guard destructive legacy database suites behind an operator's explicit,
 * scratch-only opt-in. A populated `.env` is normal for local development and
 * must never make `pnpm test` truncate it merely because another module loads
 * dotenv during test collection.
 *
 * This marker intentionally differs from the Stage 0 approval-store marker:
 * the broad legacy suites truncate shared tables, so they must not run against
 * the narrow Stage 0 scratch database in the same test command. The only
 * accepted target is the numeric-loopback local Docker endpoint and an exact,
 * date-suffixed scratch database name; `localhost` is deliberately rejected
 * because DNS can resolve it outside the local Docker boundary.
 */
export const LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER = 'lp_shadow_integration_scratch';
export const LEGACY_DATABASE_INTEGRATION_SCRATCH_PORT = '55433';

const SCRATCH_DATABASE_NAME_PATTERN = new RegExp(
  `^${LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER}_[0-9]{8}$`,
);

type Environment = Record<string, string | undefined>;

export function canRunLegacyDatabaseIntegrationTests(env: Environment = process.env): boolean {
  const databaseUrl = env.DATABASE_URL;
  if (
    typeof databaseUrl !== 'string' ||
    databaseUrl.trim().length === 0 ||
    env.LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS !== 'true' ||
    env.LP_SHADOW_DATABASE_TEST_MARKER !== LEGACY_DATABASE_INTEGRATION_SCRATCH_MARKER
  ) {
    return false;
  }

  try {
    const parsed = new URL(databaseUrl);
    if (
      (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.port !== LEGACY_DATABASE_INTEGRATION_SCRATCH_PORT ||
      parsed.search !== '?schema=public' ||
      parsed.hash.length !== 0
    ) {
      return false;
    }
    const databaseName = parsed.pathname.slice(1);
    return !databaseName.includes('/') && SCRATCH_DATABASE_NAME_PATTERN.test(databaseName);
  } catch {
    return false;
  }
}
