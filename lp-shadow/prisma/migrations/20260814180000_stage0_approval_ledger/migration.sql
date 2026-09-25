-- Durable, one-use approval ledger for the capped Devnet Stage 0 test-mint
-- setup. This is deliberately distinct from the generic execution pipeline:
-- it records no Solana transaction, signature, custody material, or send
-- authorization.

-- CreateTable
CREATE TABLE "CappedDevnetStage0Approval" (
    "approvalId" TEXT NOT NULL,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "projectWalletId" TEXT NOT NULL,
    "approvedByTenantId" TEXT NOT NULL,
    "approvalDigest" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "projectWalletAddress" TEXT NOT NULL,
    "reviewDigest" TEXT NOT NULL,
    "messageSha256" TEXT NOT NULL,
    "maxStage0DebitLamports" BIGINT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "revision" BIGINT NOT NULL DEFAULT 0,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stateChangedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumptionId" TEXT,
    "failureCode" TEXT,

    CONSTRAINT "CappedDevnetStage0Approval_pkey" PRIMARY KEY ("approvalId")
);

-- CreateTable
CREATE TABLE "CappedDevnetStage0ApprovalConsumption" (
    "approvalId" TEXT NOT NULL,
    "consumptionId" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "failureCode" TEXT,

    CONSTRAINT "CappedDevnetStage0ApprovalConsumption_pkey" PRIMARY KEY ("approvalId")
);

-- CreateIndex
CREATE UNIQUE INDEX "CappedDevnetStage0Approval_consumptionId_key" ON "CappedDevnetStage0Approval"("consumptionId");

-- CreateIndex
CREATE UNIQUE INDEX "CappedDevnetStage0Approval_projectWalletId_runId_key" ON "CappedDevnetStage0Approval"("projectWalletId", "runId");

-- CreateIndex
CREATE INDEX "CappedDevnetStage0Approval_projectWalletId_state_expiresAt_idx" ON "CappedDevnetStage0Approval"("projectWalletId", "state", "expiresAt");

-- CreateIndex
CREATE INDEX "CappedDevnetStage0Approval_messageSha256_idx" ON "CappedDevnetStage0Approval"("messageSha256");

-- CreateIndex
CREATE UNIQUE INDEX "CappedDevnetStage0ApprovalConsumption_consumptionId_key" ON "CappedDevnetStage0ApprovalConsumption"("consumptionId");

-- CreateIndex
CREATE INDEX "CappedDevnetStage0ApprovalConsumption_state_claimedAt_idx" ON "CappedDevnetStage0ApprovalConsumption"("state", "claimedAt");

-- These checks bind the persisted row to the pure approval-state state
-- machine. They cannot authorize a signature; they merely make state rewind,
-- scope widening, and invalid terminal shapes fail at the database boundary.
ALTER TABLE "CappedDevnetStage0Approval"
  ADD CONSTRAINT "Stage0Approval_schema_version_check"
    CHECK ("schemaVersion" = 1),
  ADD CONSTRAINT "Stage0Approval_debit_check"
    CHECK ("maxStage0DebitLamports" > 0 AND "maxStage0DebitLamports" <= 400000000),
  ADD CONSTRAINT "Stage0Approval_digest_check"
    CHECK (
      "approvalDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "reviewDigest" ~ '^sha256:[a-f0-9]{64}$'
      AND "messageSha256" ~ '^sha256:[a-f0-9]{64}$'
    ),
  ADD CONSTRAINT "Stage0Approval_time_check"
    CHECK ("expiresAt" > "issuedAt" AND "stateChangedAt" >= "issuedAt"),
  ADD CONSTRAINT "Stage0Approval_state_shape_check"
    CHECK (
      ("state" = 'PENDING' AND "revision" = 0 AND "consumptionId" IS NULL AND "failureCode" IS NULL AND "stateChangedAt" = "issuedAt")
      OR ("state" = 'CONSUMING' AND "revision" = 1 AND "consumptionId" IS NOT NULL AND "failureCode" IS NULL)
      OR ("state" = 'CONSUMED' AND "revision" = 2 AND "consumptionId" IS NOT NULL AND "failureCode" IS NULL)
      OR ("state" = 'FAILED' AND "revision" = 2 AND "consumptionId" IS NOT NULL AND "failureCode" IN (
        'SIGNER_UNAVAILABLE',
        'SIGNER_REJECTED',
        'SIGNATURE_REJECTED',
        'APPROVAL_EXPIRED',
        'WORKER_ABORTED_OR_UNKNOWN'
      ))
    );

