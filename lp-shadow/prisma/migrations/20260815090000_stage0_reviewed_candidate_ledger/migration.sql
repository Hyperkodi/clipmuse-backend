-- Durable, server-owned reviewed-candidate ledger for the capped Devnet
-- Stage 0 setup. A candidate is a short-lived confirmation prompt only: it
-- stores no signature, serialized transaction, signer, custody material, RPC
-- capability, or broadcast authority. The existing approval ledger remains
-- the separate one-use authorization boundary.

-- CreateTable
CREATE TABLE "CappedDevnetStage0ReviewedCandidate" (
    "candidateId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "projectWalletId" TEXT NOT NULL,
    "approvedByTenantId" TEXT NOT NULL,
    "reviewedInputDigest" TEXT NOT NULL,
    "reviewedInputJson" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "projectWalletAddress" TEXT NOT NULL,
    "reviewDigest" TEXT NOT NULL,
    "messageSha256" TEXT NOT NULL,
    "maxStage0DebitLamports" BIGINT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING_CONFIRMATION',
    "revision" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stateChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "issuanceAttemptId" TEXT,
    "issuedApprovalId" TEXT,
    "failureCode" TEXT,

    CONSTRAINT "CappedDevnetStage0ReviewedCandidate_pkey" PRIMARY KEY ("candidateId")
);

-- CreateIndex
CREATE UNIQUE INDEX "CappedDevnetStage0ReviewedCandidate_issuanceAttemptId_key"
  ON "CappedDevnetStage0ReviewedCandidate"("issuanceAttemptId");

-- CreateIndex
CREATE UNIQUE INDEX "CappedDevnetStage0ReviewedCandidate_issuedApprovalId_key"
  ON "CappedDevnetStage0ReviewedCandidate"("issuedApprovalId");

-- CreateIndex
CREATE UNIQUE INDEX "CappedDevnetStage0ReviewedCandidate_projectWalletId_runId_key"
  ON "CappedDevnetStage0ReviewedCandidate"("projectWalletId", "runId");

-- One wallet has one in-flight confirmation at a time. Terminal candidates
-- remain immutable audit history, while a new reviewed run may create a new
-- candidate after the earlier one is terminal.
CREATE UNIQUE INDEX "CappedDevnetStage0ReviewedCandidate_one_active_wallet_key"
  ON "CappedDevnetStage0ReviewedCandidate"("projectWalletId")
  WHERE "state" IN ('PENDING_CONFIRMATION', 'ISSUING');

