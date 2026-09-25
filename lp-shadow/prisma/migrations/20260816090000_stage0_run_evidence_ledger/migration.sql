-- Append-only, typed evidence ledgers for the immutable capped-Devnet Stage 0
-- run-state header. These tables retain canonical observations only: they do
-- not assert CLEAN, issue readiness, construct a transaction, or grant any
-- signing or broadcast authority.

-- The payloads carry unsigned-64-bit Solana slots as canonical decimal text.
-- PostgreSQL BIGINT is signed, so text avoids silently narrowing a valid u64.
CREATE OR REPLACE FUNCTION "stage0_is_u64_decimal"(value TEXT)
RETURNS BOOLEAN AS $$
BEGIN
  IF value !~ '^(0|[1-9][0-9]{0,19})$' THEN
    RETURN FALSE;
  END IF;
  RETURN value::NUMERIC <= 18446744073709551615::NUMERIC;
EXCEPTION WHEN others THEN
  RETURN FALSE;
END;
$$ LANGUAGE plpgsql IMMUTABLE STRICT;

-- Convert the bounded canonical decimal-millisecond string used by the
-- evidence modules to a UTC-naive database timestamp. Invalid input is data,
-- not an exception path a caller can use to bypass a trigger.
CREATE OR REPLACE FUNCTION "stage0_unix_ms_timestamp"(value TEXT)
RETURNS TIMESTAMP(3) AS $$
DECLARE
  milliseconds BIGINT;
BEGIN
  IF value !~ '^(0|[1-9][0-9]{0,14})$' THEN
    RETURN NULL;
  END IF;
  milliseconds := value::BIGINT;
  IF milliseconds > 253402300799999 THEN
    RETURN NULL;
  END IF;
  RETURN TIMESTAMP '1970-01-01 00:00:00'
    + (milliseconds / 1000) * INTERVAL '1 second'
    + (milliseconds % 1000) * INTERVAL '1 millisecond';
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$ LANGUAGE plpgsql IMMUTABLE STRICT;

-- A JSONB cast makes malformed payload text fail closed. This helper rejects
-- widened root/nested objects while leaving canonical serialization and SHA-256
-- verification to the future private writer that owns those data modules.
CREATE OR REPLACE FUNCTION "stage0_json_object_has_exact_keys"(
  value JSONB,
  expected TEXT[]
)
RETURNS BOOLEAN AS $$
BEGIN
  IF jsonb_typeof(value) <> 'object' THEN
    RETURN FALSE;
  END IF;
  RETURN NOT EXISTS (
    SELECT 1
    FROM jsonb_object_keys(value) AS actual(key)
    WHERE NOT (actual.key = ANY(expected))
  ) AND NOT EXISTS (
    SELECT 1
    FROM unnest(expected) AS required(key)
    WHERE NOT (value ? required.key)
  );
END;
$$ LANGUAGE plpgsql IMMUTABLE STRICT;

CREATE TABLE "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent" (
    "walletAssetInventoryEvidenceEventId" TEXT NOT NULL,
    "runStateId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "projectWalletId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "approvalDigest" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "projectWalletAddress" TEXT NOT NULL,
    "inventoryKind" TEXT NOT NULL DEFAULT 'CAPPED_DEVNET_STAGE0_WALLET_ASSET_INVENTORY',
    "inventoryCanonicalJson" TEXT NOT NULL,
    "inventoryDigest" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "observedSlot" TEXT NOT NULL,
    "revision" BIGINT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Stage0InvEvidence_pkey" PRIMARY KEY ("walletAssetInventoryEvidenceEventId")
);

CREATE TABLE "CappedDevnetStage0RunStateRunArtifactEvidenceEvent" (
    "runArtifactEvidenceEventId" TEXT NOT NULL,
    "runStateId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "projectWalletId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "approvalDigest" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "projectWalletAddress" TEXT NOT NULL,
    "artifactEvidenceKind" TEXT NOT NULL DEFAULT 'CAPPED_DEVNET_STAGE0_RUN_ARTIFACT_EVIDENCE',
    "artifactEvidenceCanonicalJson" TEXT NOT NULL,
    "artifactEvidenceDigest" TEXT NOT NULL,
    "preReadinessScopeDigest" TEXT NOT NULL,
    "observedAt" TIMESTAMP(3) NOT NULL,
    "observedSlot" TEXT NOT NULL,
    "revision" BIGINT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Stage0ArtifactEvidence_pkey" PRIMARY KEY ("runArtifactEvidenceEventId")
);

