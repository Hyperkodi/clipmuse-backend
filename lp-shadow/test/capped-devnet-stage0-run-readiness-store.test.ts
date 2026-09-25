import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { PublicKey } from '@solana/web3.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_TTL_MS,
  CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
  issueCappedInitialLiquidityStage0RunReadiness,
  persistenceForCappedInitialLiquidityStage0RunReadiness,
} from '../src/devnet/cappedInitialLiquidityStage0RunReadiness.js';
import {
  createPrismaCappedInitialLiquidityStage0RunReadinessService,
  type CappedInitialLiquidityStage0RunReadinessService,
  type CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput,
} from '../src/devnet/cappedInitialLiquidityStage0RunReadinessStore.js';
import { disconnectPrisma, getPrisma } from '../src/ledger/prisma.js';
import {
  canRunStage0RunReadinessDatabaseIntegrationTests,
  STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER,
} from './helpers/stage0RunReadinessDatabaseIntegration.js';

// This suite creates only uniquely named immutable rows and never deletes or
// truncates any table. It runs only when all explicit guards name the one
// dedicated local Docker scratch database. Successful receipts remain there
// for the disposable database as a whole to discard.
const databaseUrl = process.env.DATABASE_URL;
const canMutateExplicitScratchDatabase = canRunStage0RunReadinessDatabaseIntegrationTests();
const suiteSuffix = randomUUID().replaceAll('-', '');

type ScratchFixture = Readonly<{
  tenantId: string;
  projectWalletId: string;
  projectWalletAddress: string;
  runId: string;
}>;

type DatabaseClockRow = Readonly<{ now: Date }>;

type RunReadinessRow = Readonly<{
  readinessId: string;
  projectWalletId: string;
  tenantId: string;
  runId: string;
  assessmentDigest: string;
  evidenceCanonicalJson: string;
  evidenceDigest: string;
  assessedAt: Date;
  issuedAt: Date;
  expiresAt: Date;
  state: string;
  revision: bigint;
  stateChangedAt: Date;
  revocationCode: string | null;
}>;

function digest(label: string): string {
  return `sha256:${createHash('sha256').update(label).digest('hex')}`;
}

function randomPublicAddress(): string {
  // This is public test data only. It is never used to derive or hold a key.
  return new PublicKey(randomBytes(32)).toBase58();
}

function dateFromUnixMilliseconds(value: bigint): Date {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error('test timestamp is not representable as a JavaScript Date');
  }
  return new Date(Number(value));
}

