/**
 * Explicit opt-in gate for the Stage 0 run-readiness Prisma integration suite.
 *
 * The receipt ledger is intentionally immutable, so successful test rows are
 * left for an entire disposable local database to discard. A matching name is
 * not enough: the URL must name the numeric-loopback local Docker endpoint
 * and one exact date-suffixed scratch database. PostgreSQL connection options
 * can override an authority component, so only the schema query is accepted.
 */
export const STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER = 'stage0_run_readiness_scratch';
export const STAGE0_RUN_READINESS_DATABASE_SCRATCH_PORT = '55433';

// The date suffix makes the disposable database explicit while preventing a
// production database that merely contains the marker from opting in.
const SCRATCH_DATABASE_NAME_PATTERN = new RegExp(
  `^${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}_[0-9]{8}$`,
);

type Environment = Record<string, string | undefined>;

function isApprovedLoopbackHost(hostname: string): boolean {
  return hostname === '127.0.0.1';
}

export function canRunStage0RunReadinessDatabaseIntegrationTests(
  env: Environment = process.env,
): boolean {
  const databaseUrl = env.DATABASE_URL;
  if (
    typeof databaseUrl !== 'string' ||
    databaseUrl.trim().length === 0 ||
    env.LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS !== 'true' ||
    env.LP_SHADOW_DATABASE_TEST_MARKER !== STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER
  ) {
    return false;
  }

  try {
    const parsed = new URL(databaseUrl);
    if (
      (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
      !isApprovedLoopbackHost(parsed.hostname) ||
      parsed.port !== STAGE0_RUN_READINESS_DATABASE_SCRATCH_PORT ||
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
