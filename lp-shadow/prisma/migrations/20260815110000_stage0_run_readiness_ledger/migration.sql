-- Durable, server-issued run-readiness evidence for capped Devnet Stage 0.
-- This ledger contains neither an approval nor any transaction, key, signer,
-- RPC, or broadcast capability. It records only that one tenant-owned wallet
-- and one run were assessed fresh and clean at a database-issued time.

-- CreateTable
CREATE TABLE "CappedDevnetStage0RunReadiness" (
    "readinessId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "projectWalletId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "assessmentDigest" TEXT NOT NULL,
    "evidenceCanonicalJson" TEXT NOT NULL,
    "evidenceDigest" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "projectWalletAddress" TEXT NOT NULL,
    "assessedAt" TIMESTAMP(3) NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'READY',
    "revision" BIGINT NOT NULL DEFAULT 0,
    "stateChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revocationCode" TEXT,

    CONSTRAINT "CappedDevnetStage0RunReadiness_pkey" PRIMARY KEY ("readinessId")
);

-- CreateIndex
CREATE UNIQUE INDEX "CappedDevnetStage0RunReadiness_projectWalletId_runId_key"
  ON "CappedDevnetStage0RunReadiness"("projectWalletId", "runId");

-- CreateIndex
CREATE INDEX "CappedDevnetStage0RunReadiness_tenantId_state_expiresAt_idx"
  ON "CappedDevnetStage0RunReadiness"("tenantId", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "CappedDevnetStage0RunReadiness_projectWalletId_state_expiresAt_idx"
  ON "CappedDevnetStage0RunReadiness"("projectWalletId", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "CappedDevnetStage0RunReadiness_evidenceDigest_idx"
  ON "CappedDevnetStage0RunReadiness"("evidenceDigest");

-- These row-local checks mirror the pure run-readiness domain. They cannot
-- grant authority; they make malformed evidence, excessive lifetime, and a
-- state rewind fail at the durable boundary.
ALTER TABLE "CappedDevnetStage0RunReadiness"
  ADD CONSTRAINT "Stage0RunReadiness_schema_version_check"
    CHECK ("schemaVersion" = 1),
  ADD CONSTRAINT "Stage0RunReadiness_identifier_check"
    CHECK (
      "readinessId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "tenantId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "projectWalletId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "runId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'
      AND "projectWalletAddress" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
    ),
  ADD CONSTRAINT "Stage0RunReadiness_digest_check"
    CHECK (
      "assessmentDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "evidenceDigest" ~ '^sha256:[a-f0-9]{64}$'
    ),
  ADD CONSTRAINT "Stage0RunReadiness_evidence_json_check"
    CHECK (
      char_length("evidenceCanonicalJson") > 0
      AND char_length("evidenceCanonicalJson") <= 8192
    ),
  ADD CONSTRAINT "Stage0RunReadiness_time_check"
    CHECK (
      "assessedAt" <= "issuedAt"
      AND "assessedAt" >= "issuedAt" - INTERVAL '1 minute'
      AND "expiresAt" > "issuedAt"
      AND "expiresAt" <= "issuedAt" + INTERVAL '5 minutes'
      AND "stateChangedAt" >= "issuedAt"
    ),
  ADD CONSTRAINT "Stage0RunReadiness_state_shape_check"
    CHECK (
      (
        "state" = 'READY'
        AND "revision" = 0
        AND "stateChangedAt" = "issuedAt"
        AND "revocationCode" IS NULL
      )
      OR (
        "state" = 'REVOKED'
        AND "revision" = 1
        AND "stateChangedAt" < "expiresAt"
        AND "revocationCode" IS NOT NULL
        AND "revocationCode" IN (
          'DURABLE_RUN_NO_LONGER_FRESH',
          'DURABLE_RUN_NO_LONGER_CLEAN',
          'PROJECT_WALLET_SCOPE_CHANGED',
          'OPERATOR_REVOKED'
        )
      )
      OR (
        "state" = 'EXPIRED'
        AND "revision" = 1
        AND "stateChangedAt" >= "expiresAt"
        AND "revocationCode" IS NULL
      )
    );

-- AddForeignKey
ALTER TABLE "CappedDevnetStage0RunReadiness"
  ADD CONSTRAINT "Stage0RunReadiness_wallet_fkey"
  FOREIGN KEY ("projectWalletId") REFERENCES "ProjectWallet"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CappedDevnetStage0RunReadiness"
  ADD CONSTRAINT "Stage0RunReadiness_tenant_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- The issuer must persist a current database wall-clock sample, not a process
-- clock or a transaction-start timestamp. The store takes its sample after it
-- has acquired the tenant-owned wallet lock. This trigger permits only a
-- one-second database-side skew for the short work between sample and insert;
-- a stalled transaction fails closed rather than issuing stale readiness.
CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_database_clock_issuance"()
RETURNS TRIGGER AS $$
DECLARE
  database_now TIMESTAMP(3);
BEGIN
  database_now := clock_timestamp()::timestamp(3);
  IF NEW."issuedAt" < database_now - INTERVAL '1 second'
    OR NEW."issuedAt" > database_now + INTERVAL '1 second'
    OR NEW."stateChangedAt" IS DISTINCT FROM NEW."issuedAt" THEN
    RAISE EXCEPTION 'Stage 0 run-readiness issuance must use a current database wall clock'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0RunReadiness_database_clock_issuance"
BEFORE INSERT ON "CappedDevnetStage0RunReadiness"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_run_readiness_database_clock_issuance"();

-- All evidence fields are write-once. Only the constrained terminal state
-- bookkeeping below may change after the server has issued the receipt.
CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_immutable_scope"()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."readinessId" IS DISTINCT FROM OLD."readinessId"
    OR NEW."schemaVersion" IS DISTINCT FROM OLD."schemaVersion"
    OR NEW."projectWalletId" IS DISTINCT FROM OLD."projectWalletId"
    OR NEW."tenantId" IS DISTINCT FROM OLD."tenantId"
    OR NEW."assessmentDigest" IS DISTINCT FROM OLD."assessmentDigest"
    OR NEW."evidenceCanonicalJson" IS DISTINCT FROM OLD."evidenceCanonicalJson"
    OR NEW."evidenceDigest" IS DISTINCT FROM OLD."evidenceDigest"
    OR NEW."runId" IS DISTINCT FROM OLD."runId"
    OR NEW."projectWalletAddress" IS DISTINCT FROM OLD."projectWalletAddress"
    OR NEW."assessedAt" IS DISTINCT FROM OLD."assessedAt"
    OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"
    OR NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt" THEN
    RAISE EXCEPTION 'Stage 0 run-readiness immutable evidence cannot change'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0RunReadiness_immutable_scope"
BEFORE UPDATE ON "CappedDevnetStage0RunReadiness"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_run_readiness_immutable_scope"();

-- State can advance only once from READY. An elapsed receipt becomes EXPIRED;
-- it can never be revived or changed into REVOKED later. Both comparisons use
-- the database clock, so a stale application clock cannot extend readiness.
CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_transition"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stage 0 run-readiness % is durable and cannot be deleted', OLD."readinessId"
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
      AND clock_timestamp() < OLD."expiresAt" THEN
      RETURN NEW;
    END IF;
    IF NEW."state" = 'EXPIRED'
      AND NEW."revision" = 1
      AND NEW."stateChangedAt" >= OLD."expiresAt"
      AND clock_timestamp() >= OLD."expiresAt" THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'invalid monotonic Stage 0 run-readiness transition % -> %', OLD."state", NEW."state"
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0RunReadiness_monotonic_transition"
BEFORE UPDATE OR DELETE ON "CappedDevnetStage0RunReadiness"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_run_readiness_transition"();

-- The foreign keys ensure both parent rows exist, while this trigger makes
-- their ownership and public-address relationship exact. It prevents a row
-- for one tenant from occupying another tenant's wallet/run receipt slot.
CREATE OR REPLACE FUNCTION "enforce_stage0_run_readiness_wallet_owner"()
RETURNS TRIGGER AS $$
DECLARE
  wallet_tenant_id TEXT;
  wallet_public_key TEXT;
  wallet_tenant_status TEXT;
BEGIN
  SELECT wallet."tenantId", wallet."publicKey", tenant."status"
    INTO wallet_tenant_id, wallet_public_key, wallet_tenant_status
  FROM "ProjectWallet" AS wallet
  INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
  WHERE wallet."id" = NEW."projectWalletId";

  IF NOT FOUND
    OR wallet_tenant_id IS DISTINCT FROM NEW."tenantId"
    OR wallet_public_key IS DISTINCT FROM NEW."projectWalletAddress"
    OR wallet_tenant_status IS DISTINCT FROM 'ACTIVE' THEN
    RAISE EXCEPTION 'Stage 0 run-readiness must match an active tenant-owned project wallet'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0RunReadiness_wallet_owner"
BEFORE INSERT OR UPDATE ON "CappedDevnetStage0RunReadiness"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_run_readiness_wallet_owner"();
