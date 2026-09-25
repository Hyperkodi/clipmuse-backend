import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { ServiceError } from '../src/service/index.js';
import {
  buttonData,
  createFakeStage0BotPort,
  createFakeService,
  createHarness,
  FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE,
  FAKE_TENANT,
  TEST_CHAT_ID,
  type Harness,
} from './helpers/botHarness.js';

function button(harness: Harness, pattern: RegExp): string {
  const data = buttonData(harness.lastMessage(), pattern);
  if (data === undefined) throw new Error(`missing button ${String(pattern)}`);
  return data;
}

function newestMessageId(harness: Harness): number {
  return harness.calls.findLastIndex((call) => call.method === 'sendMessage') + 1;
}

describe('/stage0review approval-only flow', () => {
  it('rejects a non-private chat before it can resolve or confirm a candidate', async () => {
    const service = createFakeService();
    const stage0 = createFakeStage0BotPort();
    const harness = createHarness(service, stage0);

    await harness.bot.handleUpdate({
      update_id: 99,
      message: {
        message_id: 99,
        date: 99,
        chat: { id: -100_001, type: 'group', title: 'not-a-private-chat' },
        from: { id: TEST_CHAT_ID, is_bot: false, first_name: 'Ryan' },
        text: '/stage0review',
        entities: [{ type: 'bot_command', offset: 0, length: '/stage0review'.length }],
      },
    } as never);

    expect(harness.texts().at(-1)).toBe(
      'For safety, Devnet Stage 0 review is available only from your direct private chat.',
    );
    expect(service.calls.map((call) => call.method)).not.toContain('getTenantByChatId');
    expect(stage0.calls.map((call) => call.method)).not.toContain('getReviewCandidate');
    expect(stage0.calls.map((call) => call.method)).not.toContain('recordApproval');
  });

  it('shows a server-owned review, then records one approval and stops before signing or sending', async () => {
    const service = createFakeService();
    const stage0 = createFakeStage0BotPort();
    const harness = createHarness(service, stage0);

    await harness.send('/stage0review');
    const review = harness.texts().at(-1) ?? '';
    expect(review).toContain('Devnet Stage 0 review');
    expect(review).toContain('not a token launch');
    expect(review).toContain(FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE.runId);
    expect(review).toContain('no pool, position, liquidity deposit');
    expect(stage0.calls).toContainEqual({ method: 'forTrustedBotTenant', args: [FAKE_TENANT] });
    expect(stage0.calls).toContainEqual({ method: 'getReviewCandidate', args: [] });
    expect(stage0.calls.map((call) => call.method)).not.toContain('recordApproval');

    const details = button(harness, /Review Stage 0 details/);
    await harness.tap(details, newestMessageId(harness));
    const confirmation = harness.texts().at(-1) ?? '';
    expect(confirmation).toContain('Record one-time Devnet test-mint approval');
    expect(confirmation).toContain('does not sign, broadcast, confirm, or move anything');
    expect(stage0.calls.map((call) => call.method)).not.toContain('recordApproval');

    const approve = button(harness, /Record one-time test-mint approval/);
    await harness.tap(approve, newestMessageId(harness));

    expect(stage0.calls.filter((call) => call.method === 'recordApproval')).toEqual([
      {
        method: 'recordApproval',
        args: [
          {
            candidateId: FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE.candidateId,
            expectedReviewDigest: FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE.reviewDigest,
          },
        ],
      },
    ]);
    const receipt = harness.texts().at(-1) ?? '';
    expect(receipt).toContain('One-time Stage 0 approval recorded');
    expect(receipt).toContain('No transaction has been signed, broadcast, or confirmed');

    // A duplicate callback must never create a second approval.
    await harness.tap(approve, newestMessageId(harness));
    expect(stage0.calls.filter((call) => call.method === 'recordApproval')).toHaveLength(1);
    expect(harness.texts().at(-1)).toContain('no longer active');
  });

  it('rejects a changed server candidate before it exposes the approval button', async () => {
    let reads = 0;
    const service = createFakeService();
    const stage0 = createFakeStage0BotPort({
      getReviewCandidate: async () => {
        reads += 1;
        return reads === 1
          ? FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE
          : { ...FAKE_DEVNET_STAGE0_REVIEW_CANDIDATE, reviewDigest: 'sha256:changed' };
      },
    });
    const harness = createHarness(service, stage0);

    await harness.send('/stage0review');
    const details = button(harness, /Review Stage 0 details/);
    await harness.tap(details, newestMessageId(harness));

    expect(harness.texts().at(-1)).toContain('changed or expired');
    expect(stage0.calls.map((call) => call.method)).not.toContain('recordApproval');
  });

  it('re-authenticates the tenant on the confirmation callback before reaching the service', async () => {
    let tenantLookups = 0;
    const service = createFakeService({
      getTenantByChatId: async () => {
        tenantLookups += 1;
        return tenantLookups === 1
          ? FAKE_TENANT
          : { ...FAKE_TENANT, tenantId: 'tenant-after-relink' };
      },
    });
    const stage0 = createFakeStage0BotPort();
    const harness = createHarness(service, stage0);

    await harness.send('/stage0review');
    const details = button(harness, /Review Stage 0 details/);
    await harness.tap(details, newestMessageId(harness));

    expect(harness.texts().at(-1)).toContain('no longer active');
    expect(stage0.calls.map((call) => call.method)).not.toContain('recordApproval');
  });

  it('cancels only the local card and does not claim, sign, or record the durable candidate', async () => {
    const service = createFakeService();
    const stage0 = createFakeStage0BotPort();
    const harness = createHarness(service, stage0);

    await harness.send('/stage0review');
    const cancel = button(harness, /^Cancel$/);
    const review = button(harness, /Review Stage 0 details/);
    const messageId = newestMessageId(harness);
    await harness.tap(cancel, messageId);

    expect(harness.texts().at(-1)).toContain('No Stage 0 approval was recorded, signed, or sent');
    await harness.tap(review, messageId);
    expect(harness.texts().at(-1)).toContain('no longer active');
    expect(stage0.calls.map((call) => call.method)).not.toContain('recordApproval');
  });

  it('renders a safe outcome when no server-reviewed candidate is available', async () => {
    const service = createFakeService();
    const stage0 = createFakeStage0BotPort({
      getReviewCandidate: async () => {
        throw new ServiceError('DEVNET_STAGE0_REVIEW_UNAVAILABLE', 'internal detail must not leak');
      },
    });
    const harness = createHarness(service, stage0);

    await harness.send('/stage0review');
    expect(harness.texts().at(-1)).toBe(
      'There is no fresh server-reviewed Devnet test waiting for approval. Nothing was approved or moved.',
    );
  });

  it('keeps the bot boundary free of Devnet, signing, custody, and execution imports', async () => {
    const source = await readFile(new URL('../src/bot/bot.ts', import.meta.url), 'utf8');

    expect(source).not.toMatch(/from\s+['"][^'"]*\/devnet\//);
    expect(source).not.toMatch(/from\s+['"][^'"]*\/(?:custody|execution|ledger|poller)\//);
    expect(source).not.toMatch(/\b(?:signTransaction|sendTransaction|sendRawTransaction|requestAirdrop|confirmTransaction)\b/);
  });
});
