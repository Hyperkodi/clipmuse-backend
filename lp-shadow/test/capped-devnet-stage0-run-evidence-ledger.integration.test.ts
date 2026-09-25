/**
 * Opt-in lifecycle coverage for the append-only Stage 0 evidence-ledger
 * migration.
 *
 * The suite is skipped unless its dedicated safety gate accepts a named local
 * Docker scratch database. It writes only unique durable rows and deliberately
 * does not clean or truncate them: the disposable database owns disposal.
 * No signer, retained keypair, RPC call, Devnet call, or broadcast path is
 * used here.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { NATIVE_MINT } from '@solana/spl-token';
import { PublicKey } from '@solana/web3.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TransactionClient } from '../src/generated/prisma/internal/prismaNamespace.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
  canonicalizeCappedInitialLiquidityStage0ApprovalPayload,
  digestCappedInitialLiquidityStage0ApprovalPayload,
} from '../src/devnet/cappedInitialLiquidityStage0ApprovalState.js';
import { prepareCappedInitialLiquidityStage0Approval } from '../src/devnet/cappedInitialLiquidityStage0ApprovalPreparation.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
  prepareCappedInitialLiquidityStage0PreReadinessScope,
} from '../src/devnet/cappedInitialLiquidityStage0PreReadinessScope.js';
import {
  CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
  CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
  buildCappedInitialLiquidityProxyPlan,
} from '../src/devnet/cappedInitialLiquidityProxyPlan.js';
import { assessCappedDevnetInitialLiquiditySafety } from '../src/devnet/cappedInitialLiquidityPolicy.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
  reviewCappedInitialLiquidityStage0,
} from '../src/devnet/cappedInitialLiquidityStage0Review.js';
import {
  createCappedInitialLiquidityStage0EvidenceReadService,
} from '../src/devnet/cappedInitialLiquidityStage0EvidenceReadService.js';
import {
  digestCappedInitialLiquidityStage0ReviewedCandidateInput,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidatePayload.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES,
  canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence,
  digestCappedInitialLiquidityStage0RunArtifactEvidence,
  serializeCappedInitialLiquidityStage0RunArtifactEvidence,
} from '../src/devnet/cappedInitialLiquidityStage0RunArtifactEvidence.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
  canonicalizeCappedInitialLiquidityStage0RunStateSnapshot,
  digestCappedInitialLiquidityStage0RunStateSnapshot,
  serializeCappedInitialLiquidityStage0RunStateSnapshot,
  type CappedInitialLiquidityStage0RunStateSnapshot,
} from '../src/devnet/cappedInitialLiquidityStage0RunState.js';
import {
  buildCappedInitialLiquidityTestMintSetupPlan,
  deriveCappedInitialLiquidityTestMintAddress,
} from '../src/devnet/cappedInitialLiquidityTestMintPlan.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_LEGACY_SPL_TOKEN_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_TOKEN_2022_PROGRAM_ID,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
  canonicalizeCappedInitialLiquidityStage0WalletAssetInventory,
  digestCappedInitialLiquidityStage0WalletAssetInventory,
  serializeCappedInitialLiquidityStage0WalletAssetInventory,
} from '../src/devnet/cappedInitialLiquidityStage0WalletAssetInventory.js';
import { disconnectPrisma, getPrisma } from '../src/ledger/prisma.js';
import {
  canRunStage0EvidenceDatabaseIntegrationTests,
  STAGE0_EVIDENCE_DATABASE_SCRATCH_MARKER,
} from './helpers/stage0EvidenceDatabaseIntegration.js';

const databaseUrl = process.env.DATABASE_URL;
const canMutateExplicitScratchDatabase = canRunStage0EvidenceDatabaseIntegrationTests();
const suiteSuffix = randomUUID().replaceAll('-', '');
const LIVE_APPROVAL_WINDOW_MS = 299_000n;
const SENTINEL_RECORDED_AT_UNIX_MS = 1_000n;

type DatabaseClockRow = Readonly<{ now: Date }>;

type ScratchFixture = Readonly<{
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  candidateId: string;
  approvalId: string;
  approvalDigest: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
  approvalIssuedAtUnixMs: bigint;
  approvalExpiresAtUnixMs: bigint;
  runId: string;
  runStateId: string;
}>;

type InventoryEvidence = Readonly<{
  canonicalJson: string;
  digest: string;
  observedAtUnixMs: bigint;
  observedSlot: bigint;
}>;

type ArtifactEvidence = Readonly<{
  canonicalJson: string;
  digest: string;
  preReadinessScopeDigest: string;
  observedAtUnixMs: bigint;
  observedSlot: bigint;
}>;

type ReaderReadyCandidateMaterial = Readonly<{
  reviewedInputCanonicalJson: string;
  reviewedInputDigest: string;
  reviewDigest: string;
  messageSha256: string;
  maxStage0DebitLamports: bigint;
}>;

type RunStateSnapshotEvidence = Readonly<{
  snapshotEventId: string;
  canonicalJson: string;
  digest: string;
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot;
}>;

function digest(label: string): string {
  return `sha256:${createHash('sha256').update(label).digest('hex')}`;
}

function randomPublicAddress(): string {
  // Public fixture data only. This does not create or retain a keypair.
  return new PublicKey(randomBytes(32)).toBase58();
}

function randomOnCurvePublicAddress(): string {
  // A reviewed test-mint plan derives an associated token account, whose
  // owner must be on curve. Select only a public point; no private key or
  // signing capability is generated or retained by this fixture.
  for (let attempt = 0; attempt < 1_024; attempt += 1) {
    const candidate = new PublicKey(randomBytes(32));
    if (PublicKey.isOnCurve(candidate.toBytes())) return candidate.toBase58();
  }
  throw new Error('could not generate an on-curve public reader-fixture wallet address');
}

function dateFromUnixMilliseconds(value: bigint): Date {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('test timestamp is not representable as a JavaScript Date');
  }
  return new Date(Number(value));
}

function eventIdentifier(prefix: string, label: string): string {
  return `${prefix}-${label}-${randomUUID().replaceAll('-', '')}`;
}

function must<T>(value: T | null, message: string): T {
  if (value === null) throw new Error(message);
  return value;
}

/**
 * Build a uniquely scoped, fully rehydratable candidate input without any
 * signer, RPC, transaction send, or Devnet dependency. The existing trigger
 * fixture intentionally uses arbitrary candidate bytes; the advisory reader
 * correctly requires the stronger persisted reviewed-input proof below.
 */
