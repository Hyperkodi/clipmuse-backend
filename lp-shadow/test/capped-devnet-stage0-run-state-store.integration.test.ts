/**
 * Opt-in lifecycle coverage for the append-only Stage 0 RunState migration.
 *
 * This suite is intentionally skipped unless the RunState-specific helper
 * accepts an explicitly named local Docker scratch database. It creates only
 * unique durable rows and never cleans them up: rejected mutations leave no
 * rows, while accepted evidence is left for the disposable database itself.
 */

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TransactionClient } from '../src/generated/prisma/internal/prismaNamespace.js';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
  canonicalizeCappedInitialLiquidityStage0RunStateSnapshot,
  digestCappedInitialLiquidityStage0RunStateSnapshot,
  serializeCappedInitialLiquidityStage0RunStateSnapshot,
  type CappedInitialLiquidityStage0RunState,
  type CappedInitialLiquidityStage0RunStateSnapshot,
} from '../src/devnet/cappedInitialLiquidityStage0RunState.js';
import { disconnectPrisma, getPrisma } from '../src/ledger/prisma.js';
import {
  canRunStage0RunStateDatabaseIntegrationTests,
  STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER,
} from './helpers/stage0RunStateDatabaseIntegration.js';

const databaseUrl = process.env.DATABASE_URL;
const canMutateExplicitScratchDatabase = canRunStage0RunStateDatabaseIntegrationTests();
const suiteSuffix = randomUUID().replaceAll('-', '');

type DatabaseClockRow = Readonly<{ now: Date }>;

type ScratchFixture = Readonly<{
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  candidateId: string;
  approvalId: string;
  approvalDigest: string;
  runId: string;
  runStateId: string;
}>;

type PersistedSnapshotEvent = Readonly<{
  snapshotEventId: string;
  snapshot: CappedInitialLiquidityStage0RunStateSnapshot;
  snapshotCanonicalJson: string;
  snapshotDigest: string;
}>;

function digest(label: string): string {
  return `sha256:${createHash('sha256').update(label).digest('hex')}`;
}

function randomPublicAddress(): string {
  // Public fixture data only. No keypair, signer, RPC, or network use occurs.
  return new PublicKey(randomBytes(32)).toBase58();
}

function dateFromUnixMilliseconds(value: bigint): Date {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('test timestamp is not representable as a JavaScript Date');
  }
  return new Date(Number(value));
}

function eventIdentifier(label: string): string {
  return `rs-event-${label}-${randomUUID().replaceAll('-', '')}`;
}