CREATE UNIQUE INDEX "Stage0InvEvidence_runState_revision_key"
  ON "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"("runStateId", "revision");

CREATE INDEX "Stage0InvEvidence_runState_observedAt_idx"
  ON "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"("runStateId", "observedAt");

CREATE INDEX "Stage0InvEvidence_digest_idx"
  ON "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"("inventoryDigest");

CREATE UNIQUE INDEX "Stage0ArtifactEvidence_runState_revision_key"
  ON "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"("runStateId", "revision");

CREATE INDEX "Stage0ArtifactEvidence_runState_observedAt_idx"
  ON "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"("runStateId", "observedAt");

CREATE INDEX "Stage0ArtifactEvidence_digest_idx"
  ON "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"("artifactEvidenceDigest");

CREATE INDEX "Stage0ArtifactEvidence_scope_digest_idx"
  ON "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"("preReadinessScopeDigest");

ALTER TABLE "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"
  ADD CONSTRAINT "Stage0InvEvidence_schema_check"
    CHECK ("schemaVersion" = 1),
  ADD CONSTRAINT "Stage0InvEvidence_scope_check"
    CHECK (
      "walletAssetInventoryEvidenceEventId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "runStateId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "tenantId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "projectWalletId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "candidateId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "approvalId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "runId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'
      AND lower("runId") <> 'current'
      AND "projectWalletAddress" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
      AND "inventoryKind" = 'CAPPED_DEVNET_STAGE0_WALLET_ASSET_INVENTORY'
      AND "stage0_is_u64_decimal"("observedSlot")
    ),
  ADD CONSTRAINT "Stage0InvEvidence_digest_check"
    CHECK (
      "approvalDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "inventoryDigest" ~ '^sha256:[a-f0-9]{64}$'
    ),
  ADD CONSTRAINT "Stage0InvEvidence_json_bound_check"
    CHECK (
      octet_length("inventoryCanonicalJson") > 0
      AND octet_length("inventoryCanonicalJson") <= 1048576
    ),
  ADD CONSTRAINT "Stage0InvEvidence_time_check"
    CHECK (
      "revision" >= 0
      AND "observedAt" >= TIMESTAMP '1970-01-01 00:00:00'
      AND "observedAt" <= TIMESTAMP '9999-12-31 23:59:59.999'
    );

ALTER TABLE "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"
  ADD CONSTRAINT "Stage0ArtifactEvidence_schema_check"
    CHECK ("schemaVersion" = 1),
  ADD CONSTRAINT "Stage0ArtifactEvidence_scope_check"
    CHECK (
      "runArtifactEvidenceEventId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "runStateId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "tenantId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "projectWalletId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "candidateId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "approvalId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$'
      AND "runId" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{2,63}$'
      AND lower("runId") <> 'current'
      AND "projectWalletAddress" ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
      AND "artifactEvidenceKind" = 'CAPPED_DEVNET_STAGE0_RUN_ARTIFACT_EVIDENCE'
      AND "stage0_is_u64_decimal"("observedSlot")
    ),
  ADD CONSTRAINT "Stage0ArtifactEvidence_digest_check"
    CHECK (
      "approvalDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "artifactEvidenceDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "preReadinessScopeDigest" ~ '^sha256:[a-f0-9]{64}$'
    ),
  ADD CONSTRAINT "Stage0ArtifactEvidence_json_bound_check"
    CHECK (
      octet_length("artifactEvidenceCanonicalJson") > 0
      AND octet_length("artifactEvidenceCanonicalJson") <= 16384
    ),
  ADD CONSTRAINT "Stage0ArtifactEvidence_time_check"
    CHECK (
      "revision" >= 0
      AND "observedAt" >= TIMESTAMP '1970-01-01 00:00:00'
      AND "observedAt" <= TIMESTAMP '9999-12-31 23:59:59.999'
    );