async function readerReadyCandidateMaterialFor(
  projectWalletAddress: string,
  runId: string,
): Promise<ReaderReadyCandidateMaterial> {
  const projectWallet = new PublicKey(projectWalletAddress);
  if (!PublicKey.isOnCurve(projectWallet.toBytes())) {
    throw new Error('reader-fixture project wallet must be an on-curve public address');
  }
  const disposableTokenMint = await deriveCappedInitialLiquidityTestMintAddress(
    projectWalletAddress,
    runId,
  );
  const blueprint = buildCappedInitialLiquidityProxyPlan({
    safetyReport: assessCappedDevnetInitialLiquiditySafety({
      expectedWalletAddress: projectWalletAddress,
      actualWalletAddress: projectWalletAddress,
      runId,
      isDevnet: true,
      actions: ['CREATE_POOL', 'OPEN_POSITION'],
      sweepRequested: false,
      state: {
        runIdIsFresh: true,
        hasExistingPoolForRun: false,
        hasExistingPositionForRun: false,
        hasPendingIntentForRun: false,
        hasUnexpectedWalletAssets: false,
      },
      budget: {
        walletBalanceLamports: 5_000_000_000n,
        maxSpendLamports: 2_400_000_000n,
        liquidityLamports: 2_000_000_000n,
        overheadLamports: 400_000_000n,
        minimumReserveLamports: 2_500_000_000n,
      },
    }),
    launch: {
      tokenAmount: 151_515.151515,
      solAmount: 2,
      tokenSupply: 1_000_000_000,
      tokenDecimals: 6,
      solPriceUsd: null,
      binStepBps: 50,
      baseFeeBps: 30,
      distributionShape: 'SPOT',
      totalBins: 69,
      buyerOrderSol: 0.1,
      maxBuyerImpactBps: 100,
      gasReserveSol: 0.05,
    },
    reviewedOpening: {
      intendedPriceSolPerToken: CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_PRICE_SOL_PER_TOKEN,
      expectedActiveBinId: CAPPED_INITIAL_LIQUIDITY_PROXY_REVIEWED_ACTIVE_BIN_ID,
    },
    proxy: {
      cluster: 'devnet',
      targetPoolType: 'CUSTOMIZABLE_PROXY',
      claimsProductionStandard: false,
      projectWalletAddress,
      disposableTokenLifecycle: 'CREATE_FRESH_IN_RUN',
      legs: [
        {
          role: 'DISPOSABLE_TEST_TOKEN',
          mint: disposableTokenMint,
          amountAtomic: CAPPED_INITIAL_LIQUIDITY_PROXY_DISPOSABLE_TOKEN_ATOMIC_AMOUNT,
        },
        {
          role: 'WRAPPED_SOL',
          mint: NATIVE_MINT.toBase58(),
          amountAtomic: 2_000_000_000n,
        },
      ],
    },
    requestedActions: ['CREATE_POOL', 'OPEN_POSITION'],
    cleanupRequested: false,
    sweepRequested: false,
  });
  if (blueprint.blueprint === null) {
    throw new Error('expected an offline reader-fixture proxy blueprint');
  }
  const setup = await buildCappedInitialLiquidityTestMintSetupPlan(blueprint.blueprint);
  if (setup.plan === null) {
    throw new Error('expected an offline reader-fixture test-mint plan');
  }
  const plan = setup.plan;
  const recentBlockhash = randomPublicAddress();
  const observed = {
    genesisHash: CAPPED_INITIAL_LIQUIDITY_STAGE0_DEVNET_GENESIS_HASH,
    signerPublicAddress: projectWalletAddress,
    run: { runId, isFresh: true, isClean: true },
    mint: { address: plan.mint.address, isUnallocated: true },
    projectTokenAta: { address: plan.projectTokenAta.address, isUnallocated: true },
    walletBalanceLamports: 5_000_000_000n,
    quote: {
      mintAccountRentLamports: 1_461_600n,
      projectTokenAtaRentLamports: 2_039_280n,
      feeLamports: 5_000n,
      blockhash: recentBlockhash,
    },
    recentBlockhash: { value: recentBlockhash, isRecent: true },
  };
  const priorReview = await reviewCappedInitialLiquidityStage0({ plan, observed });
  if (priorReview.status !== 'READY_FOR_HUMAN_REVIEW') {
    throw new Error('expected an offline reader-fixture Stage 0 review');
  }
  const input = Object.freeze({ plan, observed, priorReview });
  const prepared = await prepareCappedInitialLiquidityStage0Approval(input);
  if (prepared.status !== 'READY' || prepared.scope === null) {
    throw new Error('expected a rehydratable reader-fixture reviewed scope');
  }
  return Object.freeze({
    reviewedInputCanonicalJson: must(
      serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input),
      'expected serializable reader-fixture candidate input',
    ),
    reviewedInputDigest: must(
      digestCappedInitialLiquidityStage0ReviewedCandidateInput(input),
      'expected digestible reader-fixture candidate input',
    ),
    reviewDigest: prepared.scope.reviewDigest,
    messageSha256: prepared.scope.messageSha256,
    maxStage0DebitLamports: prepared.scope.maxStage0DebitLamports,
  });
}

function approvalPayloadFor(fixture: ScratchFixture) {
  return must(canonicalizeCappedInitialLiquidityStage0ApprovalPayload({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
    approvalId: fixture.approvalId,
    authorization: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION,
    approved: true,
    stage: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
    runId: fixture.runId,
    projectWalletAddress: fixture.projectWalletAddress,
    reviewDigest: fixture.reviewDigest,
    messageSha256: fixture.messageSha256,
    maxStage0DebitLamports: fixture.maxStage0DebitLamports,
    expiresAtUnixMs: fixture.approvalExpiresAtUnixMs,
  }), 'expected canonical scratch approval payload');
}

function preReadinessScopeFor(fixture: ScratchFixture) {
  const approval = approvalPayloadFor(fixture);
  const prepared = prepareCappedInitialLiquidityStage0PreReadinessScope({
    candidate: {
      candidateId: fixture.candidateId,
      projectWalletId: fixture.projectWalletId,
      approvedByTenantId: fixture.tenantId,
      state: 'ISSUED',
      runId: fixture.runId,
      projectWalletAddress: fixture.projectWalletAddress,
      reviewDigest: fixture.reviewDigest,
      messageSha256: fixture.messageSha256,
      maxStage0DebitLamports: fixture.maxStage0DebitLamports,
      issuedApprovalId: fixture.approvalId,
      failureCode: null,
    },
    approval: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_RECORD_KIND,
      approval,
      approvalDigest: fixture.approvalDigest,
      state: 'PENDING',
      revision: 0n,
      issuedAtUnixMs: fixture.approvalIssuedAtUnixMs,
      stateChangedAtUnixMs: fixture.approvalIssuedAtUnixMs,
      consumptionId: null,
      failureCode: null,
    },
    activeScope: {
      schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_SCHEMA_VERSION,
      kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_DECLARED_ACTIVE_SCOPE_KIND,
      tenantId: fixture.tenantId,
      projectWalletId: fixture.projectWalletId,
      projectWalletAddress: fixture.projectWalletAddress,
      runId: fixture.runId,
      state: 'ACTIVE',
    },
  });
  if (prepared.scope === null || prepared.scopeDigest === null) {
    throw new Error('expected canonical scratch pre-readiness scope');
  }
  return prepared;
}