function snapshotFor(
  fixture: ScratchFixture,
  label: string,
  state: CappedInitialLiquidityStage0RunState,
  revision: bigint,
  stateChangedAtUnixMs: bigint,
  assetInventoryObservedAtUnixMs: bigint,
): PersistedSnapshotEvent {
  const artifactRefs = state === 'UNASSESSED'
    ? {
      approvedMessageRevalidationProofDigest: null,
      freshDynamicReviewDigest: null,
      durableCleanStateDigest: null,
      dirtyStateDigest: null,
      executionObservationDigest: null,
    }
    : state === 'CLEAN'
    ? {
      approvedMessageRevalidationProofDigest: digest(`proof-${label}-${suiteSuffix}`),
      freshDynamicReviewDigest: digest(`review-${label}-${suiteSuffix}`),
      durableCleanStateDigest: digest(`clean-${label}-${suiteSuffix}`),
      dirtyStateDigest: null,
      executionObservationDigest: null,
    }
    : state === 'DIRTY'
    ? {
      approvedMessageRevalidationProofDigest: digest(`proof-${label}-${suiteSuffix}`),
      freshDynamicReviewDigest: digest(`review-${label}-${suiteSuffix}`),
      durableCleanStateDigest: digest(`clean-${label}-${suiteSuffix}`),
      dirtyStateDigest: digest(`dirty-${label}-${suiteSuffix}`),
      executionObservationDigest: null,
    }
    : {
      approvedMessageRevalidationProofDigest: digest(`proof-${label}-${suiteSuffix}`),
      freshDynamicReviewDigest: digest(`review-${label}-${suiteSuffix}`),
      durableCleanStateDigest: digest(`clean-${label}-${suiteSuffix}`),
      dirtyStateDigest: digest(`dirty-${label}-${suiteSuffix}`),
      executionObservationDigest: digest(`execution-${label}-${suiteSuffix}`),
    };
  const snapshot = canonicalizeCappedInitialLiquidityStage0RunStateSnapshot({
    schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SCHEMA_VERSION,
    kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_STATE_SNAPSHOT_KIND,
    tenantId: fixture.tenantId,
    projectWalletId: fixture.projectWalletId,
    projectWalletAddress: fixture.projectWalletAddress,
    runId: fixture.runId,
    candidateId: fixture.candidateId,
    approvalId: fixture.approvalId,
    approvalDigest: fixture.approvalDigest,
    state,
    revision,
    stateChangedAtUnixMs,
    assetInventoryObservationDigest: digest(`inventory-${label}-${suiteSuffix}`),
    assetInventoryObservedAtUnixMs,
    artifactRefs,
  });
  if (snapshot === null) throw new Error('expected canonical scratch RunState snapshot');
  const snapshotCanonicalJson = serializeCappedInitialLiquidityStage0RunStateSnapshot(snapshot);
  const snapshotDigest = digestCappedInitialLiquidityStage0RunStateSnapshot(snapshot);
  if (snapshotCanonicalJson === null || snapshotDigest === null) {
    throw new Error('expected serializable scratch RunState snapshot');
  }
  return Object.freeze({
    snapshotEventId: eventIdentifier(label),
    snapshot,
    snapshotCanonicalJson,
    snapshotDigest,
  });
}

function clockError(error: unknown): boolean {
  return String(error).includes('current database wall clock');
}