ALTER TABLE "CappedDevnetStage0ApprovalConsumption"
  ADD CONSTRAINT "Stage0ApprovalConsumption_state_shape_check"
    CHECK (
      ("state" = 'CONSUMING' AND "completedAt" IS NULL AND "failureCode" IS NULL)
      OR ("state" = 'CONSUMED' AND "completedAt" IS NOT NULL AND "failureCode" IS NULL)
      OR ("state" = 'FAILED' AND "completedAt" IS NOT NULL AND "failureCode" IN (
        'SIGNER_UNAVAILABLE',
        'SIGNER_REJECTED',
        'SIGNATURE_REJECTED',
        'APPROVAL_EXPIRED',
        'WORKER_ABORTED_OR_UNKNOWN'
      ))
    );

-- AddForeignKey
ALTER TABLE "CappedDevnetStage0Approval" ADD CONSTRAINT "Stage0Approval_wallet_fkey" FOREIGN KEY ("projectWalletId") REFERENCES "ProjectWallet"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CappedDevnetStage0Approval" ADD CONSTRAINT "Stage0Approval_approver_fkey" FOREIGN KEY ("approvedByTenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CappedDevnetStage0ApprovalConsumption" ADD CONSTRAINT "Stage0ApprovalConsumption_approval_fkey" FOREIGN KEY ("approvalId") REFERENCES "CappedDevnetStage0Approval"("approvalId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The parent and its one child are written together by the approval store. A
-- normal check constraint cannot inspect a second table, so deferred constraint
-- triggers enforce their exact one-to-one state relationship at commit time.
-- Deferral intentionally permits the short claim/terminal transaction to
-- update the parent and child in either safe order, while rejecting a committed
-- PENDING parent with a child, a terminal parent without a child, or any
-- disagreement on state, consumption ID, or terminal failure code.
CREATE OR REPLACE FUNCTION "enforce_stage0_approval_consumption_consistency"()
RETURNS TRIGGER AS $$
DECLARE
  parent_state TEXT;
  parent_consumption_id TEXT;
  parent_failure_code TEXT;
  child_state TEXT;
  child_consumption_id TEXT;
  child_failure_code TEXT;
  checked_approval_id TEXT;
BEGIN
  IF TG_TABLE_NAME = 'CappedDevnetStage0Approval' THEN
    IF NEW."state" = 'PENDING' THEN
      IF EXISTS (
        SELECT 1
        FROM "CappedDevnetStage0ApprovalConsumption" AS child
        WHERE child."approvalId" = NEW."approvalId"
      ) THEN
        RAISE EXCEPTION 'PENDING Stage 0 approval % cannot retain a consumption row', NEW."approvalId"
          USING ERRCODE = '23514';
      END IF;
      RETURN NULL;
    END IF;

    SELECT child."state", child."consumptionId", child."failureCode"
      INTO child_state, child_consumption_id, child_failure_code
    FROM "CappedDevnetStage0ApprovalConsumption" AS child
    WHERE child."approvalId" = NEW."approvalId";

    IF NOT FOUND
      OR child_state IS DISTINCT FROM NEW."state"
      OR child_consumption_id IS DISTINCT FROM NEW."consumptionId"
      OR child_failure_code IS DISTINCT FROM NEW."failureCode" THEN
      RAISE EXCEPTION 'Stage 0 approval % and consumption row must have identical durable state', NEW."approvalId"
        USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
  END IF;

  checked_approval_id := CASE WHEN TG_OP = 'DELETE' THEN OLD."approvalId" ELSE NEW."approvalId" END;
  SELECT parent."state", parent."consumptionId", parent."failureCode"
    INTO parent_state, parent_consumption_id, parent_failure_code
  FROM "CappedDevnetStage0Approval" AS parent
  WHERE parent."approvalId" = checked_approval_id;

  -- The foreign key protects child insertion without a parent. If a parent is
  -- removed in a future migration, there is no parent relationship left to
  -- validate here; this migration itself uses ON DELETE RESTRICT.
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Stage 0 approval % cannot lose its required consumption row', checked_approval_id
      USING ERRCODE = '23514';
  END IF;

  IF parent_state = 'PENDING'
    OR parent_state IS DISTINCT FROM NEW."state"
    OR parent_consumption_id IS DISTINCT FROM NEW."consumptionId"
    OR parent_failure_code IS DISTINCT FROM NEW."failureCode" THEN
    RAISE EXCEPTION 'Stage 0 approval % and consumption row must have identical durable state', checked_approval_id
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "Stage0Approval_parent_consumption_consistency"
AFTER INSERT OR UPDATE ON "CappedDevnetStage0Approval"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_approval_consumption_consistency"();

CREATE CONSTRAINT TRIGGER "Stage0ApprovalConsumption_parent_consistency"
AFTER INSERT OR UPDATE OR DELETE ON "CappedDevnetStage0ApprovalConsumption"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION "enforce_stage0_approval_consumption_consistency"();
