-- Append-only canonical run-state ledger for capped Devnet Stage 0.
-- The header is an immutable scope/lock row. Every state revision is a
-- separate immutable event, and readers derive current state solely from the
-- highest contiguous event revision. Neither table stores a signer, custody,
-- RPC, transaction, readiness-issuance, or broadcast capability.

CREATE TABLE "CappedDevnetStage0RunState" (
    "runStateId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "projectWalletId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "approvalDigest" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "projectWalletAddress" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CappedDevnetStage0RunState_pkey" PRIMARY KEY ("runStateId")
);

CREATE TABLE "CappedDevnetStage0RunStateSnapshotEvent" (
    "snapshotEventId" TEXT NOT NULL,
    "runStateId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "projectWalletId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "approvalDigest" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "projectWalletAddress" TEXT NOT NULL,
    "snapshotCanonicalJson" TEXT NOT NULL,
    "snapshotDigest" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "revision" BIGINT NOT NULL,
    "stateChangedAt" TIMESTAMP(3) NOT NULL,
    "assetInventoryObservationDigest" TEXT NOT NULL,
    "assetInventoryObservedAt" TIMESTAMP(3) NOT NULL,
    "approvedMessageRevalidationProofDigest" TEXT,
    "freshDynamicReviewDigest" TEXT,
    "durableCleanStateDigest" TEXT,
    "dirtyStateDigest" TEXT,
    "executionObservationDigest" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CappedDevnetStage0RunStateSnapshotEvent_pkey" PRIMARY KEY ("snapshotEventId")
);

CREATE UNIQUE INDEX "CappedDevnetStage0RunState_candidateId_key"
  ON "CappedDevnetStage0RunState"("candidateId");

CREATE UNIQUE INDEX "CappedDevnetStage0RunState_approvalId_key"
  ON "CappedDevnetStage0RunState"("approvalId");

CREATE UNIQUE INDEX "CappedDevnetStage0RunState_projectWalletId_runId_key"
  ON "CappedDevnetStage0RunState"("projectWalletId", "runId");

CREATE INDEX "CappedDevnetStage0RunState_tenantId_createdAt_idx"
  ON "CappedDevnetStage0RunState"("tenantId", "createdAt");

CREATE INDEX "CappedDevnetStage0RunState_projectWalletId_createdAt_idx"
  ON "CappedDevnetStage0RunState"("projectWalletId", "createdAt");

CREATE UNIQUE INDEX "CappedDevnetStage0RunStateSnapshotEvent_runStateId_revision_key"
  ON "CappedDevnetStage0RunStateSnapshotEvent"("runStateId", "revision");

CREATE INDEX "CappedDevnetStage0RunStateSnapshotEvent_current_idx"
  ON "CappedDevnetStage0RunStateSnapshotEvent"("runStateId", "revision" DESC);

CREATE INDEX "CappedDevnetStage0RunStateSnapshotEvent_snapshotDigest_idx"
  ON "CappedDevnetStage0RunStateSnapshotEvent"("snapshotDigest");

ALTER TABLE "CappedDevnetStage0RunState"
  ADD CONSTRAINT "Stage0RunState_schema_version_check"
    CHECK ("schemaVersion" = 1),
  ADD CONSTRAINT "Stage0RunState_identifier_check"
    CHECK (
      "runStateId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "tenantId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "projectWalletId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "candidateId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "approvalId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "runId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'
      AND lower("runId") <> 'current'
      AND "projectWalletAddress" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
    ),
  ADD CONSTRAINT "Stage0RunState_digest_check"
    CHECK ("approvalDigest" ~ '^sha256:[a-f0-9]{64}$');

