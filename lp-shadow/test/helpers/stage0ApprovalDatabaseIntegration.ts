/**
 * Explicit opt-in gate for the Stage 0 approval-store Prisma integration
 * suite. The suite creates and deletes only its own rows, but it must still
 * never connect merely because dotenv supplied a DATABASE_URL.
 *
 * The allowed target is intentionally one narrow local Docker address:
 * numeric loopback at the fixed port, a single exact date-suffixed scratch
 * database name, and only Prisma's public-schema query. `localhost` is not
 * accepted because its DNS resolution is not a sufficient local-only proof.
 */
export const STAGE0_APPROVAL_DATABASE_SCRATCH_MARKER = 'stage0_approval_scratch';
export const STAGE0_APPROVAL_DATABASE_SCRATCH_PORT = '55433';

const SCRATCH_DATABASE_NAME_PATTERN = new RegExp(
  `^${STAGE0_APPROVAL_DATABASE_SCRATCH_MARKER}_[0-9]{8}$`,
);

type Environment = Record<string, string | undefined>;

export function canRunStage0ApprovalDatabaseIntegrationTests(
  env: Environment = process.env,
): boolean {
  const databaseUrl = env.DATABASE_URL;
  if (
    typeof databaseUrl !== 'string' ||
    databaseUrl.trim().length === 0 ||
    env.LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS !== 'true' ||
    env.LP_SHADOW_DATABASE_TEST_MARKER !== STAGE0_APPROVAL_DATABASE_SCRATCH_MARKER
  ) {
    return false;
  }

  try {
    const parsed = new URL(databaseUrl);
    if (
      (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.port !== STAGE0_APPROVAL_DATABASE_SCRATCH_PORT ||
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