function inventoryEvidenceFor(
  fixture: ScratchFixture,
  observedAtUnixMs: bigint,
  observedSlot: bigint = 100n,
): InventoryEvidence {
  const snapshot = must(canonicalizeCappedInitialLiquidityStage0WalletAssetInventory({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND,
    projectWalletAddress: fixture.projectWalletAddress,
    observedAtUnixMs,
    observedSlot,
    programObservations: [
      {
        program: 'SPL_TOKEN',
        programId: CAPPED_INITIAL_LIQUIDITY_STAGE0_LEGACY_SPL_TOKEN_PROGRAM_ID,
        enumerationStatus: 'COMPLETE',
        contextSlot: observedSlot,
        contextBlockTimeUnixMs: observedAtUnixMs,
        enumeratedAccountCount: 0,
        accounts: [],
      },
      {
        program: 'TOKEN_2022',
        programId: CAPPED_INITIAL_LIQUIDITY_STAGE0_TOKEN_2022_PROGRAM_ID,
        enumerationStatus: 'COMPLETE',
        contextSlot: observedSlot,
        contextBlockTimeUnixMs: observedAtUnixMs,
        enumeratedAccountCount: 0,
        accounts: [],
      },
    ],
  }), 'expected canonical scratch wallet inventory');
  return Object.freeze({
    canonicalJson: must(
      serializeCappedInitialLiquidityStage0WalletAssetInventory(snapshot),
      'expected serializable scratch wallet inventory',
    ),
    digest: must(
      digestCappedInitialLiquidityStage0WalletAssetInventory(snapshot),
      'expected digestible scratch wallet inventory',
    ),
    observedAtUnixMs: snapshot.observedAtUnixMs,
    observedSlot: snapshot.observedSlot,
  });
}

function artifactEvidenceFor(
  fixture: ScratchFixture,
  observedAtUnixMs: bigint,
  observedSlot: bigint = 100n,
): ArtifactEvidence {
  const prepared = preReadinessScopeFor(fixture);
  const snapshot = must(canonicalizeCappedInitialLiquidityStage0RunArtifactEvidence({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND,
    scope: prepared.scope,
    scopeDigest: prepared.scopeDigest,
    observedAtUnixMs,
    observedSlot,
    artifacts: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES.map((artifactType) => ({
      artifactType,
      correlation: 'NONE',
      expectedArtifactReference: null,
      observedArtifactReference: null,
      observedArtifactDigest: null,
    })),
  }), 'expected canonical scratch run-artifact evidence');
  return Object.freeze({
    canonicalJson: must(
      serializeCappedInitialLiquidityStage0RunArtifactEvidence(snapshot),
      'expected serializable scratch run-artifact evidence',
    ),
    digest: must(
      digestCappedInitialLiquidityStage0RunArtifactEvidence(snapshot),
      'expected digestible scratch run-artifact evidence',
    ),
    preReadinessScopeDigest: snapshot.scopeDigest,
    observedAtUnixMs: snapshot.observedAtUnixMs,
    observedSlot: snapshot.observedSlot,
  });
}

function initialRunStateSnapshotFor(
  fixture: ScratchFixture,
  nowUnixMs: bigint,
): RunStateSnapshotEvidence {
  const snapshot = must(canonicalizeCappedInitialLiquidityStage0RunStateSnapshot({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
    tenantId: fixture.tenantId,
    projectWalletId: fixture.projectWalletId,
    projectWalletAddress: fixture.projectWalletAddress,
    runId: fixture.runId,
    candidateId: fixture.candidateId,
    approvalId: fixture.approvalId,
    approvalDigest: fixture.approvalDigest,
    state: 'UNASSESSED',
    revision: 0n,
    stateChangedAtUnixMs: nowUnixMs,
    assetInventoryObservationDigest: digest(`initial-run-state-inventory-${suiteSuffix}`),
    assetInventoryObservedAtUnixMs: nowUnixMs,
    artifactRefs: {
      approvedMessageRevalidationProofDigest: null,
      freshDynamicReviewDigest: null,
      durableCleanStateDigest: null,
      dirtyStateDigest: null,
      executionObservationDigest: null,
    },
  }), 'expected canonical scratch initial RunState snapshot');
  return Object.freeze({
    snapshotEventId: eventIdentifier('rs-initial', 'event'),
    canonicalJson: must(
      serializeCappedInitialLiquidityStage0RunStateSnapshot(snapshot),
      'expected serializable scratch initial RunState snapshot',
    ),
    digest: must(
      digestCappedInitialLiquidityStage0RunStateSnapshot(snapshot),
      'expected digestible scratch initial RunState snapshot',
    ),
    snapshot,
  });
}

function cleanRunStateSnapshotFor(
  fixture: ScratchFixture,
  inventory: InventoryEvidence,
): RunStateSnapshotEvidence {
  const snapshot = must(canonicalizeCappedInitialLiquidityStage0RunStateSnapshot({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
    tenantId: fixture.tenantId,
    projectWalletId: fixture.projectWalletId,
    projectWalletAddress: fixture.projectWalletAddress,
    runId: fixture.runId,
    candidateId: fixture.candidateId,
    approvalId: fixture.approvalId,
    approvalDigest: fixture.approvalDigest,
    state: 'CLEAN',
    revision: 1n,
    stateChangedAtUnixMs: inventory.observedAtUnixMs,
    assetInventoryObservationDigest: inventory.digest,
    assetInventoryObservedAtUnixMs: inventory.observedAtUnixMs,
    artifactRefs: {
      approvedMessageRevalidationProofDigest: digest(`reader-proof-${fixture.runStateId}`),
      freshDynamicReviewDigest: digest(`reader-dynamic-review-${fixture.runStateId}`),
      durableCleanStateDigest: digest(`reader-durable-clean-${fixture.runStateId}`),
      dirtyStateDigest: null,
      executionObservationDigest: null,
    },
  }), 'expected canonical scratch CLEAN RunState snapshot');
  return Object.freeze({
    snapshotEventId: eventIdentifier('rs-clean', 'event'),
    canonicalJson: must(
      serializeCappedInitialLiquidityStage0RunStateSnapshot(snapshot),
      'expected serializable scratch CLEAN RunState snapshot',
    ),
    digest: must(
      digestCappedInitialLiquidityStage0RunStateSnapshot(snapshot),
      'expected digestible scratch CLEAN RunState snapshot',
    ),
    snapshot,
  });
}

function clockError(error: unknown): boolean {
  return String(error).includes('current database wall clock');
}