ALTER TABLE "CappedDevnetStage0RunStateSnapshotEvent"
  ADD CONSTRAINT "Stage0RunStateEvent_schema_version_check"
    CHECK ("schemaVersion" = 1),
  ADD CONSTRAINT "Stage0RunStateEvent_identifier_check"
    CHECK (
      "snapshotEventId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "runStateId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "tenantId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "projectWalletId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "candidateId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "approvalId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "runId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'
      AND lower("runId") <> 'current'
      AND "projectWalletAddress" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
    ),
  ADD CONSTRAINT "Stage0RunStateEvent_digest_check"
    CHECK (
      "approvalDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "snapshotDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "assetInventoryObservationDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND (
        "approvedMessageRevalidationProofDigest" IS NULL
        OR "approvedMessageRevalidationProofDigest" ~ '^sha256:[a-f0-9]{64}$'
      )
      AND (
        "freshDynamicReviewDigest" IS NULL
        OR "freshDynamicReviewDigest" ~ '^sha256:[a-f0-9]{64}$'
      )
      AND (
        "durableCleanStateDigest" IS NULL
        OR "durableCleanStateDigest" ~ '^sha256:[a-f0-9]{64}$'
      )
      AND (
        "dirtyStateDigest" IS NULL
        OR "dirtyStateDigest" ~ '^sha256:[a-f0-9]{64}$'
      )
      AND (
        "executionObservationDigest" IS NULL
        OR "executionObservationDigest" ~ '^sha256:[a-f0-9]{64}$'
      )
    ),
  ADD CONSTRAINT "Stage0RunStateEvent_snapshot_json_check"
    CHECK (
      char_length("snapshotCanonicalJson") > 0
      AND char_length("snapshotCanonicalJson") <= 16384
    ),
  ADD CONSTRAINT "Stage0RunStateEvent_time_check"
    CHECK (
      "revision" >= 0
      AND "assetInventoryObservedAt" <= "stateChangedAt"
    ),
  ADD CONSTRAINT "Stage0RunStateEvent_state_shape_check"
    CHECK (
      (
        "state" = 'UNASSESSED'
        AND "approvedMessageRevalidationProofDigest" IS NULL
        AND "freshDynamicReviewDigest" IS NULL
        AND "durableCleanStateDigest" IS NULL
        AND "dirtyStateDigest" IS NULL
        AND "executionObservationDigest" IS NULL
      )
      OR (
        "state" = 'CLEAN'
        AND "approvedMessageRevalidationProofDigest" IS NOT NULL
        AND "freshDynamicReviewDigest" IS NOT NULL
        AND "durableCleanStateDigest" IS NOT NULL
        AND "dirtyStateDigest" IS NULL
        AND "executionObservationDigest" IS NULL
      )
      OR (
        "state" = 'DIRTY'
        AND "dirtyStateDigest" IS NOT NULL
        AND "executionObservationDigest" IS NULL
      )
      OR (
        "state" = 'EXECUTION_OBSERVED'
        AND "executionObservationDigest" IS NOT NULL
      )
    );