-- CreateIndex
CREATE INDEX "CappedDevnetStage0ReviewedCandidate_approvedByTenantId_state_expiresAt_idx"
  ON "CappedDevnetStage0ReviewedCandidate"("approvedByTenantId", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "CappedDevnetStage0ReviewedCandidate_projectWalletId_state_expiresAt_idx"
  ON "CappedDevnetStage0ReviewedCandidate"("projectWalletId", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "CappedDevnetStage0ReviewedCandidate_reviewDigest_idx"
  ON "CappedDevnetStage0ReviewedCandidate"("reviewDigest");

-- The state shape prevents a confirmation race from being reused. An ISSUING
-- row has a server-owned attempt ID; an ISSUED row is permanently bound to
-- exactly one approval; failures never retain a potentially misleading
-- approval relation. The five-minute ceiling is a database invariant, not a
-- caller-selected value.
ALTER TABLE "CappedDevnetStage0ReviewedCandidate"
  ADD CONSTRAINT "Stage0ReviewedCandidate_schema_version_check"
    CHECK ("schemaVersion" = 1),
  ADD CONSTRAINT "Stage0ReviewedCandidate_debit_check"
    CHECK ("maxStage0DebitLamports" > 0 AND "maxStage0DebitLamports" <= 400000000),
  ADD CONSTRAINT "Stage0ReviewedCandidate_digest_check"
    CHECK (
      "reviewedInputDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "reviewDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "messageSha256" ~ '^sha256:[a-f0-9]{64}$'
    ),
  ADD CONSTRAINT "Stage0ReviewedCandidate_input_check"
    CHECK (char_length("reviewedInputJson") > 0 AND char_length("reviewedInputJson") <= 262144),
  ADD CONSTRAINT "Stage0ReviewedCandidate_time_check"
    CHECK (
      "expiresAt" > "createdAt"
      AND "expiresAt" <= "createdAt" + INTERVAL '5 minutes'
      AND "stateChangedAt" >= "createdAt"
    ),
  ADD CONSTRAINT "Stage0ReviewedCandidate_state_shape_check"
    CHECK (
      (
        "state" = 'PENDING_CONFIRMATION'
        AND "revision" = 0
        AND "issuanceAttemptId" IS NULL
        AND "issuedApprovalId" IS NULL
        AND "failureCode" IS NULL
        AND "stateChangedAt" = "createdAt"
      )
      OR (
        "state" = 'ISSUING'
        AND "revision" = 1
        AND "issuanceAttemptId" IS NOT NULL
        AND "issuedApprovalId" IS NULL
        AND "failureCode" IS NULL
      )
      OR (
        "state" = 'ISSUED'
        AND "revision" = 2
        AND "issuanceAttemptId" IS NOT NULL
        AND "issuedApprovalId" IS NOT NULL
        AND "failureCode" IS NULL
      )
      OR (
        "state" = 'FAILED'
        AND "revision" = 2
        AND "issuanceAttemptId" IS NOT NULL
        AND "issuedApprovalId" IS NULL
        AND "failureCode" IN (
          'APPROVAL_ISSUANCE_BLOCKED',
          'CANDIDATE_INPUT_INVALID'
        )
      )
      OR (
        "state" = 'EXPIRED'
        AND "revision" = 1
        AND "issuanceAttemptId" IS NULL
        AND "issuedApprovalId" IS NULL
        AND "failureCode" IS NULL
      )
    );

-- AddForeignKey
ALTER TABLE "CappedDevnetStage0ReviewedCandidate"
  ADD CONSTRAINT "Stage0ReviewedCandidate_wallet_fkey"
  FOREIGN KEY ("projectWalletId") REFERENCES "ProjectWallet"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CappedDevnetStage0ReviewedCandidate"
  ADD CONSTRAINT "Stage0ReviewedCandidate_approver_fkey"
  FOREIGN KEY ("approvedByTenantId") REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CappedDevnetStage0ReviewedCandidate"
  ADD CONSTRAINT "Stage0ReviewedCandidate_issued_approval_fkey"
  FOREIGN KEY ("issuedApprovalId") REFERENCES "CappedDevnetStage0Approval"("approvalId")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Candidate inputs and their derived scope are write-once. State bookkeeping
-- may change through the store's compare-and-swap, but no SQL client can turn
-- a displayed review into a different reviewed message after creation.
CREATE OR REPLACE FUNCTION "enforce_stage0_reviewed_candidate_immutable_scope"()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW."candidateId" IS DISTINCT FROM OLD."candidateId"
    OR NEW."schemaVersion" IS DISTINCT FROM OLD."schemaVersion"
    OR NEW."projectWalletId" IS DISTINCT FROM OLD."projectWalletId"
    OR NEW."approvedByTenantId" IS DISTINCT FROM OLD."approvedByTenantId"
    OR NEW."reviewedInputDigest" IS DISTINCT FROM OLD."reviewedInputDigest"
    OR NEW."reviewedInputJson" IS DISTINCT FROM OLD."reviewedInputJson"
    OR NEW."runId" IS DISTINCT FROM OLD."runId"
    OR NEW."projectWalletAddress" IS DISTINCT FROM OLD."projectWalletAddress"
    OR NEW."reviewDigest" IS DISTINCT FROM OLD."reviewDigest"
    OR NEW."messageSha256" IS DISTINCT FROM OLD."messageSha256"
    OR NEW."maxStage0DebitLamports" IS DISTINCT FROM OLD."maxStage0DebitLamports"
    OR NEW."expiresAt" IS DISTINCT FROM OLD."expiresAt"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt" THEN
    RAISE EXCEPTION 'Stage 0 reviewed candidate immutable scope cannot change'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0ReviewedCandidate_immutable_scope"
BEFORE UPDATE ON "CappedDevnetStage0ReviewedCandidate"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_reviewed_candidate_immutable_scope"();

-- The shape check above validates a single row, but not the direction of a
-- state transition. This trigger makes candidate progression monotonic and
-- prohibits deletion of durable review/approval evidence. In particular, an
-- unconfirmed row can expire only according to the database clock.
CREATE OR REPLACE FUNCTION "enforce_stage0_reviewed_candidate_transition"()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stage 0 reviewed candidate % is durable and cannot be deleted', OLD."candidateId"
      USING ERRCODE = '23514';
  END IF;

  IF OLD."state" = 'PENDING_CONFIRMATION' THEN
    IF NEW."state" = 'ISSUING' AND NEW."revision" = 1 THEN
      RETURN NEW;
    END IF;
    IF NEW."state" = 'EXPIRED' AND NEW."revision" = 1 AND OLD."expiresAt" <= clock_timestamp() THEN
      RETURN NEW;
    END IF;
  ELSIF OLD."state" = 'ISSUING' THEN
    IF (NEW."state" = 'ISSUED' OR NEW."state" = 'FAILED') AND NEW."revision" = 2 THEN
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'invalid monotonic Stage 0 reviewed candidate transition % -> %', OLD."state", NEW."state"
    USING ERRCODE = '23514';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0ReviewedCandidate_monotonic_transition"
BEFORE UPDATE OR DELETE ON "CappedDevnetStage0ReviewedCandidate"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_reviewed_candidate_transition"();

-- Separate foreign keys ensure both parent rows exist, while this trigger
-- makes their ownership/address relationship exact. It prevents a corrupt or
-- direct SQL row for tenant B from occupying tenant A's wallet candidate slot.
CREATE OR REPLACE FUNCTION "enforce_stage0_reviewed_candidate_wallet_owner"()
RETURNS TRIGGER AS $$
DECLARE
  wallet_tenant_id TEXT;
  wallet_public_key TEXT;
BEGIN
  SELECT wallet."tenantId", wallet."publicKey"
    INTO wallet_tenant_id, wallet_public_key
  FROM "ProjectWallet" AS wallet
  WHERE wallet."id" = NEW."projectWalletId";

  IF NOT FOUND
    OR wallet_tenant_id IS DISTINCT FROM NEW."approvedByTenantId"
    OR wallet_public_key IS DISTINCT FROM NEW."projectWalletAddress" THEN
    RAISE EXCEPTION 'Stage 0 reviewed candidate must match its tenant-owned project wallet'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0ReviewedCandidate_wallet_owner"
BEFORE INSERT OR UPDATE ON "CappedDevnetStage0ReviewedCandidate"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_reviewed_candidate_wallet_owner"();

-- An approval may be inserted by the existing approval ledger in a separate
-- transaction after a candidate claimed its confirmation. Lock the exact
-- candidate scope before that insert so candidate finalization and a matching
-- approval insert cannot pass each other: an approval is allowed only while
-- the matching candidate remains ISSUING. This rejects a late insert after a
-- concrete FAILED/EXPIRED terminal state and prevents an orphan approval.
CREATE OR REPLACE FUNCTION "enforce_stage0_approval_candidate_issuance_gate"()
RETURNS TRIGGER AS $$
DECLARE
  candidate_state TEXT;
BEGIN
  SELECT candidate."state"
    INTO candidate_state
  FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
  WHERE candidate."projectWalletId" = NEW."projectWalletId"
    AND candidate."approvedByTenantId" = NEW."approvedByTenantId"
    AND candidate."runId" = NEW."runId"
    AND candidate."projectWalletAddress" = NEW."projectWalletAddress"
    AND candidate."reviewDigest" = NEW."reviewDigest"
    AND candidate."messageSha256" = NEW."messageSha256"
    AND candidate."maxStage0DebitLamports" = NEW."maxStage0DebitLamports"
  FOR UPDATE;

  IF FOUND AND candidate_state <> 'ISSUING' THEN
    RAISE EXCEPTION 'Stage 0 approval cannot be inserted while matching candidate is %', candidate_state
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Stage0Approval_candidate_issuance_gate"
BEFORE INSERT OR UPDATE OF
  "projectWalletId", "approvedByTenantId", "runId", "projectWalletAddress",
  "reviewDigest", "messageSha256", "maxStage0DebitLamports"
ON "CappedDevnetStage0Approval"
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_approval_candidate_issuance_gate"();

-- A foreign key proves the approval exists, but it cannot prove that it is the
-- approval for the candidate's exact immutable reviewed scope. Deferred
-- triggers make that relationship structural at commit time and also reject
-- later tampering with a bound approval row.
CREATE OR REPLACE FUNCTION "enforce_stage0_reviewed_candidate_approval_consistency"()
RETURNS TRIGGER AS $$
DECLARE
  checked_candidate_id TEXT;
  checked_approval_id TEXT;
  candidate_project_wallet_id TEXT;
  candidate_tenant_id TEXT;
  candidate_run_id TEXT;
  candidate_wallet_address TEXT;
  candidate_review_digest TEXT;
  candidate_message_sha256 TEXT;
  candidate_max_debit BIGINT;
  candidate_state TEXT;
  candidate_issued_approval_id TEXT;
  approval_project_wallet_id TEXT;
  approval_tenant_id TEXT;
  approval_run_id TEXT;
  approval_wallet_address TEXT;
  approval_review_digest TEXT;
  approval_message_sha256 TEXT;
  approval_max_debit BIGINT;
BEGIN
  IF TG_TABLE_NAME = 'CappedDevnetStage0ReviewedCandidate' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN NULL;
    END IF;

    checked_candidate_id := NEW."candidateId";
    SELECT
      candidate."projectWalletId", candidate."approvedByTenantId", candidate."runId",
      candidate."projectWalletAddress", candidate."reviewDigest", candidate."messageSha256",
      candidate."maxStage0DebitLamports", candidate."state", candidate."issuedApprovalId"
    INTO
      candidate_project_wallet_id, candidate_tenant_id, candidate_run_id,
      candidate_wallet_address, candidate_review_digest, candidate_message_sha256,
      candidate_max_debit, candidate_state, candidate_issued_approval_id
    FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
    WHERE candidate."candidateId" = checked_candidate_id;

    IF NOT FOUND OR candidate_state <> 'ISSUED' THEN
      RETURN NULL;
    END IF;
    checked_approval_id := candidate_issued_approval_id;
  ELSE
    checked_approval_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."approvalId" ELSE NEW."approvalId" END;
    SELECT
      candidate."projectWalletId", candidate."approvedByTenantId", candidate."runId",
      candidate."projectWalletAddress", candidate."reviewDigest", candidate."messageSha256",
      candidate."maxStage0DebitLamports", candidate."state", candidate."issuedApprovalId"
    INTO
      candidate_project_wallet_id, candidate_tenant_id, candidate_run_id,
      candidate_wallet_address, candidate_review_digest, candidate_message_sha256,
      candidate_max_debit, candidate_state, candidate_issued_approval_id
    FROM "CappedDevnetStage0ReviewedCandidate" AS candidate
    WHERE candidate."issuedApprovalId" = checked_approval_id;

    IF NOT FOUND THEN
      RETURN NULL;
    END IF;
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'issued Stage 0 candidate cannot lose approval %', checked_approval_id
        USING ERRCODE = '23514';
    END IF;
  END IF;

  SELECT
    approval."projectWalletId", approval."approvedByTenantId", approval."runId",
    approval."projectWalletAddress", approval."reviewDigest", approval."messageSha256",
    approval."maxStage0DebitLamports"
  INTO
    approval_project_wallet_id, approval_tenant_id, approval_run_id,
    approval_wallet_address, approval_review_digest, approval_message_sha256,
    approval_max_debit
  FROM "CappedDevnetStage0Approval" AS approval
  WHERE approval."approvalId" = checked_approval_id;

  IF NOT FOUND
    OR approval_project_wallet_id IS DISTINCT FROM candidate_project_wallet_id
    OR approval_tenant_id IS DISTINCT FROM candidate_tenant_id
    OR approval_run_id IS DISTINCT FROM candidate_run_id
    OR approval_wallet_address IS DISTINCT FROM candidate_wallet_address
    OR approval_review_digest IS DISTINCT FROM candidate_review_digest
    OR approval_message_sha256 IS DISTINCT FROM candidate_message_sha256
    OR approval_max_debit IS DISTINCT FROM candidate_max_debit THEN
    RAISE EXCEPTION 'issued Stage 0 candidate and approval must have identical immutable scope'
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "Stage0ReviewedCandidate_issued_approval_consistency"
AFTER INSERT OR UPDATE ON "CappedDevnetStage0ReviewedCandidate"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_reviewed_candidate_approval_consistency"();

CREATE CONSTRAINT TRIGGER "Stage0Approval_reviewed_candidate_consistency"
AFTER INSERT OR UPDATE OR DELETE ON "CappedDevnetStage0Approval"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_reviewed_candidate_approval_consistency"();
