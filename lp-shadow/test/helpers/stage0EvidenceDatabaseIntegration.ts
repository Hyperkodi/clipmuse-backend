/**
 * Explicit opt-in gate for the append-only Stage 0 evidence-ledger
 * integration suite. Successful cases intentionally leave immutable rows in
 * place, so this may target only one named disposable local Docker database.
 * PostgreSQL URL query values can change connection authority; the raw query
 * is therefore restricted to exactly `schema=public`.
 */
export const STAGE0_EVIDENCE_DATABASE_SCRATCH_MARKER = 'stage0_evidence_scratch';
export const STAGE0_EVIDENCE_DATABASE_SCRATCH_PORT = '55433';

const SCRATCH_DATABASE_NAME_PATTERN = new RegExp(
  `^${STAGE0_EVIDENCE_DATABASE_SCRATCH_MARKER}_[0-9]{8}$`,
);

type Environment = Record<string, string | undefined>;

export function canRunStage0EvidenceDatabaseIntegrationTests(
  env: Environment = process.env,
): boolean {
  const databaseUrl = env.DATABASE_URL;
  if (
    typeof databaseUrl !== 'string' ||
    databaseUrl.trim().length === 0 ||
    env.LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS !== 'true' ||
    env.LP_SHADOW_DATABASE_TEST_MARKER !== STAGE0_EVIDENCE_DATABASE_SCRATCH_MARKER
  ) {
    return false;
  }

  try {
    const parsed = new URL(databaseUrl);
    if (
      (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.port !== STAGE0_EVIDENCE_DATABASE_SCRATCH_PORT ||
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