describe.skipIf(!canMutateExplicitScratchDatabase)(
  `Stage 0 RunState migration lifecycle (requires DATABASE_URL at 127.0.0.1:55433, LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS=true, LP_SHADOW_DATABASE_TEST_MARKER=${STAGE0_RUN_STATE_DATABASE_SCRATCH_MARKER}, and an exact date-suffixed scratch database)`,
  () => {
    let prisma: ReturnType<typeof getPrisma> | null = null;

    function activePrisma(): ReturnType<typeof getPrisma> {
      if (prisma === null) throw new Error('RunState scratch Prisma client was not initialized');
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

    async function insertHeader(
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

    async function insertEvent(
      transaction: TransactionClient,
      fixture: ScratchFixture,
      event: PersistedSnapshotEvent,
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
          ${snapshot.projectWalletAddress}, ${event.snapshotCanonicalJson}, ${event.snapshotDigest},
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

    async function createIssuedFixture(
      label: string,
      approvalIsExpired = false,
    ): Promise<ScratchFixture> {
      const client = activePrisma();
      const unique = `${label}-${randomUUID().replaceAll('-', '')}`;
      const tenant = await client.tenant.create({
        data: {
          externalUserId: `stage0-run-state-user-${unique}-${suiteSuffix}`,
          telegramChatId: `stage0-run-state-chat-${unique}-${suiteSuffix}`,
          label: 'Stage 0 RunState Scratch Test',
        },
      });
      const wallet = await client.projectWallet.create({
        data: {
          tenantId: tenant.id,
          publicKey: randomPublicAddress(),
          withdrawalAddress: `STAGE0_RUN_STATE_WITHDRAWAL_${unique}`,
          keyCiphertext: Uint8Array.of(1),
          encryptedDataKey: Uint8Array.of(2),
          kmsKeyId: 'test-only-no-signer',
        },
      });
      const nowUnixMs = await databaseUnixMilliseconds();
      const createdAt = dateFromUnixMilliseconds(nowUnixMs);
      const approvalIssuedAtUnixMs = approvalIsExpired ? nowUnixMs - 120_000n : nowUnixMs;
      const approvalExpiresAtUnixMs = approvalIsExpired ? nowUnixMs - 60_000n : nowUnixMs + 240_000n;
      const candidateId = `rs-candidate-${randomUUID().replaceAll('-', '')}`;
      const approvalId = `rs-approval-${randomUUID().replaceAll('-', '')}`;
      const runId = `rsrun-${randomUUID().replaceAll('-', '')}`;
      const approvalDigest = digest(`approval-${unique}-${suiteSuffix}`);
      const reviewDigest = digest(`review-${unique}-${suiteSuffix}`);
      const messageSha256 = digest(`message-${unique}-${suiteSuffix}`);

      await client.$transaction(async (transaction) => {
        await transaction.$executeRaw`
          INSERT INTO "CappedDevnetStage0ReviewedCandidate" (
            "candidateId", "schemaVersion", "projectWalletId", "approvedByTenantId",
            "reviewedInputDigest", "reviewedInputJson", "runId", "projectWalletAddress",
            "reviewDigest", "messageSha256", "maxStage0DebitLamports", "expiresAt",
            "state", "revision", "createdAt", "stateChangedAt", "issuanceAttemptId",
            "issuedApprovalId", "failureCode"
          ) VALUES (
            ${candidateId}, 1, ${wallet.id}, ${tenant.id},
            ${digest(`candidate-input-${unique}-${suiteSuffix}`)},
            ${JSON.stringify({ fixture: 'stage0-run-state', unique })}, ${runId}, ${wallet.publicKey},
            ${reviewDigest}, ${messageSha256}, ${1n},
            ${dateFromUnixMilliseconds(nowUnixMs + 240_000n)},
            ${'ISSUING'}, ${1n}, ${createdAt}, ${createdAt},
            ${`rs-attempt-${randomUUID().replaceAll('-', '')}`}, ${null}, ${null}
          )
        `;
        await transaction.$executeRaw`
          INSERT INTO "CappedDevnetStage0Approval" (
            "approvalId", "schemaVersion", "projectWalletId", "approvedByTenantId", "approvalDigest",
            "runId", "projectWalletAddress", "reviewDigest", "messageSha256", "maxStage0DebitLamports",
            "expiresAt", "state", "revision", "issuedAt", "stateChangedAt", "consumptionId", "failureCode"
          ) VALUES (
            ${approvalId}, 1, ${wallet.id}, ${tenant.id}, ${approvalDigest},
            ${runId}, ${wallet.publicKey}, ${reviewDigest}, ${messageSha256}, ${1n},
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
            "stateChangedAt" = ${createdAt},
            "issuedApprovalId" = ${approvalId}
          WHERE "candidateId" = ${candidateId}
        `;
      });

      return Object.freeze({
        tenantId: tenant.id,
        projectWalletId: wallet.id,
        projectWalletAddress: wallet.publicKey,
        candidateId,
        approvalId,
        approvalDigest,
        runId,
        runStateId: `rs-state-${randomUUID().replaceAll('-', '')}`,
      });
    }

    async function expectTriggerRejection(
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

    async function createInitialLedger(
      fixture: ScratchFixture,
      initialAssetInventoryObservedAtUnixMs: bigint | null = null,
    ): Promise<PersistedSnapshotEvent> {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const nowUnixMs = await databaseUnixMilliseconds();
        const initial = snapshotFor(
          fixture,
          `initial-${attempt}`,
          'UNASSESSED',
          0n,
          nowUnixMs,
          initialAssetInventoryObservedAtUnixMs ?? nowUnixMs,
        );
        try {
          await activePrisma().$transaction(async (transaction) => {
            await insertHeader(transaction, fixture, nowUnixMs);
            await insertEvent(transaction, fixture, initial);
          });
          return initial;
        } catch (error) {
          if (!clockError(error)) throw error;
        }
      }
      throw new Error('scratch database did not accept a fresh initial UNASSESSED RunState event');
    }

    async function appendCurrentEvent(
      fixture: ScratchFixture,
      label: string,
      state: CappedInitialLiquidityStage0RunState,
      revision: bigint,
    ): Promise<PersistedSnapshotEvent> {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const nowUnixMs = await databaseUnixMilliseconds();
        const event = snapshotFor(fixture, `${label}-${attempt}`, state, revision, nowUnixMs, nowUnixMs);
        try {
          await activePrisma().$transaction((transaction) => insertEvent(transaction, fixture, event));
          return event;
        } catch (error) {
          if (!clockError(error)) throw error;
        }
      }
      throw new Error(`scratch database did not accept fresh ${state} RunState evidence`);
    }

    /**
     * The reviewed-input fixture above is intentionally raw because this suite
     * exercises migration triggers rather than candidate preparation.  Move
     * its approval through the exact durable claimed shape in one transaction:
     * PENDING -> CONSUMING plus the matching one-use consumption row.  This is
     * a controlled valid claim, not a signer, send, or execution operation.
     */
    async function claimFixtureApproval(fixture: ScratchFixture): Promise<void> {
      const claimedAtUnixMs = await databaseUnixMilliseconds();
      const consumptionId = `rs-consumption-${randomUUID().replaceAll('-', '')}`;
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

    beforeAll(() => {
      if (databaseUrl === undefined || databaseUrl.length === 0) {
        throw new Error('RunState scratch suite requires DATABASE_URL after its safety gate passes');
      }
      prisma = getPrisma(databaseUrl);
    });

    afterAll(async () => {
      // Do not delete or truncate: accepted headers/events and their exact
      // parent evidence are intentionally durable audit rows.
      if (prisma !== null) await disconnectPrisma();
    });

    it('enforces the core append-only RunState lifecycle and trigger gates', async () => {
      const headerScopeFixture = await createIssuedFixture('header-scope-mismatch');
      const mismatchedHeaderScope: ScratchFixture = Object.freeze({
        ...headerScopeFixture,
        approvalDigest: digest(`wrong-header-approval-digest-${suiteSuffix}`),
      });
      await expectTriggerRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        await activePrisma().$transaction((transaction) => insertHeader(transaction, mismatchedHeaderScope, nowUnixMs));
      }, /header must match an active tenant-owned issued candidate and exact approval scope/);

      const orphanFixture = await createIssuedFixture('orphan-header');
      await expectTriggerRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        await activePrisma().$transaction((transaction) => insertHeader(transaction, orphanFixture, nowUnixMs));
      }, /requires an initial UNASSESSED snapshot event/);
      await expectTriggerRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        const invalidInitialClean = snapshotFor(
          orphanFixture,
          'initial-clean',
          'CLEAN',
          0n,
          nowUnixMs,
          nowUnixMs,
        );
        await activePrisma().$transaction(async (transaction) => {
          await insertHeader(transaction, orphanFixture, nowUnixMs);
          await insertEvent(transaction, orphanFixture, invalidInitialClean);
        });
      }, /initial Stage 0 run-state event must be UNASSESSED/);

      const expiredApprovalFixture = await createIssuedFixture('expired-approval', true);
      await createInitialLedger(expiredApprovalFixture);
      await expectTriggerRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        const clean = snapshotFor(
          expiredApprovalFixture,
          'expired-clean',
          'CLEAN',
          1n,
          nowUnixMs,
          nowUnixMs,
        );
        await activePrisma().$transaction((transaction) => insertEvent(transaction, expiredApprovalFixture, clean));
      }, /live unclaimed pending approval/);

      const staleInventoryFixture = await createIssuedFixture('stale-inventory');
      const staleInitialObservedAtUnixMs = (await databaseUnixMilliseconds()) - 60_001n;
      const staleInitial = await createInitialLedger(staleInventoryFixture, staleInitialObservedAtUnixMs);
      await expectTriggerRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        const staleClean = snapshotFor(
          staleInventoryFixture,
          'stale-clean',
          'CLEAN',
          1n,
          nowUnixMs,
          staleInitial.snapshot.assetInventoryObservedAtUnixMs,
        );
        await activePrisma().$transaction((transaction) => insertEvent(transaction, staleInventoryFixture, staleClean));
      }, /current asset inventory/);

      const fixture = await createIssuedFixture('lifecycle');
      const initial = await createInitialLedger(fixture);

      const mismatchedEventScope: ScratchFixture = Object.freeze({
        ...fixture,
        approvalDigest: digest(`wrong-event-approval-digest-${suiteSuffix}`),
      });
      await expectTriggerRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        const mismatchedEvent = snapshotFor(
          mismatchedEventScope,
          'event-scope-mismatch',
          'DIRTY',
          1n,
          nowUnixMs,
          nowUnixMs,
        );
        await activePrisma().$transaction((transaction) => insertEvent(transaction, fixture, mismatchedEvent));
      }, /event must match its active tenant-owned immutable header scope/);

      const clean = await appendCurrentEvent(fixture, 'clean', 'CLEAN', 1n);
      await claimFixtureApproval(fixture);

      await expectTriggerRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        const postClaimClean = snapshotFor(
          fixture,
          'post-claim-clean',
          'CLEAN',
          2n,
          nowUnixMs,
          nowUnixMs,
        );
        await activePrisma().$transaction((transaction) => insertEvent(transaction, fixture, postClaimClean));
      }, /live unclaimed pending approval/);

      await expectTriggerRejection(async () => {
        const currentUnixMs = await databaseUnixMilliseconds();
        const backdatedUnixMs = currentUnixMs - 2_000n;
        const backdatedDirty = snapshotFor(
          fixture,
          'backdated-dirty',
          'DIRTY',
          2n,
          backdatedUnixMs,
          backdatedUnixMs,
        );
        await activePrisma().$transaction((transaction) => insertEvent(transaction, fixture, backdatedDirty));
      }, /event must use a current database wall clock/);

      await expectTriggerRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        const skippedRevision = snapshotFor(fixture, 'skipped-revision', 'DIRTY', 3n, nowUnixMs, nowUnixMs);
        await activePrisma().$transaction((transaction) => insertEvent(transaction, fixture, skippedRevision));
      }, /ordered exact successor revision/);

      const dirty = await appendCurrentEvent(fixture, 'dirty', 'DIRTY', 2n);
      const executionObserved = await appendCurrentEvent(
        fixture,
        'execution-observed',
        'EXECUTION_OBSERVED',
        3n,
      );

      await expectTriggerRejection(async () => {
        const nowUnixMs = await databaseUnixMilliseconds();
        const revivedClean = snapshotFor(fixture, 'revived-clean', 'CLEAN', 4n, nowUnixMs, nowUnixMs);
        await activePrisma().$transaction((transaction) => insertEvent(transaction, fixture, revivedClean));
      }, /invalid monotonic Stage 0 run-state transition/);

      await expect(activePrisma().$executeRaw`
        UPDATE "CappedDevnetStage0RunStateSnapshotEvent"
        SET "snapshotCanonicalJson" = ${'{}'}
        WHERE "snapshotEventId" = ${clean.snapshotEventId}
      `).rejects.toThrow(/append-only/);
      await expect(activePrisma().$executeRaw`
        DELETE FROM "CappedDevnetStage0RunStateSnapshotEvent"
        WHERE "snapshotEventId" = ${dirty.snapshotEventId}
      `).rejects.toThrow(/append-only/);
      await expect(activePrisma().$executeRaw`
        UPDATE "CappedDevnetStage0RunState"
        SET "approvalDigest" = ${digest(`mutated-header-${suiteSuffix}`)}
        WHERE "runStateId" = ${fixture.runStateId}
      `).rejects.toThrow(/immutable/);
      await expect(activePrisma().$executeRaw`
        DELETE FROM "CappedDevnetStage0RunState"
        WHERE "runStateId" = ${fixture.runStateId}
      `).rejects.toThrow(/durable and cannot be deleted/);

      const eventCounts = await activePrisma().$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::BIGINT AS "count"
        FROM "CappedDevnetStage0RunStateSnapshotEvent"
        WHERE "runStateId" = ${fixture.runStateId}
      `;
      expect(eventCounts[0]?.count).toBe(4n);
      expect(initial.snapshot.state).toBe('UNASSESSED');
      expect(clean.snapshot.state).toBe('CLEAN');
      expect(dirty.snapshot.state).toBe('DIRTY');
      expect(executionObserved.snapshot.state).toBe('EXECUTION_OBSERVED');
    });
  },
);
