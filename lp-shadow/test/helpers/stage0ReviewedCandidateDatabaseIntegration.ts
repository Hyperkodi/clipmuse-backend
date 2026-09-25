/**
 * Explicit opt-in gate for the reviewed-candidate Prisma integration suite.
 *
 * The suite intentionally leaves immutable audit rows behind, so it may only
 * target the disposable database in the local Docker test lab. A matching
 * name alone is not enough: the URL must use numeric loopback (never DNS
 * `localhost`), the fixed local Docker port, and the exact date-suffixed
 * scratch database name. PostgreSQL query options can alter an authority
 * component, so only the schema query is accepted.
 */
export const STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_MARKER = 'stage0_candidate_scratch';
export const STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT = '55433';

const SCRATCH_DATABASE_NAME_PATTERN = new RegExp(
  `^${STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_MARKER}_[0-9]{8}$`,
);

type Environment = Record<string, string | undefined>;

export function canRunStage0ReviewedCandidateDatabaseIntegrationTests(
  env: Environment = process.env,
): boolean {
  const databaseUrl = env.DATABASE_URL;
  if (
    typeof databaseUrl !== 'string' ||
    databaseUrl.trim().length === 0 ||
    env.LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS !== 'true' ||
    env.LP_SHADOW_DATABASE_TEST_MARKER !== STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_MARKER
  ) {
    return false;
  }

  try {
    const parsed = new URL(databaseUrl);
    if (
      (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.port !== STAGE0_REVIEWED_CANDIDATE_DATABASE_SCRATCH_PORT ||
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
