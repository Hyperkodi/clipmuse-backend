-- Bind terminal transition timestamps to the database wall clock as well as
-- the expiry boundary. The original transition trigger already prevented
-- state rewinds, but a direct SQL writer could otherwise choose a valid-shape
-- historical or future stateChangedAt value. Preserve the server-computed
-- value and fail closed instead of overwriting it.
CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_transition"()
RETURNS TRIGGER AS $$
DECLARE
  database_now TIMESTAMP(3);
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stage 0 run-readiness % is durable and cannot be deleted', OLD."readinessId"
      USING ERRCODE = '23514';
  END IF;

  database_now := clock_timestamp()::timestamp(3);
  IF NEW."stateChangedAt" < database_now - INTERVAL '1 second'
    OR NEW."stateChangedAt" > database_now + INTERVAL '1 second' THEN
    RAISE EXCEPTION 'Stage 0 run-readiness terminal transition must use a current database wall clock'
      USING ERRCODE = '23514';
  END IF;

  IF OLD."state" = 'READY' THEN
    IF NEW."state" = 'REVOKED'
      AND NEW."revision" = 1
      AND NEW."stateChangedAt" < OLD."expiresAt"
      AND NEW."revocationCode" IS NOT NULL
      AND NEW."revocationCode" IN (
        'DURABLE_RUN_NO_LONGER_FRESH',
        'DURABLE_RUN_NO_LONGER_CLEAN',
        'PROJECT_WALLET_SCOPE_CHANGED',
        'OPERATOR_REVOKED'
      )
      AND database_now < OLD."expiresAt" THEN
      RETURN NEW;
    END IF;
    IF NEW."state" = 'EXPIRED'
      AND NEW."revision" = 1
      AND NEW."stateChangedAt" >= OLD."expiresAt"
      AND database_now >= OLD."expiresAt" THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'invalid monotonic Stage 0 run-readiness transition % -> %', OLD."state", NEW."state"
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;