describe.skipIf(!canMutateExplicitScratchDatabase)(
  `Prisma Stage 0 run-readiness store (requires DATABASE_URL at 127.0.0.1:55433, LP_SHADOW_RUN_DATABASE_INTEGRATION_TESTS=true, LP_SHADOW_DATABASE_TEST_MARKER=${STAGE0_RUN_READINESS_DATABASE_SCRATCH_MARKER}, and a date-suffixed scratch database)`,
  () => {
    let prisma: ReturnType<typeof getPrisma> | null = null;
    let readiness: CappedInitialLiquidityStage0RunReadinessService | null = null;

    function activePrisma(): ReturnType<typeof getPrisma> {
      if (prisma === null) throw new Error('run-readiness scratch Prisma client was not initialized');
      return prisma;
    }

    function activeReadiness(): CappedInitialLiquidityStage0RunReadinessService {
      if (readiness === null) throw new Error('run-readiness scratch service was not initialized');
      return readiness;
    }

    async function databaseUnixMs(): Promise<bigint> {
      const rows = await activePrisma().$queryRaw<DatabaseClockRow[]>`
        SELECT clock_timestamp()::timestamp(3) AS "now"
      `;
      const now = rows[0]?.now;
      if (!(now instanceof Date) || !Number.isSafeInteger(now.getTime()) || now.getTime() < 0) {
        throw new Error('scratch database did not return a safe millisecond clock');
      }
      return BigInt(now.getTime());
    }

    function assessment(
      fixture: ScratchFixture,
      assessedAtUnixMs: bigint,
      label: string,
    ): CappedInitialLiquidityStage0TrustedRunReadinessAssessmentInput {
      return {
        projectWalletId: fixture.projectWalletId,
        tenantId: fixture.tenantId,
        runId: fixture.runId,
        assessmentDigest: digest(`run-readiness-assessment-${label}-${suiteSuffix}`),
        assessedAtUnixMs,
      };
    }

    async function createFixture(label: string): Promise<ScratchFixture> {
      const client = activePrisma();
      const unique = `${label}-${randomUUID().replaceAll('-', '')}`;
      const tenant = await client.tenant.create({
        data: {
          externalUserId: `stage0-readiness-user-${unique}-${suiteSuffix}`,
          telegramChatId: `stage0-readiness-chat-${unique}-${suiteSuffix}`,
          label: 'Stage 0 Run-Readiness Scratch Test',
        },
      });
      const wallet = await client.projectWallet.create({
        data: {
          tenantId: tenant.id,
          publicKey: randomPublicAddress(),
          withdrawalAddress: `STAGE0_READINESS_WITHDRAWAL_${unique}`,
          keyCiphertext: Uint8Array.of(1),
          encryptedDataKey: Uint8Array.of(2),
          kmsKeyId: 'test-only-no-signer',
        },
      });
      return Object.freeze({
        tenantId: tenant.id,
        projectWalletId: wallet.id,
        projectWalletAddress: wallet.publicKey,
        // Keep this below the production run-ID ceiling regardless of a
        // descriptive fixture label.
        runId: `rr-${randomUUID().replaceAll('-', '')}`,
      });
    }

    async function readRunReadiness(fixture: ScratchFixture): Promise<RunReadinessRow> {
      const rows = await activePrisma().$queryRaw<RunReadinessRow[]>`
        SELECT
          "readinessId", "projectWalletId", "tenantId", "runId", "assessmentDigest",
          "evidenceCanonicalJson", "evidenceDigest", "assessedAt", "issuedAt", "expiresAt",
          "state", "revision", "stateChangedAt", "revocationCode"
        FROM "CappedDevnetStage0RunReadiness"
        WHERE "projectWalletId" = ${fixture.projectWalletId}
          AND "tenantId" = ${fixture.tenantId}
          AND "runId" = ${fixture.runId}
      `;
      const row = rows[0];
      if (rows.length !== 1 || row === undefined) throw new Error('expected one scratch run-readiness row');
      return row;
    }

    async function countRunReadiness(fixture: ScratchFixture): Promise<bigint> {
      const rows = await activePrisma().$queryRaw<Array<{ count: bigint }>>`
        SELECT COUNT(*)::BIGINT AS "count"
        FROM "CappedDevnetStage0RunReadiness"
        WHERE "projectWalletId" = ${fixture.projectWalletId}
          AND "runId" = ${fixture.runId}
      `;
      return rows[0]?.count ?? -1n;
    }

    async function insertElapsedReadyReceipt(fixture: ScratchFixture): Promise<void> {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const issuedAtUnixMs = await databaseUnixMs();
        // The durable schema permits any positive TTL up to five minutes. A
        // one-millisecond valid test receipt lets the integration test verify
        // the EXPIRED CAS path without waiting five production minutes.
        const expiresAtUnixMs = issuedAtUnixMs + 1n;
        const evidence = {
          schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
          kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
          readinessId: `readiness-expire-${randomUUID().replaceAll('-', '')}`,
          tenantId: fixture.tenantId,
          projectWalletId: fixture.projectWalletId,
          projectWalletAddress: fixture.projectWalletAddress,
          runId: fixture.runId,
          freshAtAssessment: true,
          cleanAtAssessment: true,
          assessmentDigest: digest(`expiry-${suiteSuffix}-${attempt}`),
          assessedAtUnixMs: issuedAtUnixMs,
          issuedAtUnixMs,
          expiresAtUnixMs,
        } as const;
        const issued = issueCappedInitialLiquidityStage0RunReadiness({ evidence, nowUnixMs: issuedAtUnixMs });
        if (issued.status !== 'READY' || issued.record === null) {
          throw new Error('expected canonical short-lived test receipt');
        }
        const persistence = persistenceForCappedInitialLiquidityStage0RunReadiness(issued.record);
        if (persistence === null) throw new Error('expected short-lived test receipt persistence shape');

        try {
          await activePrisma().$executeRaw`
            INSERT INTO "CappedDevnetStage0RunReadiness" (
              "readinessId", "schemaVersion", "projectWalletId", "tenantId", "assessmentDigest",
              "evidenceCanonicalJson", "evidenceDigest", "runId", "projectWalletAddress",
              "assessedAt", "issuedAt", "expiresAt", "state", "revision", "stateChangedAt", "revocationCode"
            ) VALUES (
              ${persistence.readinessId}, ${persistence.schemaVersion}, ${persistence.projectWalletId}, ${persistence.tenantId}, ${persistence.assessmentDigest},
              ${persistence.evidenceCanonicalJson}, ${persistence.evidenceDigest}, ${persistence.runId}, ${persistence.projectWalletAddress},
              ${dateFromUnixMilliseconds(persistence.assessedAtUnixMs)}, ${dateFromUnixMilliseconds(persistence.issuedAtUnixMs)}, ${dateFromUnixMilliseconds(persistence.expiresAtUnixMs)},
              ${persistence.state}, ${persistence.revision}, ${dateFromUnixMilliseconds(persistence.stateChangedAtUnixMs)}, ${persistence.revocationCode}
            )
          `;
        } catch (error) {
          // A pause longer than the migration's one-second database-clock
          // window is intentionally rejected. Retry fresh canonical evidence.
          if (String(error).includes('database wall clock')) continue;
          throw error;
        }

        for (let poll = 0; poll < 10; poll += 1) {
          if (await databaseUnixMs() >= expiresAtUnixMs) return;
        }
        throw new Error('short-lived scratch receipt did not reach database expiry');
      }
      throw new Error('database did not accept fresh short-lived scratch evidence');
    }

    beforeAll(() => {
      if (databaseUrl === undefined || databaseUrl.length === 0) {
        throw new Error('run-readiness scratch suite requires DATABASE_URL after its safety gate passes');
      }
      prisma = getPrisma(databaseUrl);
      readiness = createPrismaCappedInitialLiquidityStage0RunReadinessService(prisma);
    });

    afterAll(async () => {
      // Do not issue cleanup deletes: the migration deliberately makes
      // run-readiness evidence immutable and non-deletable. This exact gated
      // scratch database is disposable and contains only unique test rows.
      if (prisma !== null) await disconnectPrisma();
    });

    it('uses a post-lock database clock, supports read-only get, refuses early expiry, revokes once, and rejects duplicate wallet/run issuance', async () => {
      const fixture = await createFixture('lifecycle');
      const beforeIssueUnixMs = await databaseUnixMs();
      const issued = await activeReadiness().issueTrustedRunReadiness(
        assessment(fixture, beforeIssueUnixMs, 'lifecycle'),
      );
      const afterIssueUnixMs = await databaseUnixMs();

      expect(issued).toMatchObject({
        status: 'ISSUED',
        record: {
          state: 'READY',
          revision: 0n,
          evidence: {
            tenantId: fixture.tenantId,
            projectWalletId: fixture.projectWalletId,
            projectWalletAddress: fixture.projectWalletAddress,
            runId: fixture.runId,
            freshAtAssessment: true,
            cleanAtAssessment: true,
          },
        },
        inspection: {
          status: 'READY',
          signingAuthorization: 'NOT_GRANTED',
          broadcastAuthorization: 'NOT_GRANTED',
        },
      });
      const row = await readRunReadiness(fixture);
      const issuedAtUnixMs = BigInt(row.issuedAt.getTime());
      const expiresAtUnixMs = BigInt(row.expiresAt.getTime());
      expect(issuedAtUnixMs).toBeGreaterThanOrEqual(beforeIssueUnixMs);
      expect(issuedAtUnixMs).toBeLessThanOrEqual(afterIssueUnixMs);
      expect(row.stateChangedAt.getTime()).toBe(row.issuedAt.getTime());
      expect(expiresAtUnixMs - issuedAtUnixMs).toBe(CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_TTL_MS);
      expect(row.assessedAt.getTime()).toBe(Number(beforeIssueUnixMs));

      const fetched = await activeReadiness().getRunReadiness({
        projectWalletId: fixture.projectWalletId,
        tenantId: fixture.tenantId,
        runId: fixture.runId,
      });
      expect(fetched).toMatchObject({
        status: 'FOUND',
        record: { evidenceDigest: row.evidenceDigest, state: 'READY' },
        inspection: {
          status: 'READY',
          signingAuthorization: 'NOT_GRANTED',
          broadcastAuthorization: 'NOT_GRANTED',
        },
      });

      // The fixed five-minute database TTL intentionally prevents a practical
      // terminal-expiry test without waiting. Before expiry, the store must
      // fail closed rather than changing a live receipt early.
      const earlyExpiry = await activeReadiness().expireRunReadiness({
        projectWalletId: fixture.projectWalletId,
        tenantId: fixture.tenantId,
        runId: fixture.runId,
      });
      expect(earlyExpiry.status).toBe('BLOCKED');
      expect(earlyExpiry.blockers.map((blocker) => blocker.code)).toContain('NOT_YET_EXPIRED');

      const duplicate = await activeReadiness().issueTrustedRunReadiness(
        assessment(fixture, await databaseUnixMs(), 'duplicate'),
      );
      expect(duplicate.status).toBe('BLOCKED');
      expect(duplicate.blockers.map((blocker) => blocker.code)).toContain('RUN_READINESS_NOT_FOUND_OR_NOT_ISSUABLE');
      expect(await countRunReadiness(fixture)).toBe(1n);

      const revoked = await activeReadiness().revokeRunReadiness({
        projectWalletId: fixture.projectWalletId,
        tenantId: fixture.tenantId,
        runId: fixture.runId,
        revocationCode: 'DURABLE_RUN_NO_LONGER_CLEAN',
      });
      expect(revoked).toMatchObject({
        status: 'TERMINAL_RECORDED',
        record: {
          state: 'REVOKED',
          revision: 1n,
          revocationCode: 'DURABLE_RUN_NO_LONGER_CLEAN',
        },
        inspection: {
          status: 'REVOKED',
          signingAuthorization: 'NOT_GRANTED',
          broadcastAuthorization: 'NOT_GRANTED',
        },
      });
      const terminalGet = await activeReadiness().getRunReadiness({
        projectWalletId: fixture.projectWalletId,
        tenantId: fixture.tenantId,
        runId: fixture.runId,
      });
      expect(terminalGet).toMatchObject({
        status: 'FOUND',
        record: { state: 'REVOKED', revision: 1n },
        inspection: { status: 'REVOKED' },
      });

      await expect(activePrisma().$executeRaw`
        UPDATE "CappedDevnetStage0RunReadiness"
        SET "evidenceCanonicalJson" = ${'{}'}
        WHERE "readinessId" = ${row.readinessId}
      `).rejects.toThrow(/immutable evidence/);
    });

    it('fails closed for a suspended tenant before issue and after a previously issued receipt', async () => {
      const beforeIssue = await createFixture('suspended-before-issue');
      await activePrisma().tenant.update({
        where: { id: beforeIssue.tenantId },
        data: { status: 'SUSPENDED' },
      });
      const rejectedIssue = await activeReadiness().issueTrustedRunReadiness(
        assessment(beforeIssue, await databaseUnixMs(), 'suspended-before-issue'),
      );
      expect(rejectedIssue.status).toBe('BLOCKED');
      expect(rejectedIssue.blockers.map((blocker) => blocker.code)).toContain('RUN_READINESS_NOT_FOUND_OR_NOT_ISSUABLE');
      expect(await countRunReadiness(beforeIssue)).toBe(0n);

      const existing = await createFixture('suspended-after-issue');
      const issued = await activeReadiness().issueTrustedRunReadiness(
        assessment(existing, await databaseUnixMs(), 'suspended-after-issue'),
      );
      expect(issued.status).toBe('ISSUED');
      await activePrisma().tenant.update({
        where: { id: existing.tenantId },
        data: { status: 'SUSPENDED' },
      });

      const hidden = await activeReadiness().getRunReadiness({
        projectWalletId: existing.projectWalletId,
        tenantId: existing.tenantId,
        runId: existing.runId,
      });
      const blockedTransition = await activeReadiness().revokeRunReadiness({
        projectWalletId: existing.projectWalletId,
        tenantId: existing.tenantId,
        runId: existing.runId,
        revocationCode: 'OPERATOR_REVOKED',
      });
      expect(hidden.status).toBe('BLOCKED');
      expect(hidden.blockers.map((blocker) => blocker.code)).toContain('RUN_READINESS_NOT_FOUND_OR_NOT_ISSUABLE');
      expect(blockedTransition.status).toBe('BLOCKED');
      expect(blockedTransition.blockers.map((blocker) => blocker.code)).toContain('RUN_READINESS_NOT_FOUND_OR_NOT_ISSUABLE');
    });

    it('terminalizes a database-elapsed READY receipt as EXPIRED without using a process clock', async () => {
      const fixture = await createFixture('expired');
      await insertElapsedReadyReceipt(fixture);

      const expired = await activeReadiness().expireRunReadiness({
        projectWalletId: fixture.projectWalletId,
        tenantId: fixture.tenantId,
        runId: fixture.runId,
      });
      expect(expired).toMatchObject({
        status: 'TERMINAL_RECORDED',
        record: { state: 'EXPIRED', revision: 1n, revocationCode: null },
        inspection: {
          status: 'EXPIRED',
          signingAuthorization: 'NOT_GRANTED',
          broadcastAuthorization: 'NOT_GRANTED',
        },
      });

      const fetched = await activeReadiness().getRunReadiness({
        projectWalletId: fixture.projectWalletId,
        tenantId: fixture.tenantId,
        runId: fixture.runId,
      });
      expect(fetched).toMatchObject({
        status: 'FOUND',
        record: { state: 'EXPIRED', revision: 1n },
        inspection: { status: 'EXPIRED' },
      });
    });

    it('rejects a valid-shape terminal transition whose timestamp is future relative to the database clock', async () => {
      const fixture = await createFixture('future-terminal-clock');
      const issued = await activeReadiness().issueTrustedRunReadiness(
        assessment(fixture, await databaseUnixMs(), 'future-terminal-clock'),
      );
      expect(issued.status).toBe('ISSUED');

      // This would satisfy the row-local REVOKED shape (revision, code, and
      // stateChangedAt < expiresAt), so it specifically proves the follow-up
      // trigger rejects terminal timestamps not sampled from the current DB
      // wall clock.
      await expect(activePrisma().$executeRaw`
        UPDATE "CappedDevnetStage0RunReadiness"
        SET
          "state" = ${'REVOKED'},
          "revision" = ${1n},
          "stateChangedAt" = "expiresAt" - INTERVAL '1 millisecond',
          "revocationCode" = ${'OPERATOR_REVOKED'}
        WHERE "projectWalletId" = ${fixture.projectWalletId}
          AND "tenantId" = ${fixture.tenantId}
          AND "runId" = ${fixture.runId}
      `).rejects.toThrow(/terminal transition must use a current database wall clock/);

      const unchanged = await readRunReadiness(fixture);
      expect(unchanged).toMatchObject({ state: 'READY', revision: 0n, revocationCode: null });
    });

    it('rejects a valid-shape expired transition whose timestamp is backdated relative to the database clock', async () => {
      const fixture = await createFixture('backdated-terminal-clock');
      await insertElapsedReadyReceipt(fixture);

      // `expiresAt` is a valid EXPIRED stateChangedAt value, but becomes more
      // than the strict one-second trigger window old while this gated local
      // scratch database sleeps. This tests the opposite clock-skew direction
      // without relying on a process clock or a five-minute production TTL.
      await activePrisma().$queryRaw<Array<{ slept: number }>>`
        SELECT 1::integer AS "slept" FROM pg_sleep(1.1)
      `;
      await expect(activePrisma().$executeRaw`
        UPDATE "CappedDevnetStage0RunReadiness"
        SET
          "state" = ${'EXPIRED'},
          "revision" = ${1n},
          "stateChangedAt" = "expiresAt",
          "revocationCode" = ${null}
        WHERE "projectWalletId" = ${fixture.projectWalletId}
          AND "tenantId" = ${fixture.tenantId}
          AND "runId" = ${fixture.runId}
      `).rejects.toThrow(/terminal transition must use a current database wall clock/);

      const unchanged = await readRunReadiness(fixture);
      expect(unchanged).toMatchObject({ state: 'READY', revision: 0n, revocationCode: null });
    });

    it('rejects a direct durable row that claims a different tenant owns the wallet', async () => {
      const owner = await createFixture('ownership');
      const otherTenant = await activePrisma().tenant.create({
        data: {
          externalUserId: `stage0-readiness-other-user-${randomUUID().replaceAll('-', '')}-${suiteSuffix}`,
          telegramChatId: `stage0-readiness-other-chat-${randomUUID().replaceAll('-', '')}-${suiteSuffix}`,
          label: 'Stage 0 Run-Readiness Other Tenant Scratch Test',
        },
      });

      async function insertWrongOwnerOnce(): Promise<void> {
        const nowUnixMs = await databaseUnixMs();
        const evidence = {
          schemaVersion: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_SCHEMA_VERSION,
          kind: CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_KIND,
          readinessId: `readiness-owner-${randomUUID().replaceAll('-', '')}`,
          tenantId: otherTenant.id,
          projectWalletId: owner.projectWalletId,
          projectWalletAddress: owner.projectWalletAddress,
          runId: `ownership-${randomUUID().replaceAll('-', '')}`,
          freshAtAssessment: true,
          cleanAtAssessment: true,
          assessmentDigest: digest(`ownership-${suiteSuffix}`),
          assessedAtUnixMs: nowUnixMs,
          issuedAtUnixMs: nowUnixMs,
          expiresAtUnixMs: nowUnixMs + CAPPED_INITIAL_LIQUIDITY_STAGE0_RUN_READINESS_MAX_TTL_MS,
        } as const;
        const issued = issueCappedInitialLiquidityStage0RunReadiness({ evidence, nowUnixMs });
        if (issued.status !== 'READY' || issued.record === null) throw new Error('expected canonical wrong-owner test record');
        const persistence = persistenceForCappedInitialLiquidityStage0RunReadiness(issued.record);
        if (persistence === null) throw new Error('expected persistence shape for wrong-owner test record');
        await activePrisma().$executeRaw`
          INSERT INTO "CappedDevnetStage0RunReadiness" (
            "readinessId", "schemaVersion", "projectWalletId", "tenantId", "assessmentDigest",
            "evidenceCanonicalJson", "evidenceDigest", "runId", "projectWalletAddress",
            "assessedAt", "issuedAt", "expiresAt", "state", "revision", "stateChangedAt", "revocationCode"
          ) VALUES (
            ${persistence.readinessId}, ${persistence.schemaVersion}, ${persistence.projectWalletId}, ${persistence.tenantId}, ${persistence.assessmentDigest},
            ${persistence.evidenceCanonicalJson}, ${persistence.evidenceDigest}, ${persistence.runId}, ${persistence.projectWalletAddress},
            ${dateFromUnixMilliseconds(persistence.assessedAtUnixMs)}, ${dateFromUnixMilliseconds(persistence.issuedAtUnixMs)}, ${dateFromUnixMilliseconds(persistence.expiresAtUnixMs)},
            ${persistence.state}, ${persistence.revision}, ${dateFromUnixMilliseconds(persistence.stateChangedAtUnixMs)}, ${persistence.revocationCode}
          )
        `;
      }

      // The database-clock trigger is intentionally strict. If scheduling
      // consumes its one-second insertion window, retry fresh test evidence;
      // success is never accepted, and only the ownership rejection passes.
      let ownershipRejected = false;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          await insertWrongOwnerOnce();
          throw new Error('wrong-tenant run-readiness insert unexpectedly succeeded');
        } catch (error) {
          const message = String(error);
          if (message.includes('tenant-owned project wallet')) {
            ownershipRejected = true;
            break;
          }
          if (!message.includes('database wall clock')) throw error;
        }
      }
      expect(ownershipRejected).toBe(true);
    });
  },
);
