/**
 * Explicit opt-in gate for the append-only Stage 0 run-state integration
 * suite. The suite writes immutable test evidence and performs no cleanup, so
 * it may run only against one disposable numeric-loopback Docker database.
 * PostgreSQL URL query options can override connection authority; therefore
 * the raw query must be exactly `schema=public`.
 */
export const STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER = 'stage0_run_state_scratch';
export const STAGE0_RUN_STATE_DATABASE_SCRATCH_PORT = '55433';

const SCRATCH_DATABASE_NAME_PATTERN = new RegExp(
  `^${STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER}_[0-9]{8}$`,
);

type Environment = Record<string, string | undefined>;

export function canRunStage0RunStateDatabaseIntegrationTests(
  env: Environment = process.env,
): boolean {
  const databaseUrl = env.DATABASE_URL;
  if (
    typeof databaseUrl !== 'string' ||
    databaseUrl.trim().length === 0 ||
    env.LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS !== 'true' ||
    env.LP_SHADOW_DATABASE_TEST_MARKER !== STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER
  ) {
    return false;
  }
  try {
    const parsed = new URL(databaseUrl);
    if (
      (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.port !== STAGE0_RUN_STATE_DATABASE_SCRATCH_PORT ||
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