describe.skipIf(!canMutateExplicitScratchDatabase)(
  `Stage 0 evidence-ledger migration lifecycle (requires DATABASE_URL at 127.0.0.1:55433, LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS=true, LP_SHADOW_DATABASE_TEST_MARKER=${STAGE0_EVIDENCE_DATABASE_SCRATCH_MARKER}, and an exact date-suffixed scratch database)`,
  () => {
    let prisma: ReturnType<typeof getPrisma> | null = null;

    function activePrisma(): ReturnType<typeof getPrisma> {
      if (prisma === null) throw new Error('evidence-ledger scratch Prisma client was not initialized');
      return prisma;
    }

    async function databaseUnixMilliseconds(): Promise<bigint> {
      const rows = await activePrisma().$queryRaw<DatabaseClockRow[]>`
        SELECT clock_timestamp()::timestamp(3) AS "now"
      `;
      const now = rows[0]?.now;
      if (!(now instanceof Date) || !Number.isSafeInteger(now.getTime()) || now.getTime() < 0) {
        throw new Error('scratch database did not return a safe millisecond clock');
      }
      return BigInt(now.getTime());
    }

    async function insertRunStateHeader(
      transaction: TransactionClient,
      fixture: ScratchFixture,
      createdAtUnixMs: bigint,
    ): Promise<void> {
      await transaction.$executeRaw`
        INSERT INTO "CappedDevnetStage0RunState" (
          "runStateId", "schemaVersion", "projectWalletId", "tenantId", "candidateId",
          "approvalId", "approvalDigest", "runId", "projectWalletAddress", "createdAt"
        ) VALUES (
          ${fixture.runStateId}, ${CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION},
          ${fixture.projectWalletId}, ${fixture.tenantId}, ${fixture.candidateId},
          ${fixture.approvalId}, ${fixture.approvalDigest}, ${fixture.runId},
          ${fixture.projectWalletAddress}, ${dateFromUnixMilliseconds(createdAtUnixMs)}
        )
      `;
    }

    async function insertRunStateSnapshotEvent(
      transaction: TransactionClient,
      fixture: ScratchFixture,
      event: RunStateSnapshotEvidence,
    ): Promise<void> {
      const snapshot = event.snapshot;
      await transaction.$executeRaw`
        INSERT INTO "CappedDevnetStage0RunStateSnapshotEvent" (
          "snapshotEventId", "runStateId", "schemaVersion", "projectWalletId", "tenantId",
          "candidateId", "approvalId", "approvalDigest", "runId", "projectWalletAddress",
          "snapshotCanonicalJson", "snapshotDigest", "state", "revision", "stateChangedAt",
          "assetInventoryObservationDigest", "assetInventoryObservedAt",
          "approvedMessageRevalidationProofDigest", "freshDynamicReviewDigest", "durableCleanStateDigest",
          "dirtyStateDigest", "executionObservationDigest"
        ) VALUES (
          ${event.snapshotEventId}, ${fixture.runStateId},
          ${CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION},
          ${snapshot.projectWalletId}, ${snapshot.tenantId}, ${snapshot.candidateId},
          ${snapshot.approvalId}, ${snapshot.approvalDigest}, ${snapshot.runId},
          ${snapshot.projectWalletAddress}, ${event.canonicalJson}, ${event.digest},
          ${snapshot.state}, ${snapshot.revision}, ${dateFromUnixMilliseconds(snapshot.stateChangedAtUnixMs)},
          ${snapshot.assetInventoryObservationDigest},
          ${dateFromUnixMilliseconds(snapshot.assetInventoryObservedAtUnixMs)},
          ${snapshot.artifactRefs.approvedMessageRevalidationProofDigest},
          ${snapshot.artifactRefs.freshDynamicReviewDigest},
          ${snapshot.artifactRefs.durableCleanStateDigest},
          ${snapshot.artifactRefs.dirtyStateDigest},
          ${snapshot.artifactRefs.executionObservationDigest}
        )
      `;
    }

    async function insertInitialRunStateEvent(
      transaction: TransactionClient,
      fixture: ScratchFixture,
      nowUnixMs: bigint,
    ): Promise<void> {
      await insertRunStateSnapshotEvent(
        transaction,
        fixture,
        initialRunStateSnapshotFor(fixture, nowUnixMs),
      );
    }

    async function insertInventoryEvidence(
      transaction: TransactionClient,
      fixture: ScratchFixture,
      evidence: InventoryEvidence,
      revision: bigint,
      label: string,
      recordedAtUnixMs: bigint = evidence.observedAtUnixMs,
    ): Promise<string> {
      const eventId = eventIdentifier('inv-evidence', label);
      await transaction.$executeRaw`
        INSERT INTO "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent" (
          "walletAssetInventoryEvidenceEventId", "runStateId", "schemaVersion", "projectWalletId",
          "tenantId", "candidateId", "approvalId", "approvalDigest", "runId",
          "projectWalletAddress", "inventoryKind", "inventoryCanonicalJson", "inventoryDigest",
          "observedAt", "observedSlot", "revision", "recordedAt"
        ) VALUES (
          ${eventId}, ${fixture.runStateId},
          ${CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_SCHEMA_VERSION},
          ${fixture.projectWalletId}, ${fixture.tenantId}, ${fixture.candidateId},
          ${fixture.approvalId}, ${fixture.approvalDigest}, ${fixture.runId},
          ${fixture.projectWalletAddress}, ${CAPPED_INITIAL_LIQUIDITY_STAGE0_WALLET_ASSET_INVENTORY_KIND},
          ${evidence.canonicalJson}, ${evidence.digest},
          ${dateFromUnixMilliseconds(evidence.observedAtUnixMs)}, ${evidence.observedSlot.toString(10)},
          ${revision}, ${dateFromUnixMilliseconds(recordedAtUnixMs)}
        )
      `;
      return eventId;
    }

    async function insertArtifactEvidence(
      transaction: TransactionClient,
      fixture: ScratchFixture,
      evidence: ArtifactEvidence,
      revision: bigint,
      label: string,
      recordedAtUnixMs: bigint = evidence.observedAtUnixMs,
    ): Promise<string> {
      const eventId = eventIdentifier('artifact-evidence', label);
      await transaction.$executeRaw`
        INSERT INTO "CappedDevnetStage0RunStateRunArtifactEvidenceEvent" (
          "runArtifactEvidenceEventId", "runStateId", "schemaVersion", "projectWalletId",
          "tenantId", "candidateId", "approvalId", "approvalDigest", "runId",
          "projectWalletAddress", "artifactEvidenceKind", "artifactEvidenceCanonicalJson",
          "artifactEvidenceDigest", "preReadinessScopeDigest", "observedAt", "observedSlot", "revision", "recordedAt"
        ) VALUES (
          ${eventId}, ${fixture.runStateId},
          ${CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_SCHEMA_VERSION},
          ${fixture.projectWalletId}, ${fixture.tenantId}, ${fixture.candidateId},
          ${fixture.approvalId}, ${fixture.approvalDigest}, ${fixture.runId},
          ${fixture.projectWalletAddress}, ${CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_EVIDENCE_KIND},
          ${evidence.canonicalJson}, ${evidence.digest}, ${evidence.preReadinessScopeDigest},
          ${dateFromUnixMilliseconds(evidence.observedAtUnixMs)}, ${evidence.observedSlot.toString(10)},
          ${revision}, ${dateFromUnixMilliseconds(recordedAtUnixMs)}
        )
      `;
      return eventId;
    }

    async function createIssuedFixture(
      label: string,
      approvalExpired = false,
      readerRehydratable = false,
    ): Promise<ScratchFixture> {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const unique = `${label}-${attempt}-${randomUUID().replaceAll('-', '')}`;
        const tenantId = `ev-tenant-${randomUUID().replaceAll('-', '')}`;
        const projectWalletId = `ev-wallet-${randomUUID().replaceAll('-', '')}`;
        const candidateId = `ev-candidate-${randomUUID().replaceAll('-', '')}`;
        const approvalId = `ev-approval-${randomUUID().replaceAll('-', '')}`;
        const runId = `evrun-${randomUUID().replaceAll('-', '')}`;
        const projectWalletAddress = readerRehydratable
          ? randomOnCurvePublicAddress()
          : randomPublicAddress();
        const readerMaterial = readerRehydratable
          ? await readerReadyCandidateMaterialFor(projectWalletAddress, runId)
          : null;
        const headerNowUnixMs = await databaseUnixMilliseconds();
        const candidateCreatedAtUnixMs = approvalExpired
          ? headerNowUnixMs - 240_000n
          : headerNowUnixMs;
        const approvalIssuedAtUnixMs = approvalExpired
          ? headerNowUnixMs - 120_000n
          : headerNowUnixMs;
        const approvalExpiresAtUnixMs = approvalExpired
          ? headerNowUnixMs - 60_000n
          : headerNowUnixMs + LIVE_APPROVAL_WINDOW_MS;
        const reviewDigest = readerMaterial?.reviewDigest ?? digest(`review-${unique}-${suiteSuffix}`);
        const messageSha256 = readerMaterial?.messageSha256 ?? digest(`message-${unique}-${suiteSuffix}`);
        const maxStage0DebitLamports = readerMaterial?.maxStage0DebitLamports ?? 1n;
        const fixtureWithoutDigest = {
          tenantId,
          projectWalletId,
          projectWalletAddress,
          candidateId,
          approvalId,
          reviewDigest,
          messageSha256,
          maxStage0DebitLamports,
          approvalIssuedAtUnixMs,
          approvalExpiresAtUnixMs,
          runId,
          runStateId: `ev-run-state-${randomUUID().replaceAll('-', '')}`,
        };
        const approvalPayload = must(canonicalizeCappedInitialLiquidityStage0ApprovalPayload({
          schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_SCHEMA_VERSION,
          kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_KIND,
          approvalId,
          authorization: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_AUTHORIZATION,
          approved: true,
          stage: CAPPED_INITIAL_LIQUIDITY_STAGE0_APPROVAL_STAGE,
          runId,
          projectWalletAddress,
          reviewDigest,
          messageSha256,
          maxStage0DebitLamports,
          expiresAtUnixMs: approvalExpiresAtUnixMs,
        }), 'expected canonical scratch approval');
        const approvalDigest = must(
          digestCappedInitialLiquidityStage0ApprovalPayload(approvalPayload),
          'expected digestible scratch approval',
        );
        const fixture: ScratchFixture = Object.freeze({ ...fixtureWithoutDigest, approvalDigest });

        try {
          await activePrisma().$transaction(async (transaction) => {
            await transaction.$executeRaw`
              INSERT INTO "Tenant" (
                "id", "externalUserId", "telegramChatId", "label", "status", "createdAt"
              ) VALUES (
                ${tenantId}, ${`stage0-evidence-user-${unique}-${suiteSuffix}`},
                ${`stage0-evidence-chat-${unique}-${suiteSuffix}`},
                ${'Stage 0 Evidence Ledger Scratch Test'}, ${'ACTIVE'},
                ${dateFromUnixMilliseconds(headerNowUnixMs)}
              )
            `;
            await transaction.$executeRaw`
              INSERT INTO "ProjectWallet" (
                "id", "tenantId", "publicKey", "withdrawalAddress", "keyCiphertext",
                "encryptedDataKey", "kmsKeyId", "status", "gasReserveLamports", "createdAt", "updatedAt"
              ) VALUES (
                ${projectWalletId}, ${tenantId}, ${projectWalletAddress},
                ${`STAGE0_EVIDENCE_WITHDRAWAL_${unique}`}, ${Uint8Array.of(1)},
                ${Uint8Array.of(2)}, ${'test-only-no-signer'}, ${'AWAITING_DEPOSIT'}, ${50_000_000n},
                ${dateFromUnixMilliseconds(headerNowUnixMs)}, ${dateFromUnixMilliseconds(headerNowUnixMs)}
              )
            `;
            await transaction.$executeRaw`
              INSERT INTO "CappedDevnetStage0ReviewedCandidate" (
                "candidateId", "schemaVersion", "projectWalletId", "approvedByTenantId",
                "reviewedInputDigest", "reviewedInputJson", "runId", "projectWalletAddress",
                "reviewDigest", "messageSha256", "maxStage0DebitLamports", "expiresAt",
                "state", "revision", "createdAt", "stateChangedAt", "issuanceAttemptId",
                "issuedApprovalId", "failureCode"
              ) VALUES (
                ${candidateId}, 1, ${projectWalletId}, ${tenantId},
                ${readerMaterial?.reviewedInputDigest ?? digest(`candidate-input-${unique}-${suiteSuffix}`)},
                ${readerMaterial?.reviewedInputCanonicalJson ?? JSON.stringify({ fixture: 'stage0-evidence-ledger', unique })},
                ${runId}, ${projectWalletAddress}, ${reviewDigest}, ${messageSha256}, ${maxStage0DebitLamports},
                ${dateFromUnixMilliseconds(approvalExpiresAtUnixMs)},
                ${'ISSUING'}, ${1n}, ${dateFromUnixMilliseconds(candidateCreatedAtUnixMs)},
                ${dateFromUnixMilliseconds(approvalIssuedAtUnixMs)},
                ${`ev-attempt-${randomUUID().replaceAll('-', '')}`}, ${null}, ${null}
              )
            `;
            await transaction.$executeRaw`
              INSERT INTO "CappedDevnetStage0Approval" (
                "approvalId", "schemaVersion", "projectWalletId", "approvedByTenantId", "approvalDigest",
                "runId", "projectWalletAddress", "reviewDigest", "messageSha256", "maxStage0DebitLamports",
                "expiresAt", "state", "revision", "issuedAt", "stateChangedAt", "consumptionId", "failureCode"
              ) VALUES (
                ${approvalId}, 1, ${projectWalletId}, ${tenantId}, ${approvalDigest},
                ${runId}, ${projectWalletAddress}, ${reviewDigest}, ${messageSha256}, ${maxStage0DebitLamports},
                ${dateFromUnixMilliseconds(approvalExpiresAtUnixMs)}, ${'PENDING'}, ${0n},
                ${dateFromUnixMilliseconds(approvalIssuedAtUnixMs)},
                ${dateFromUnixMilliseconds(approvalIssuedAtUnixMs)}, ${null}, ${null}
              )
            `;
            await transaction.$executeRaw`
              UPDATE "CappedDevnetStage0ReviewedCandidate"
              SET
                "state" = ${'ISSUED'},
                "revision" = ${2n},
                "stateChangedAt" = ${dateFromUnixMilliseconds(approvalIssuedAtUnixMs)},
                "issuedApprovalId" = ${approvalId}
              WHERE "candidateId" = ${candidateId}
            `;
            await insertRunStateHeader(transaction, fixture, headerNowUnixMs);
            await insertInitialRunStateEvent(transaction, fixture, headerNowUnixMs);
          });
          return fixture;
        } catch (error) {
          if (!clockError(error)) throw error;
        }
      }
      throw new Error('scratch database did not accept a current Stage 0 evidence fixture');
    }

    async function expectDatabaseRejection(
      action: () => Promise<void>,
      expected: RegExp,
    ): Promise<void> {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await action();
        } catch (error) {
          const message = String(error);
          if (expected.test(message)) return;
          if (clockError(error)) continue;
          throw error;
        }
        throw new Error(`expected database rejection matching ${expected}, but the write succeeded`);
      }
      throw new Error(`database did not reach expected rejection ${expected} before a clock retry budget was exhausted`);
    }

    async function claimFixtureApproval(fixture: ScratchFixture): Promise<void> {
      const claimedAtUnixMs = await databaseUnixMilliseconds();
      const consumptionId = `ev-consumption-${randomUUID().replaceAll('-', '')}`;
      await activePrisma().$transaction(async (transaction) => {
        const updated = await transaction.$executeRaw`
          UPDATE "CappedDevnetStage0Approval"
          SET
            "state" = ${'CONSUMING'},
            "revision" = ${1n},
            "stateChangedAt" = ${dateFromUnixMilliseconds(claimedAtUnixMs)},
            "consumptionId" = ${consumptionId}
          WHERE "approvalId" = ${fixture.approvalId}
            AND "projectWalletId" = ${fixture.projectWalletId}
            AND "approvedByTenantId" = ${fixture.tenantId}
            AND "state" = ${'PENDING'}
            AND "revision" = ${0n}
            AND "consumptionId" IS NULL
            AND "failureCode" IS NULL
        `;
        expect(updated).toBe(1);
        const inserted = await transaction.$executeRaw`
          INSERT INTO "CappedDevnetStage0ApprovalConsumption" (
            "approvalId", "consumptionId", "state", "claimedAt", "completedAt", "failureCode"
          ) VALUES (
            ${fixture.approvalId}, ${consumptionId}, ${'CONSUMING'},
            ${dateFromUnixMilliseconds(claimedAtUnixMs)}, NULL, NULL
          )
        `;
        expect(inserted).toBe(1);
      });
    }

    async function appendReaderRehydratableEvidence(fixture: ScratchFixture): Promise<Readonly<{
      inventory: InventoryEvidence;
      artifact: ArtifactEvidence;
      cleanSnapshot: RunStateSnapshotEvidence;
    }>> {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const observedAtUnixMs = await databaseUnixMilliseconds();
        const inventory = inventoryEvidenceFor(fixture, observedAtUnixMs, 500n + BigInt(attempt));
        const artifact = artifactEvidenceFor(fixture, observedAtUnixMs, 500n + BigInt(attempt));
        const cleanSnapshot = cleanRunStateSnapshotFor(fixture, inventory);
        try {
          await activePrisma().$transaction(async (transaction) => {
            await insertInventoryEvidence(transaction, fixture, inventory, 0n, 'reader-found');
            await insertArtifactEvidence(transaction, fixture, artifact, 0n, 'reader-found');
            await insertRunStateSnapshotEvent(transaction, fixture, cleanSnapshot);
          });
          return Object.freeze({ inventory, artifact, cleanSnapshot });
        } catch (error) {
          if (!clockError(error)) throw error;
        }
      }
      throw new Error('scratch database did not accept current reader evidence before the clock retry budget was exhausted');
    }

    beforeAll(() => {
      if (databaseUrl === undefined || databaseUrl.length === 0) {
        throw new Error('evidence-ledger scratch suite requires DATABASE_URL after its safety gate passes');
      }
      prisma = getPrisma(databaseUrl);
    });

    afterAll(async () => {
      // Accepted fixtures are durable audit data in a disposable scratch DB.
      // Do not delete or truncate any parent/header/evidence rows here.
      if (prisma !== null) await disconnectPrisma();
    });

    it('enforces typed append-only evidence, exact scope, liveness, and final-clock gates', async () => {
      const fixture = await createIssuedFixture('core');
      const initialNowUnixMs = await databaseUnixMilliseconds();
      const inventoryRevisionZero = inventoryEvidenceFor(fixture, initialNowUnixMs, 100n);
      const artifactRevisionZero = artifactEvidenceFor(fixture, initialNowUnixMs, 100n);
      let inventoryRevisionZeroId = '';
      let artifactRevisionZeroId = '';
      await activePrisma().$transaction(async (transaction) => {
        inventoryRevisionZeroId = await insertInventoryEvidence(
          transaction,
          fixture,
          inventoryRevisionZero,
          0n,
          'initial',
          SENTINEL_RECORDED_AT_UNIX_MS,
        );
        artifactRevisionZeroId = await insertArtifactEvidence(
          transaction,
          fixture,
          artifactRevisionZero,
          0n,
          'initial',
          SENTINEL_RECORDED_AT_UNIX_MS,
        );
      });

      const inventoryRecordedAt = await activePrisma().$queryRaw<Array<{ recordedAt: Date }>>`
        SELECT "recordedAt"
        FROM "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"
        WHERE "walletAssetInventoryEvidenceEventId" = ${inventoryRevisionZeroId}
      `;
      const artifactRecordedAt = await activePrisma().$queryRaw<Array<{ recordedAt: Date }>>`
        SELECT "recordedAt"
        FROM "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"
        WHERE "runArtifactEvidenceEventId" = ${artifactRevisionZeroId}
      `;
      const inventoryRecordedAtUnixMs = inventoryRecordedAt[0]?.recordedAt.getTime();
      const artifactRecordedAtUnixMs = artifactRecordedAt[0]?.recordedAt.getTime();
      expect(inventoryRecordedAtUnixMs).toBeGreaterThan(Number(SENTINEL_RECORDED_AT_UNIX_MS));
      expect(artifactRecordedAtUnixMs).toBeGreaterThan(Number(SENTINEL_RECORDED_AT_UNIX_MS));
      expect(inventoryRecordedAtUnixMs).toBeGreaterThanOrEqual(Number(initialNowUnixMs));
      expect(artifactRecordedAtUnixMs).toBeGreaterThanOrEqual(Number(initialNowUnixMs));

      const sequentialNowUnixMs = await databaseUnixMilliseconds();
      const inventoryRevisionOne = inventoryEvidenceFor(fixture, sequentialNowUnixMs, 101n);
      const artifactRevisionOne = artifactEvidenceFor(fixture, sequentialNowUnixMs, 101n);
      await activePrisma().$transaction(async (transaction) => {
        await insertInventoryEvidence(transaction, fixture, inventoryRevisionOne, 1n, 'successor');
        await insertArtifactEvidence(transaction, fixture, artifactRevisionOne, 1n, 'successor');
      });

      await expectDatabaseRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        await activePrisma().$transaction((transaction) => insertInventoryEvidence(
          transaction,
          fixture,
          inventoryEvidenceFor(fixture, nowUnixMs, 102n),
          3n,
          'skipped-successor',
        ).then(() => undefined));
      }, /must be an exact successor revision/);
      await expectDatabaseRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        await activePrisma().$transaction((transaction) => insertArtifactEvidence(
          transaction,
          fixture,
          artifactEvidenceFor(fixture, nowUnixMs, 102n),
          3n,
          'skipped-successor',
        ).then(() => undefined));
      }, /must be an exact successor revision/);

      await expectDatabaseRejection(async () => {
        await activePrisma().$executeRaw`
          UPDATE "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"
          SET "inventoryCanonicalJson" = ${'{}'}
          WHERE "walletAssetInventoryEvidenceEventId" = ${inventoryRevisionZeroId}
        `;
      }, /append-only/);
      await expectDatabaseRejection(async () => {
        await activePrisma().$executeRaw`
          DELETE FROM "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"
          WHERE "walletAssetInventoryEvidenceEventId" = ${inventoryRevisionZeroId}
        `;
      }, /append-only/);
      await expectDatabaseRejection(async () => {
        await activePrisma().$executeRaw`
          UPDATE "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"
          SET "artifactEvidenceCanonicalJson" = ${'{}'}
          WHERE "runArtifactEvidenceEventId" = ${artifactRevisionZeroId}
        `;
      }, /append-only/);
      await expectDatabaseRejection(async () => {
        await activePrisma().$executeRaw`
          DELETE FROM "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"
          WHERE "runArtifactEvidenceEventId" = ${artifactRevisionZeroId}
        `;
      }, /append-only/);

      const headerMismatchedFixture: ScratchFixture = Object.freeze({
        ...fixture,
        approvalDigest: digest(`wrong-evidence-header-digest-${suiteSuffix}`),
      });
      await expectDatabaseRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        await activePrisma().$transaction((transaction) => insertInventoryEvidence(
          transaction,
          headerMismatchedFixture,
          inventoryEvidenceFor(fixture, nowUnixMs, 102n),
          2n,
          'header-mismatch',
        ).then(() => undefined));
      }, /active issued candidate, live pending approval, and exact immutable run-state header scope/);

      const nestedScopeEvidence = artifactEvidenceFor(fixture, await databaseUnixMilliseconds(), 102n);
      const nestedScopePayload = JSON.parse(nestedScopeEvidence.canonicalJson) as {
        scope: { candidateId: string };
      };
      nestedScopePayload.scope.candidateId = `wrong-candidate-${randomUUID().replaceAll('-', '')}`;
      const tamperedNestedScopeEvidence: ArtifactEvidence = Object.freeze({
        ...nestedScopeEvidence,
        canonicalJson: JSON.stringify(nestedScopePayload),
      });
      await expectDatabaseRejection(async () => {
        await activePrisma().$transaction((transaction) => insertArtifactEvidence(
          transaction,
          fixture,
          tamperedNestedScopeEvidence,
          2n,
          'nested-scope-mismatch',
        ).then(() => undefined));
      }, /scope must match the exact immutable header scope/);

      const concurrentNowUnixMs = await databaseUnixMilliseconds();
      const concurrentResults = await Promise.allSettled([
        activePrisma().$transaction((transaction) => insertInventoryEvidence(
          transaction,
          fixture,
          inventoryEvidenceFor(fixture, concurrentNowUnixMs, 102n),
          2n,
          'concurrent-left',
        )),
        activePrisma().$transaction((transaction) => insertInventoryEvidence(
          transaction,
          fixture,
          inventoryEvidenceFor(fixture, concurrentNowUnixMs, 102n),
          2n,
          'concurrent-right',
        )),
      ]);
      expect(concurrentResults.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(concurrentResults.filter((result) => result.status === 'rejected')).toHaveLength(1);
      const rejectedConcurrentWrite = concurrentResults.find((result) => result.status === 'rejected');
      expect(String(rejectedConcurrentWrite?.reason)).toMatch(/duplicate|unique|already exists|23505/i);

      const inventoryCounts = await activePrisma().$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::BIGINT AS "count"
        FROM "CappedDevnetStage0RunStateWalletAssetInventoryEvidenceEvent"
        WHERE "runStateId" = ${fixture.runStateId}
      `;
      const artifactCounts = await activePrisma().$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::BIGINT AS "count"
        FROM "CappedDevnetStage0RunStateRunArtifactEvidenceEvent"
        WHERE "runStateId" = ${fixture.runStateId}
      `;
      expect(inventoryCounts[0]?.count).toBe(3n);
      expect(artifactCounts[0]?.count).toBe(2n);

      const claimedFixture = await createIssuedFixture('post-claim');
      const claimedNowUnixMs = await databaseUnixMilliseconds();
      await activePrisma().$transaction(async (transaction) => {
        await insertInventoryEvidence(
          transaction,
          claimedFixture,
          inventoryEvidenceFor(claimedFixture, claimedNowUnixMs, 200n),
          0n,
          'pre-claim',
        );
        await insertArtifactEvidence(
          transaction,
          claimedFixture,
          artifactEvidenceFor(claimedFixture, claimedNowUnixMs, 200n),
          0n,
          'pre-claim',
        );
      });
      await claimFixtureApproval(claimedFixture);
      await expectDatabaseRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        await activePrisma().$transaction((transaction) => insertInventoryEvidence(
          transaction,
          claimedFixture,
          inventoryEvidenceFor(claimedFixture, nowUnixMs, 201n),
          1n,
          'post-claim',
        ).then(() => undefined));
      }, /live pending approval/);
      await expectDatabaseRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        await activePrisma().$transaction((transaction) => insertArtifactEvidence(
          transaction,
          claimedFixture,
          artifactEvidenceFor(claimedFixture, nowUnixMs, 201n),
          1n,
          'post-claim',
        ).then(() => undefined));
      }, /live pending approval/);

      const expiredFixture = await createIssuedFixture('expired', true);
      await expectDatabaseRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        await activePrisma().$transaction((transaction) => insertInventoryEvidence(
          transaction,
          expiredFixture,
          inventoryEvidenceFor(expiredFixture, nowUnixMs, 300n),
          0n,
          'expired',
        ).then(() => undefined));
      }, /requires a live unexpired pending approval/);
      await expectDatabaseRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        await activePrisma().$transaction((transaction) => insertArtifactEvidence(
          transaction,
          expiredFixture,
          artifactEvidenceFor(expiredFixture, nowUnixMs, 300n),
          0n,
          'expired',
        ).then(() => undefined));
      }, /requires a live unexpired pending approval/);

      const futureFixture = await createIssuedFixture('future-observation');
      const futureObservedAtUnixMs = (await databaseUnixMilliseconds()) + 60_000n;
      await expectDatabaseRejection(async () => {
        await activePrisma().$transaction((transaction) => insertInventoryEvidence(
          transaction,
          futureFixture,
          inventoryEvidenceFor(futureFixture, futureObservedAtUnixMs, 400n),
          0n,
          'future-observation',
        ).then(() => undefined));
      }, /observedAt cannot exceed the post-lock database clock/);
      await expectDatabaseRejection(async () => {
        await activePrisma().$transaction((transaction) => insertArtifactEvidence(
          transaction,
          futureFixture,
          artifactEvidenceFor(futureFixture, futureObservedAtUnixMs, 400n),
          0n,
          'future-observation',
        ).then(() => undefined));
      }, /observedAt cannot exceed the post-lock database clock/);
    });

    it('reads only sanitized advisory evidence through Prisma and fails closed on a corrupt newest durable event', async () => {
      const fixture = await createIssuedFixture('evidence-reader', false, true);
      const evidence = await appendReaderRehydratableEvidence(fixture);
      // Pass Prisma's actual tagged `$queryRaw` capability directly. This is
      // intentionally not a mock or a wrapper with any write surface.
      const reader = createCappedInitialLiquidityStage0EvidenceReadService(activePrisma());

      const found = await reader.getEvidence({
        tenantId: fixture.tenantId,
        projectWalletId: fixture.projectWalletId,
        runId: fixture.runId,
      });

      expect(found).toMatchObject({
        status: 'FOUND',
        executionAuthorization: 'NOT_GRANTED',
        signingAuthorization: 'NOT_GRANTED',
        broadcastAuthorization: 'NOT_GRANTED',
        runState: {
          state: 'CLEAN',
          revision: 1n,
          snapshotDigest: evidence.cleanSnapshot.digest,
        },
        walletAssetInventory: {
          status: 'CLEAN',
          revision: 0n,
          inventoryDigest: evidence.inventory.digest,
          observedAtUnixMs: evidence.inventory.observedAtUnixMs,
          observedSlot: evidence.inventory.observedSlot,
          legacySplTokenAccountCount: 0,
          token2022TokenAccountCount: 0,
        },
        runArtifactEvidence: {
          status: 'DIAGNOSTIC_ONLY',
          revision: 0n,
          evidenceDigest: evidence.artifact.digest,
        },
        blockers: [],
      });
      expect(found.runArtifactEvidence.noneArtifactTypes).toEqual(
        CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_ARTIFACT_TYPES,
      );
      expect(found.runArtifactEvidence.expectedArtifactTypes).toEqual([]);
      expect(found.runArtifactEvidence.unexpectedArtifactTypes).toEqual([]);
      expect(Object.keys(found).sort()).toEqual([
        'blockers',
        'broadcastAuthorization',
        'executionAuthorization',
        'runArtifactEvidence',
        'runState',
        'signingAuthorization',
        'status',
        'walletAssetInventory',
      ]);
      expect(Object.keys(found.runState).sort()).toEqual(['revision', 'snapshotDigest', 'state']);
      expect(Object.keys(found.walletAssetInventory).sort()).toEqual([
        'inventoryDigest',
        'legacySplTokenAccountCount',
        'observedAtUnixMs',
        'observedSlot',
        'revision',
        'status',
        'token2022TokenAccountCount',
      ]);
      expect(Object.keys(found.runArtifactEvidence).sort()).toEqual([
        'evidenceDigest',
        'expectedArtifactTypes',
        'noneArtifactTypes',
        'revision',
        'status',
        'unexpectedArtifactTypes',
      ]);
      const serializedFound = JSON.stringify(found, (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString(10) : value,
      );
      for (const rawOrPrivateField of [
        'snapshotCanonicalJson',
        'inventoryCanonicalJson',
        'artifactEvidenceCanonicalJson',
        'expectedArtifactReference',
        'observedArtifactReference',
        'observedArtifactDigest',
        'candidateId',
        'approvalId',
        fixture.candidateId,
        fixture.approvalId,
      ]) {
        expect(serializedFound).not.toContain(rawOrPrivateField);
      }

      // Database shape checks intentionally cannot substitute for reader-side
      // canonical digest rehydration. Append a syntactically acceptable but
      // digest-corrupt successor and verify the reader refuses to fall back
      // to revision zero's otherwise valid diagnostic.
      const corruptObservedAtUnixMs = await databaseUnixMilliseconds();
      const corruptLatestArtifact: ArtifactEvidence = Object.freeze({
        ...artifactEvidenceFor(fixture, corruptObservedAtUnixMs, 600n),
        digest: digest(`corrupt-newest-artifact-${fixture.runStateId}`),
      });
      await activePrisma().$transaction((transaction) => insertArtifactEvidence(
        transaction,
        fixture,
        corruptLatestArtifact,
        1n,
        'reader-corrupt-newest',
      ).then(() => undefined));

      const blocked = await reader.getEvidence({
        tenantId: fixture.tenantId,
        projectWalletId: fixture.projectWalletId,
        runId: fixture.runId,
      });
      expect(blocked).toMatchObject({
        status: 'BLOCKED',
        executionAuthorization: 'NOT_GRANTED',
        signingAuthorization: 'NOT_GRANTED',
        broadcastAuthorization: 'NOT_GRANTED',
        blockers: [{ code: 'ARTIFACT_CHAIN_INVALID' }],
      });
      expect(blocked.runState).toEqual({ state: null, revision: null, snapshotDigest: null });
      expect(blocked.walletAssetInventory).toEqual({
        status: null,
        revision: null,
        inventoryDigest: null,
        observedAtUnixMs: null,
        observedSlot: null,
        legacySplTokenAccountCount: null,
        token2022TokenAccountCount: null,
      });
      expect(blocked.runArtifactEvidence).toEqual({
        status: null,
        revision: null,
        evidenceDigest: null,
        noneArtifactTypes: [],
        expectedArtifactTypes: [],
        unexpectedArtifactTypes: [],
      });
    });
  },
);