ALTER TABLE "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"
  ADD CONSTRAINT "Stage0InvEvidence_header_fkey"
  FOREIGN KEY ("runStateId") REFERENCES "CappedDevnetStage0RunState"("runStateId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"
  ADD CONSTRAINT "Stage0ArtifactEvidence_header_fkey"
  FOREIGN KEY ("runStateId") REFERENCES "CappedDevnetStage0RunState"("runStateId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Both typed ledgers use this exact lock/revalidation sequence. The returned
-- immutable values are compared with the artifact's nested canonical scope;
-- expiry is intentionally rechecked only after the child predecessor lock so
-- the same final database wall-clock sample governs expiry and observedAt.
CREATE OR REPLACE FUNCTION "lock_stage0_evidence_header_scope"(
  p_run_state_id TEXT,
  p_project_wallet_id TEXT,
  p_tenant_id TEXT,
  p_candidate_id TEXT,
  p_approval_id TEXT,
  p_approval_digest TEXT,
  p_run_id TEXT,
  p_project_wallet_address TEXT
)
RETURNS TABLE(
  locked_approval_expires_at TIMESTAMP(3),
  locked_review_digest TEXT,
  locked_message_sha256 TEXT,
  locked_max_stage0_debit_lamports BIGINT,
  locked_approval_issued_at TIMESTAMP(3)
) AS $$
DECLARE
  wallet_tenant_id TEXT;
  wallet_public_key TEXT;
  tenant_status TEXT;
  candidate_project_wallet_id TEXT;
  candidate_tenant_id TEXT;
  candidate_run_id TEXT;
  candidate_wallet_address TEXT;
  candidate_state TEXT;
  candidate_revision BIGINT;
  candidate_issuance_attempt_id TEXT;
  candidate_failure_code TEXT;
  candidate_issued_approval_id TEXT;
  candidate_review_digest TEXT;
  candidate_message_sha256 TEXT;
  candidate_max_stage0_debit_lamports BIGINT;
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
  approval_issued_at TIMESTAMP(3);
  approval_review_digest TEXT;
  approval_message_sha256 TEXT;
  approval_max_stage0_debit_lamports BIGINT;
  header_project_wallet_id TEXT;
  header_tenant_id TEXT;
  header_candidate_id TEXT;
  header_approval_id TEXT;
  header_approval_digest TEXT;
  header_run_id TEXT;
  header_wallet_address TEXT;
BEGIN
  -- Lock order: wallet -> tenant -> candidate -> approval -> header. FOR
  -- SHARE conflicts with any wallet identity or tenant-status update until
  -- the caller has sampled its final post-predecessor database clock.
  SELECT wallet."tenantId", wallet."publicKey"
    INTO wallet_tenant_id, wallet_public_key
  FROM "ProjectWallet" AS wallet
  WHERE wallet."id" = p_project_wallet_id
  FOR SHARE;

  SELECT tenant."status"
    INTO tenant_status
  FROM "Tenant" AS tenant
  WHERE tenant."id" = wallet_tenant_id
  FOR SHARE;

  SELECT
    candidate."projectWalletId", candidate."approvedByTenantId", candidate."runId",
    candidate."projectWalletAddress", candidate."state", candidate."revision",
    candidate."issuanceAttemptId", candidate."failureCode", candidate."issuedApprovalId",
    candidate."reviewDigest", candidate."messageSha256", candidate."maxStage0DebitLamports"
  INTO
    candidate_project_wallet_id, candidate_tenant_id, candidate_run_id,
    candidate_wallet_address, candidate_state, candidate_revision,
    candidate_issuance_attempt_id, candidate_failure_code, candidate_issued_approval_id,
    candidate_review_digest, candidate_message_sha256, candidate_max_stage0_debit_lamports
  FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
  WHERE candidate."candidateId" = p_candidate_id
  FOR KEY SHARE;

  SELECT
    approval."projectWalletId", approval."approvedByTenantId", approval."runId",
    approval."projectWalletAddress", approval."approvalDigest", approval."state",
    approval."revision", approval."consumptionId", approval."failureCode", approval."expiresAt",
    approval."issuedAt", approval."reviewDigest", approval."messageSha256", approval."maxStage0DebitLamports"
  INTO
    approval_project_wallet_id, approval_tenant_id, approval_run_id,
    approval_wallet_address, approval_digest, approval_state,
    approval_revision, approval_consumption_id, approval_failure_code, approval_expires_at,
    approval_issued_at, approval_review_digest, approval_message_sha256,
    approval_max_stage0_debit_lamports
  FROM "CappedDevnetStage0Approval" AS approval
  WHERE approval."approvalId" = p_approval_id
  FOR UPDATE;

  SELECT
    header."projectWalletId", header."tenantId", header."candidateId", header."approvalId",
    header."approvalDigest", header."runId", header."projectWalletAddress"
  INTO
    header_project_wallet_id, header_tenant_id, header_candidate_id, header_approval_id,
    header_approval_digest, header_run_id, header_wallet_address
  FROM "CappedDevnetStage0RunState" AS header
  WHERE header."runStateId" = p_run_state_id
  FOR KEY SHARE;

  IF wallet_tenant_id IS DISTINCT FROM p_tenant_id
    OR wallet_public_key IS DISTINCT FROM p_project_wallet_address
    OR tenant_status IS DISTINCT FROM 'ACTIVE'
    OR candidate_project_wallet_id IS DISTINCT FROM p_project_wallet_id
    OR candidate_tenant_id IS DISTINCT FROM p_tenant_id
    OR candidate_run_id IS DISTINCT FROM p_run_id
    OR candidate_wallet_address IS DISTINCT FROM p_project_wallet_address
    OR candidate_state IS DISTINCT FROM 'ISSUED'
    OR candidate_revision IS DISTINCT FROM 2
    OR candidate_issuance_attempt_id IS NULL
    OR candidate_failure_code IS NOT NULL
    OR candidate_issued_approval_id IS DISTINCT FROM p_approval_id
    OR candidate_review_digest IS DISTINCT FROM approval_review_digest
    OR candidate_message_sha256 IS DISTINCT FROM approval_message_sha256
    OR candidate_max_stage0_debit_lamports IS DISTINCT FROM approval_max_stage0_debit_lamports
    OR approval_project_wallet_id IS DISTINCT FROM p_project_wallet_id
    OR approval_tenant_id IS DISTINCT FROM p_tenant_id
    OR approval_run_id IS DISTINCT FROM p_run_id
    OR approval_wallet_address IS DISTINCT FROM p_project_wallet_address
    OR approval_digest IS DISTINCT FROM p_approval_digest
    OR approval_state IS DISTINCT FROM 'PENDING'
    OR approval_revision IS DISTINCT FROM 0
    OR approval_consumption_id IS NOT NULL
    OR approval_failure_code IS NOT NULL
    OR approval_expires_at IS NULL
    OR approval_issued_at IS NULL
    OR header_project_wallet_id IS DISTINCT FROM p_project_wallet_id
    OR header_tenant_id IS DISTINCT FROM p_tenant_id
    OR header_candidate_id IS DISTINCT FROM p_candidate_id
    OR header_approval_id IS DISTINCT FROM p_approval_id
    OR header_approval_digest IS DISTINCT FROM p_approval_digest
    OR header_run_id IS DISTINCT FROM p_run_id
    OR header_wallet_address IS DISTINCT FROM p_project_wallet_address THEN
    RAISE EXCEPTION 'Stage 0 evidence event must match an active issued candidate, live pending approval, and exact immutable run-state header scope'
      USING ERRCODE = '23514';
  END IF;
  RETURN QUERY SELECT
    approval_expires_at,
    approval_review_digest,
    approval_message_sha256,
    approval_max_stage0_debit_lamports,
    approval_issued_at;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION "enforce_stage0_wallet_asset_inventory_evidence_event"()
RETURNS TRIGGER AS $$
DECLARE
  approval_expires_at TIMESTAMP(3);
  database_now TIMESTAMP(3);
  predecessor_revision BIGINT;
  payload JSONB;
  payload_observed_at TIMESTAMP(3);
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Stage 0 wallet asset-inventory evidence event % is append-only', OLD."walletAssetInventoryEvidenceEventId"
      USING ERRCODE = '23514';
  END IF;

  SELECT locked.locked_approval_expires_at
    INTO approval_expires_at
  FROM "lock_stage0_evidence_header_scope"(
    NEW."runStateId", NEW."projectWalletId", NEW."tenantId", NEW."candidateId",
    NEW."approvalId", NEW."approvalDigest", NEW."runId", NEW."projectWalletAddress"
  ) AS locked;

  IF NEW."revision" > 0 THEN
    SELECT event."revision"
      INTO predecessor_revision
    FROM "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent" AS event
    WHERE event."runStateId" = NEW."runStateId"
      AND event."revision" = NEW."revision" - 1
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Stage 0 wallet asset-inventory evidence event must be an exact successor revision'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  payload := NEW."inventoryCanonicalJson"::JSONB;
  IF NOT "stage0_json_object_has_exact_keys"(payload, ARRAY[
    'kind', 'observedAtUnixMs', 'observedSlot', 'programObservations',
    'projectWalletAddress', 'schemaVersion'
  ]::TEXT[])
    OR payload -> 'schemaVersion' IS DISTINCT FROM '1'::JSONB
    OR jsonb_typeof(payload -> 'kind') IS DISTINCT FROM 'string'
    OR payload ->> 'kind' IS DISTINCT FROM 'CAPPED_DEVNET_STAGE0_WALLET_ASSET_INVENTORY'
    OR jsonb_typeof(payload -> 'projectWalletAddress') IS DISTINCT FROM 'string'
    OR payload ->> 'projectWalletAddress' IS DISTINCT FROM NEW."projectWalletAddress" THEN
    RAISE EXCEPTION 'Stage 0 wallet asset-inventory evidence payload must use the exact typed schema and header wallet address'
      USING ERRCODE = '23514';
  END IF;
  IF jsonb_typeof(payload -> 'programObservations') IS DISTINCT FROM 'array'
    OR jsonb_array_length(payload -> 'programObservations') <> 2 THEN
    RAISE EXCEPTION 'Stage 0 wallet asset-inventory evidence payload must retain both token-program observations'
      USING ERRCODE = '23514';
  END IF;
  payload_observed_at := "stage0_unix_ms_timestamp"(payload ->> 'observedAtUnixMs');
  IF jsonb_typeof(payload -> 'observedAtUnixMs') IS DISTINCT FROM 'string'
    OR payload_observed_at IS NULL
    OR payload_observed_at IS DISTINCT FROM NEW."observedAt"
    OR jsonb_typeof(payload -> 'observedSlot') IS DISTINCT FROM 'string'
    OR NOT "stage0_is_u64_decimal"(payload ->> 'observedSlot')
    OR payload ->> 'observedSlot' IS DISTINCT FROM NEW."observedSlot" THEN
    RAISE EXCEPTION 'Stage 0 wallet asset-inventory evidence timestamp or slot does not match canonical payload data'
      USING ERRCODE = '23514';
  END IF;

  -- The final sample occurs after potentially large JSON validation while all
  -- scope and predecessor locks remain held; expiry cannot pass then lapse
  -- before this append records its database-owned timestamp.
  database_now := clock_timestamp()::timestamp(3);
  IF approval_expires_at <= database_now THEN
    RAISE EXCEPTION 'Stage 0 wallet asset-inventory evidence requires a live unexpired pending approval'
      USING ERRCODE = '23514';
  END IF;
  IF NEW."observedAt" > database_now THEN
    RAISE EXCEPTION 'Stage 0 wallet asset-inventory evidence observedAt cannot exceed the post-lock database clock'
      USING ERRCODE = '23514';
  END IF;
  NEW."recordedAt" := database_now;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0InvEvidence_append_only"
BEFORE INSERT OR UPDATE OR DELETE ON "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_wallet_asset_inventory_evidence_event"();

CREATE OR REPLACE FUNCTION "enforce_stage0_run_artifact_evidence_event"()
RETURNS TRIGGER AS $$
DECLARE
  approval_expires_at TIMESTAMP(3);
  locked_review_digest TEXT;
  locked_message_sha256 TEXT;
  locked_max_stage0_debit_lamports BIGINT;
  locked_approval_issued_at TIMESTAMP(3);
  database_now TIMESTAMP(3);
  predecessor_revision BIGINT;
  payload JSONB;
  scope_payload JSONB;
  payload_observed_at TIMESTAMP(3);
  scope_issued_at TIMESTAMP(3);
  scope_expires_at TIMESTAMP(3);
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Stage 0 run-artifact evidence event % is append-only', OLD."runArtifactEvidenceEventId"
      USING ERRCODE = '23514';
  END IF;

  SELECT
    locked.locked_approval_expires_at,
    locked.locked_review_digest,
    locked.locked_message_sha256,
    locked.locked_max_stage0_debit_lamports,
    locked.locked_approval_issued_at
  INTO
    approval_expires_at,
    locked_review_digest,
    locked_message_sha256,
    locked_max_stage0_debit_lamports,
    locked_approval_issued_at
  FROM "lock_stage0_evidence_header_scope"(
    NEW."runStateId", NEW."projectWalletId", NEW."tenantId", NEW."candidateId",
    NEW."approvalId", NEW."approvalDigest", NEW."runId", NEW."projectWalletAddress"
  ) AS locked;

  IF NEW."revision" > 0 THEN
    SELECT event."revision"
      INTO predecessor_revision
    FROM "CappedDevnetStage0RunStateRunArtifactEvidenceEvent" AS event
    WHERE event."runStateId" = NEW."runStateId"
      AND event."revision" = NEW."revision" - 1
    FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Stage 0 run-artifact evidence event must be an exact successor revision'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  payload := NEW."artifactEvidenceCanonicalJson"::JSONB;
  IF NOT "stage0_json_object_has_exact_keys"(payload, ARRAY[
    'artifacts', 'kind', 'observedAtUnixMs', 'observedSlot', 'schemaVersion', 'scope', 'scopeDigest'
  ]::TEXT[])
    OR payload -> 'schemaVersion' IS DISTINCT FROM '1'::JSONB
    OR jsonb_typeof(payload -> 'kind') IS DISTINCT FROM 'string'
    OR payload ->> 'kind' IS DISTINCT FROM 'CAPPED_DEVNET_STAGE0_RUN_ARTIFACT_EVIDENCE'
    OR jsonb_typeof(payload -> 'scopeDigest') IS DISTINCT FROM 'string'
    OR payload ->> 'scopeDigest' IS DISTINCT FROM NEW."preReadinessScopeDigest" THEN
    RAISE EXCEPTION 'Stage 0 run-artifact evidence payload must use the exact typed schema and scope digest'
      USING ERRCODE = '23514';
  END IF;
  IF jsonb_typeof(payload -> 'artifacts') IS DISTINCT FROM 'array'
    OR jsonb_array_length(payload -> 'artifacts') <> 5 THEN
    RAISE EXCEPTION 'Stage 0 run-artifact evidence payload must retain all five artifact roles'
      USING ERRCODE = '23514';
  END IF;
  payload_observed_at := "stage0_unix_ms_timestamp"(payload ->> 'observedAtUnixMs');
  IF jsonb_typeof(payload -> 'observedAtUnixMs') IS DISTINCT FROM 'string'
    OR payload_observed_at IS NULL
    OR payload_observed_at IS DISTINCT FROM NEW."observedAt"
    OR jsonb_typeof(payload -> 'observedSlot') IS DISTINCT FROM 'string'
    OR NOT "stage0_is_u64_decimal"(payload ->> 'observedSlot')
    OR payload ->> 'observedSlot' IS DISTINCT FROM NEW."observedSlot" THEN
    RAISE EXCEPTION 'Stage 0 run-artifact evidence timestamp or slot does not match canonical payload data'
      USING ERRCODE = '23514';
  END IF;

  scope_payload := payload -> 'scope';
  IF NOT "stage0_json_object_has_exact_keys"(scope_payload, ARRAY[
    'approvalDigest', 'approvalExpiresAtUnixMs', 'approvalId', 'approvalIssuedAtUnixMs',
    'candidateId', 'kind', 'maxStage0DebitLamports', 'originalMessageSha256',
    'originalReviewDigest', 'projectWalletAddress', 'projectWalletId', 'runId',
    'schemaVersion', 'tenantId'
  ]::TEXT[])
    OR scope_payload -> 'schemaVersion' IS DISTINCT FROM '1'::JSONB
    OR jsonb_typeof(scope_payload -> 'kind') IS DISTINCT FROM 'string'
    OR scope_payload ->> 'kind' IS DISTINCT FROM 'CAPPED_DEVNET_STAGE0_PRE_READINESS_SCOPE'
    OR jsonb_typeof(scope_payload -> 'tenantId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(scope_payload -> 'projectWalletId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(scope_payload -> 'projectWalletAddress') IS DISTINCT FROM 'string'
    OR jsonb_typeof(scope_payload -> 'runId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(scope_payload -> 'candidateId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(scope_payload -> 'approvalId') IS DISTINCT FROM 'string'
    OR jsonb_typeof(scope_payload -> 'approvalDigest') IS DISTINCT FROM 'string'
    OR scope_payload ->> 'tenantId' IS DISTINCT FROM NEW."tenantId"
    OR scope_payload ->> 'projectWalletId' IS DISTINCT FROM NEW."projectWalletId"
    OR scope_payload ->> 'projectWalletAddress' IS DISTINCT FROM NEW."projectWalletAddress"
    OR scope_payload ->> 'runId' IS DISTINCT FROM NEW."runId"
    OR scope_payload ->> 'candidateId' IS DISTINCT FROM NEW."candidateId"
    OR scope_payload ->> 'approvalId' IS DISTINCT FROM NEW."approvalId"
    OR scope_payload ->> 'approvalDigest' IS DISTINCT FROM NEW."approvalDigest"
    OR jsonb_typeof(scope_payload -> 'originalReviewDigest') IS DISTINCT FROM 'string'
    OR jsonb_typeof(scope_payload -> 'originalMessageSha256') IS DISTINCT FROM 'string'
    OR scope_payload ->> 'originalReviewDigest' !~ '^sha256:[a-f0-9]{64}$'
    OR scope_payload ->> 'originalMessageSha256' !~ '^sha256:[a-f0-9]{64}$'
    OR scope_payload ->> 'originalReviewDigest' IS DISTINCT FROM locked_review_digest
    OR scope_payload ->> 'originalMessageSha256' IS DISTINCT FROM locked_message_sha256
    OR jsonb_typeof(scope_payload -> 'maxStage0DebitLamports') IS DISTINCT FROM 'string'
    OR scope_payload ->> 'maxStage0DebitLamports' !~ '^[1-9][0-9]{0,8}$'
    OR (char_length(scope_payload ->> 'maxStage0DebitLamports') = 9
      AND (scope_payload ->> 'maxStage0DebitLamports') > '400000000')
    OR scope_payload ->> 'maxStage0DebitLamports' IS DISTINCT FROM locked_max_stage0_debit_lamports::TEXT THEN
    RAISE EXCEPTION 'Stage 0 run-artifact evidence scope must match the exact immutable header scope'
      USING ERRCODE = '23514';
  END IF;
  scope_issued_at := "stage0_unix_ms_timestamp"(scope_payload ->> 'approvalIssuedAtUnixMs');
  scope_expires_at := "stage0_unix_ms_timestamp"(scope_payload ->> 'approvalExpiresAtUnixMs');
  IF jsonb_typeof(scope_payload -> 'approvalIssuedAtUnixMs') IS DISTINCT FROM 'string'
    OR jsonb_typeof(scope_payload -> 'approvalExpiresAtUnixMs') IS DISTINCT FROM 'string'
    OR scope_issued_at IS NULL
    OR scope_expires_at IS NULL
    OR scope_expires_at <= scope_issued_at
    OR scope_issued_at IS DISTINCT FROM locked_approval_issued_at
    OR scope_expires_at IS DISTINCT FROM approval_expires_at THEN
    RAISE EXCEPTION 'Stage 0 run-artifact evidence scope must retain valid approval timing'
      USING ERRCODE = '23514';
  END IF;

  -- The final sample occurs after payload and nested-scope validation while
  -- all scope and predecessor locks remain held.
  database_now := clock_timestamp()::timestamp(3);
  IF approval_expires_at <= database_now THEN
    RAISE EXCEPTION 'Stage 0 run-artifact evidence requires a live unexpired pending approval'
      USING ERRCODE = '23514';
  END IF;
  IF NEW."observedAt" > database_now THEN
    RAISE EXCEPTION 'Stage 0 run-artifact evidence observedAt cannot exceed the post-lock database clock'
      USING ERRCODE = '23514';
  END IF;
  NEW."recordedAt" := database_now;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0ArtifactEvidence_append_only"
BEFORE INSERT OR UPDATE OR DELETE ON "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_run_artifact_evidence_event"();