ALTER TABLE "CappedDevnetStage0RunState"
  ADD CONSTRAINT "Stage0RunState_wallet_fkey"
  FOREIGN KEY ("projectWalletId") REFERENCES "ProjectWallet"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CappedDevnetStage0RunState"
  ADD CONSTRAINT "Stage0RunState_tenant_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CappedDevnetStage0RunState"
  ADD CONSTRAINT "Stage0RunState_candidate_fkey"
  FOREIGN KEY ("candidateId") REFERENCES "CappedDevnetStage0ReviewedCandidate"("candidateId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CappedDevnetStage0RunState"
  ADD CONSTRAINT "Stage0RunState_approval_fkey"
  FOREIGN KEY ("approvalId") REFERENCES "CappedDevnetStage0Approval"("approvalId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CappedDevnetStage0RunStateSnapshotEvent"
  ADD CONSTRAINT "Stage0RunStateEvent_header_fkey"
  FOREIGN KEY ("runStateId") REFERENCES "CappedDevnetStage0RunState"("runStateId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- The header is a durable lock and immutable scope. The lock sequence is
-- wallet -> candidate -> approval; the event trigger extends it with header
-- -> predecessor event. No session setting or application-level bypass exists.
CREATE OR REPLACE FUNCTION "enforce_stage0_run_state_header"()
RETURNS TRIGGER AS $$
DECLARE
  database_now TIMESTAMP(3);
  wallet_tenant_id TEXT;
  wallet_public_key TEXT;
  tenant_status TEXT;
  candidate_project_wallet_id TEXT;
  candidate_tenant_id TEXT;
  candidate_run_id TEXT;
  candidate_wallet_address TEXT;
  candidate_state TEXT;
  candidate_revision BIGINT;
  candidate_failure_code TEXT;
  candidate_issued_approval_id TEXT;
  approval_project_wallet_id TEXT;
  approval_tenant_id TEXT;
  approval_run_id TEXT;
  approval_wallet_address TEXT;
  approval_digest TEXT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stage 0 run-state header % is durable and cannot be deleted', OLD."runStateId"
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Stage 0 run-state header % is immutable', OLD."runStateId"
      USING ERRCODE = '23514';
  END IF;

  SELECT wallet."tenantId", wallet."publicKey", tenant."status"
    INTO wallet_tenant_id, wallet_public_key, tenant_status
  FROM "ProjectWallet" AS wallet
  INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
  WHERE wallet."id" = NEW."projectWalletId"
  FOR KEY SHARE OF wallet;

  SELECT
    candidate."projectWalletId", candidate."approvedByTenantId", candidate."runId",
    candidate."projectWalletAddress", candidate."state", candidate."revision",
    candidate."failureCode", candidate."issuedApprovalId"
  INTO
    candidate_project_wallet_id, candidate_tenant_id, candidate_run_id,
    candidate_wallet_address, candidate_state, candidate_revision,
    candidate_failure_code, candidate_issued_approval_id
  FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
  WHERE candidate."candidateId" = NEW."candidateId"
  FOR KEY SHARE;

  SELECT
    approval."projectWalletId", approval."approvedByTenantId", approval."runId",
    approval."projectWalletAddress", approval."approvalDigest"
  INTO
    approval_project_wallet_id, approval_tenant_id, approval_run_id,
    approval_wallet_address, approval_digest
  FROM "CappedDevnetStage0Approval" AS approval
  WHERE approval."approvalId" = NEW."approvalId"
  FOR UPDATE;

  -- Sample only after wallet -> candidate -> approval locks. A wait for an
  -- approval claim cannot make this header appear newly created.
  database_now := clock_timestamp()::timestamp(3);
  IF NEW."createdAt" < database_now - INTERVAL '1 second'
    OR NEW."createdAt" > database_now + INTERVAL '1 second' THEN
    RAISE EXCEPTION 'Stage 0 run-state header must use a current database wall clock'
      USING ERRCODE = '23514';
  END IF;

  IF wallet_tenant_id IS DISTINCT FROM NEW."tenantId"
    OR wallet_public_key IS DISTINCT FROM NEW."projectWalletAddress"
    OR tenant_status IS DISTINCT FROM 'ACTIVE'
    OR candidate_project_wallet_id IS DISTINCT FROM NEW."projectWalletId"
    OR candidate_tenant_id IS DISTINCT FROM NEW."tenantId"
    OR candidate_run_id IS DISTINCT FROM NEW."runId"
    OR candidate_wallet_address IS DISTINCT FROM NEW."projectWalletAddress"
    OR candidate_state IS DISTINCT FROM 'ISSUED'
    OR candidate_revision IS DISTINCT FROM 2
    OR candidate_failure_code IS NOT NULL
    OR candidate_issued_approval_id IS DISTINCT FROM NEW."approvalId"
    OR approval_project_wallet_id IS DISTINCT FROM NEW."projectWalletId"
    OR approval_tenant_id IS DISTINCT FROM NEW."tenantId"
    OR approval_run_id IS DISTINCT FROM NEW."runId"
    OR approval_wallet_address IS DISTINCT FROM NEW."projectWalletAddress"
    OR approval_digest IS DISTINCT FROM NEW."approvalDigest" THEN
    RAISE EXCEPTION 'Stage 0 run-state header must match an active tenant-owned issued candidate and exact approval scope'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0RunState_immutable_header"
BEFORE INSERT OR UPDATE OR DELETE ON "CappedDevnetStage0RunState"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_run_state_header"();

-- A header is useful only with the revision-zero UNASSESSED event. Deferral
-- permits the private writer to insert the header and initial event in one
-- short transaction while rejecting orphan scope rows at commit.
CREATE OR REPLACE FUNCTION "enforce_stage0_run_state_initial_event"()
RETURNS TRIGGER AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "CappedDevnetStage0RunStateSnapshotEvent" AS event
    WHERE event."runStateId" = NEW."runStateId"
      AND event."revision" = 0
      AND event."state" = 'UNASSESSED'
  ) THEN
    RAISE EXCEPTION 'Stage 0 run-state header % requires an initial UNASSESSED snapshot event', NEW."runStateId"
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "Stage0RunState_requires_initial_event"
AFTER INSERT ON "CappedDevnetStage0RunState"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_run_state_initial_event"();

-- Events are append-only. The trigger locks in one global order
-- wallet -> candidate -> approval -> header -> predecessor event, requires an
-- exact successor revision, and applies the approval liveness gate only when
-- a CLEAN event is recorded. DIRTY and EXECUTION_OBSERVED history remains
-- recordable after an approval has been claimed or otherwise terminalized.
CREATE OR REPLACE FUNCTION "enforce_stage0_run_state_event"()
RETURNS TRIGGER AS $$
DECLARE
  database_now TIMESTAMP(3);
  wallet_tenant_id TEXT;
  wallet_public_key TEXT;
  tenant_status TEXT;
  candidate_project_wallet_id TEXT;
  candidate_tenant_id TEXT;
  candidate_run_id TEXT;
  candidate_wallet_address TEXT;
  candidate_state TEXT;
  candidate_revision BIGINT;
  candidate_failure_code TEXT;
  candidate_issued_approval_id TEXT;
  approval_project_wallet_id TEXT;
  approval_tenant_id TEXT;
  approval_run_id TEXT;
  approval_wallet_address TEXT;
  approval_digest TEXT;
  approval_state TEXT;
  approval_revision BIGINT;
  approval_consumption_id TEXT;
  approval_failure_code TEXT;
  approval_expires_at TIMESTAMP(3);
  header_project_wallet_id TEXT;
  header_tenant_id TEXT;
  header_candidate_id TEXT;
  header_approval_id TEXT;
  header_approval_digest TEXT;
  header_run_id TEXT;
  header_wallet_address TEXT;
  previous_state TEXT;
  previous_state_changed_at TIMESTAMP(3);
  previous_inventory_observed_at TIMESTAMP(3);
BEGIN
  IF TG_OP = 'UPDATE' OR TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stage 0 run-state snapshot event % is append-only', OLD."snapshotEventId"
      USING ERRCODE = '23514';
  END IF;

  SELECT wallet."tenantId", wallet."publicKey", tenant."status"
    INTO wallet_tenant_id, wallet_public_key, tenant_status
  FROM "ProjectWallet" AS wallet
  INNER JOIN "Tenant" AS tenant ON tenant."id" = wallet."tenantId"
  WHERE wallet."id" = NEW."projectWalletId"
  FOR KEY SHARE OF wallet;

  SELECT
    candidate."projectWalletId", candidate."approvedByTenantId", candidate."runId",
    candidate."projectWalletAddress", candidate."state", candidate."revision",
    candidate."failureCode", candidate."issuedApprovalId"
  INTO
    candidate_project_wallet_id, candidate_tenant_id, candidate_run_id,
    candidate_wallet_address, candidate_state, candidate_revision,
    candidate_failure_code, candidate_issued_approval_id
  FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
  WHERE candidate."candidateId" = NEW."candidateId"
  FOR KEY SHARE;

  SELECT
    approval."projectWalletId", approval."approvedByTenantId", approval."runId",
    approval."projectWalletAddress", approval."approvalDigest", approval."state",
    approval."revision", approval."consumptionId", approval."failureCode", approval."expiresAt"
  INTO
    approval_project_wallet_id, approval_tenant_id, approval_run_id,
    approval_wallet_address, approval_digest, approval_state,
    approval_revision, approval_consumption_id, approval_failure_code, approval_expires_at
  FROM "CappedDevnetStage0Approval" AS approval
  WHERE approval."approvalId" = NEW."approvalId"
  FOR UPDATE;

  SELECT
    header."projectWalletId", header."tenantId", header."candidateId", header."approvalId",
    header."approvalDigest", header."runId", header."projectWalletAddress"
  INTO
    header_project_wallet_id, header_tenant_id, header_candidate_id, header_approval_id,
    header_approval_digest, header_run_id, header_wallet_address
  FROM "CappedDevnetStage0RunState" AS header
  WHERE header."runStateId" = NEW."runStateId"
  FOR KEY SHARE;

  IF wallet_tenant_id IS DISTINCT FROM NEW."tenantId"
    OR wallet_public_key IS DISTINCT FROM NEW."projectWalletAddress"
    OR tenant_status IS DISTINCT FROM 'ACTIVE'
    OR candidate_project_wallet_id IS DISTINCT FROM NEW."projectWalletId"
    OR candidate_tenant_id IS DISTINCT FROM NEW."tenantId"
    OR candidate_run_id IS DISTINCT FROM NEW."runId"
    OR candidate_wallet_address IS DISTINCT FROM NEW."projectWalletAddress"
    OR candidate_state IS DISTINCT FROM 'ISSUED'
    OR candidate_revision IS DISTINCT FROM 2
    OR candidate_failure_code IS NOT NULL
    OR candidate_issued_approval_id IS DISTINCT FROM NEW."approvalId"
    OR approval_project_wallet_id IS DISTINCT FROM NEW."projectWalletId"
    OR approval_tenant_id IS DISTINCT FROM NEW."tenantId"
    OR approval_run_id IS DISTINCT FROM NEW."runId"
    OR approval_wallet_address IS DISTINCT FROM NEW."projectWalletAddress"
    OR approval_digest IS DISTINCT FROM NEW."approvalDigest"
    OR header_project_wallet_id IS DISTINCT FROM NEW."projectWalletId"
    OR header_tenant_id IS DISTINCT FROM NEW."tenantId"
    OR header_candidate_id IS DISTINCT FROM NEW."candidateId"
    OR header_approval_id IS DISTINCT FROM NEW."approvalId"
    OR header_approval_digest IS DISTINCT FROM NEW."approvalDigest"
    OR header_run_id IS DISTINCT FROM NEW."runId"
    OR header_wallet_address IS DISTINCT FROM NEW."projectWalletAddress" THEN
    RAISE EXCEPTION 'Stage 0 run-state event must match its active tenant-owned immutable header scope'
      USING ERRCODE = '23514';
  END IF;

  IF NEW."revision" = 0 THEN
    -- The initial event has no predecessor, so header is the final lock
    -- before the database clock sample.
    database_now := clock_timestamp()::timestamp(3);
    IF NEW."stateChangedAt" < database_now - INTERVAL '1 second'
      OR NEW."stateChangedAt" > database_now + INTERVAL '1 second' THEN
      RAISE EXCEPTION 'Stage 0 run-state event must use a current database wall clock'
        USING ERRCODE = '23514';
    END IF;
    IF NEW."state" <> 'UNASSESSED' THEN
      RAISE EXCEPTION 'initial Stage 0 run-state event must be UNASSESSED'
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  SELECT event."state", event."stateChangedAt", event."assetInventoryObservedAt"
    INTO previous_state, previous_state_changed_at, previous_inventory_observed_at
  FROM "CappedDevnetStage0RunStateSnapshotEvent" AS event
  WHERE event."runStateId" = NEW."runStateId"
    AND event."revision" = NEW."revision" - 1
  FOR UPDATE;

  -- Re-sample after the final predecessor lock. This same wall-clock value
  -- governs transition time, CLEAN approval expiry, and inventory freshness.
  database_now := clock_timestamp()::timestamp(3);
  IF NEW."stateChangedAt" < database_now - INTERVAL '1 second'
    OR NEW."stateChangedAt" > database_now + INTERVAL '1 second' THEN
    RAISE EXCEPTION 'Stage 0 run-state event must use a current database wall clock'
      USING ERRCODE = '23514';
  END IF;

  IF NOT FOUND
    OR NEW."stateChangedAt" < previous_state_changed_at
    OR NEW."assetInventoryObservedAt" < previous_inventory_observed_at
    OR NEW."assetInventoryObservedAt" > NEW."stateChangedAt" THEN
    RAISE EXCEPTION 'Stage 0 run-state event must be an ordered exact successor revision'
      USING ERRCODE = '23514';
  END IF;

  IF NOT (
    previous_state = 'UNASSESSED'
    OR (previous_state = 'CLEAN' AND NEW."state" IN ('CLEAN', 'DIRTY', 'EXECUTION_OBSERVED'))
    OR (previous_state = 'DIRTY' AND NEW."state" IN ('DIRTY', 'EXECUTION_OBSERVED'))
    OR (previous_state = 'EXECUTION_OBSERVED' AND NEW."state" = 'EXECUTION_OBSERVED')
  ) THEN
    RAISE EXCEPTION 'invalid monotonic Stage 0 run-state transition % -> %', previous_state, NEW."state"
      USING ERRCODE = '23514';
  END IF;

  IF NEW."state" = 'CLEAN' THEN
    IF approval_state IS DISTINCT FROM 'PENDING'
      OR approval_revision IS DISTINCT FROM 0
      OR approval_consumption_id IS NOT NULL
      OR approval_failure_code IS NOT NULL
      OR approval_expires_at IS NULL
      OR approval_expires_at <= database_now THEN
      RAISE EXCEPTION 'CLEAN Stage 0 run-state event requires a live unclaimed pending approval'
        USING ERRCODE = '23514';
    END IF;
    IF NEW."assetInventoryObservedAt" < database_now - INTERVAL '1 minute'
      OR NEW."assetInventoryObservedAt" > database_now THEN
      RAISE EXCEPTION 'CLEAN Stage 0 run-state event requires a current asset inventory'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0RunStateEvent_append_only_transition"
BEFORE INSERT OR UPDATE OR DELETE ON "CappedDevnetStage0RunStateSnapshotEvent"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_run_state_event"();
