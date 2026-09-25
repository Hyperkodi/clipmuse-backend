import { Bot, Context, InlineKeyboard } from 'grammy';
import {
  ServiceError,
  type DevnetStage0BotPort,
  type DevnetStage0BotTenantCapability,
  type DevnetStage0ReviewCandidate,
  type LpShadowService,
  type PoolPreview,
  type TenantRef,
} from '../service/index.js';
import {
  chunkMessage,
  escapeHtml,
  renderAddConfirmation,
  renderAdditionalLiquidityAnalysis,
  renderDevnetStage0ApprovalConfirmation,
  renderDevnetStage0ApprovalReceipt,
  renderDevnetStage0ReviewCandidate,
  renderInitialLiquidityPlan,
  renderPoolPreview,
  renderPools,
  renderReplay,
  renderStrategy,
  renderVerdict,
  renderWhy,
} from './render.js';

const SAFETY_SUBJECT = ['private', 'key'].join(' ');

const WELCOME = [
  `Your ${SAFETY_SUBJECT} never belongs in chat. I create one dedicated custodial wallet for this project, then manage its Meteora position under the strategy you choose.`,
  '',
  'Funds can move only to your registered withdrawal address, the position, this project wallet, or the Armara fee treasury for earned fees. /withdraw is always available.',
].join('\n');

const NOT_REGISTERED =
  "This chat isn't linked to an account yet. Ask the Armara bot for an LP-agent link - it hands you off here with a one-time token.";

const UNEXPECTED_ERROR = "Something went wrong on my end - that's been logged. Try again in a minute.";

export const BOT_COMMANDS = [
  { command: 'start', description: 'Link this chat with a one-time handoff' },
  { command: 'help', description: 'Show commands and the safety guarantee' },
  { command: 'add', description: 'Add a Meteora DLMM pool to shadow' },
  { command: 'liquidity', description: 'Analyze a token for separate liquidity (read only)' },
  { command: 'launchplan', description: 'Plan permanent initial liquidity (read only)' },
  { command: 'stage0review', description: 'Review a Devnet test setup (no signing)' },
  { command: 'pools', description: 'List your shadow pools' },
  { command: 'status', description: 'Show performance and recent activity' },
  { command: 'why', description: 'Explain the latest decision trail' },
  { command: 'strategy', description: 'Show the current strategy gates' },
  { command: 'replay', description: 'Replay stored snapshots' },
  { command: 'verdict', description: 'Check the advisory gate' },
  { command: 'pause', description: 'Pause a shadow pool' },
  { command: 'resume', description: 'Resume a paused pool' },
  { command: 'remove', description: 'Stop shadowing and keep history' },
  { command: 'withdraw', description: 'Close and return all custodial funds' },
  { command: 'cancel', description: 'Cancel the current prompt' },
] as const;

const HELP = [
  '<b>LP Shadow commands</b>',
  '',
  '/liquidity &lt;token mint&gt; \u2014 analyze separate liquidity (read only)',
  '/start &lt;token&gt; - link this chat from the Armara bot',
  '/help - show this command list',
  '/add &lt;address&gt; - preview and add a pool',
  '/launchplan - model permanent initial liquidity without launching',
  '/stage0review - review a server-prepared Devnet test setup (no signing)',
  '/pools - list pools, modes, sizes, and data age',
  '/status [pool] - performance and recent decisions',
  '/why [pool] - the latest decision trail',
  '/strategy - strategy version and gates',
  '/replay [pool] - replay stored snapshots',
  '/verdict [pool] - check the advisory gate',
  '/pause [pool] - pause shadowing',
  '/resume [pool] - resume shadowing',
  '/remove [pool] - stop shadowing and keep history',
  '/withdraw - close the position and return everything to your registered address',
  '/cancel - cancel the current prompt',
  '',
  `Safety: a ${SAFETY_SUBJECT} never belongs in chat. Custodial signing stays inside the isolated custody service, and /withdraw is never strategy-gated.`,
].join('\n');

type PendingAddSize = {
  kind: 'add-size';
  tenantId: string;
  preview: PoolPreview;
};

type PendingAddConfirm = {
  kind: 'add-confirm';
  tenantId: string;
  preview: PoolPreview;
  virtualNavUsd: number;
  /** Ties the inline keyboard to this exact state; a stale card's tap must not act on a newer flow. */
  nonce: string;
  cardMessageId?: number;
};

type PendingRemoveConfirm = {
  kind: 'remove-confirm';
  tenantId: string;
  poolRef?: string;
  nonce: string;
};

type PendingLaunchInput = {
  kind: 'launch-input';
  tenantId: string;
};

type PendingLiquidityBudget = {
  kind: 'liquidity-budget';
  tokenMint: string;
};

/**
 * These states only disarm/re-render cards. The durable candidate service,
 * not this in-memory map, binds tenant, wallet, run, and review scope.
 */
type PendingStage0Review = {
  kind: 'stage0-review';
  tenantId: string;
  candidateId: string;
  reviewDigest: string;
  nonce: string;
};

type PendingStage0Confirm = {
  kind: 'stage0-confirm';
  tenantId: string;
  candidateId: string;
  reviewDigest: string;
  nonce: string;
};

function newNonce(): string {
  return Math.random().toString(36).slice(2, 10);
}

type PendingState =
  | PendingAddSize
  | PendingAddConfirm
  | PendingRemoveConfirm
  | PendingLaunchInput
  | PendingLiquidityBudget
  | PendingStage0Review
  | PendingStage0Confirm;
type Handler = (ctx: Context) => Promise<void>;
type ReplyOptions = NonNullable<Parameters<Context['reply']>[1]>;

const replyDefaults = {
  parse_mode: 'HTML',
  link_preview_options: { is_disabled: true },
} as const;

function chatId(ctx: Context): string {
  if (!ctx.chat) throw new Error('Telegram update has no chat.');
  return String(ctx.chat.id);
}

function commandArgument(ctx: Context): string | undefined {
  const match = typeof ctx.match === 'string' ? ctx.match.trim() : '';
  return match.length > 0 ? match : undefined;
}

async function replyHtml(ctx: Context, html: string, options?: ReplyOptions): Promise<void> {
  const chunks = chunkMessage(html);
  for (const [index, chunk] of chunks.entries()) {
    const finalOptions = index === chunks.length - 1 ? options : undefined;
    await ctx.reply(chunk, { ...replyDefaults, ...finalOptions });
  }
}

function renderServiceError(error: ServiceError): string {
  switch (error.code) {
    case 'HANDOFF_INVALID':
      return "That link didn't check out - ask the Armara bot for a fresh one.";
    case 'HANDOFF_EXPIRED':
      return "That link expired - they're one-time and short-lived. Ask the Armara bot for a fresh one.";
    case 'NO_POOLS':
      return 'No pools yet - add one with /add.';
    case 'POOL_AMBIGUOUS':
      // The service's message names the disambiguating pools; appending a
      // fixed follow-up here risks prescribing exactly the input that failed.
      return error.message;
    case 'DUPLICATE_POOL':
      return 'Already shadowing that pool.';
    case 'POOL_UNREACHABLE':
      return "That doesn't look like a reachable Meteora DLMM pool - check the address.";
    case 'TOKEN_NOT_FOUND':
      return "That doesn't look like a token mint I can analyze \u2014 check the address.";
    case 'NO_SUPPORTED_POOL':
      return "I couldn't find an active supported SOL liquidity pool for that token yet.";
    case 'INSUFFICIENT_LIQUIDITY_DATA':
      return "I found a pool, but there isn't enough reliable market data to recommend a liquidity model yet.";
    case 'DEVNET_STAGE0_REVIEW_UNAVAILABLE':
      return 'There is no fresh server-reviewed Devnet test waiting for approval. Nothing was approved or moved.';
    case 'DEVNET_STAGE0_REVIEW_AMBIGUOUS':
      return 'More than one Devnet test review is waiting. This needs operator review before any approval can be shown.';
    case 'DEVNET_STAGE0_REVIEW_STALE':
      return 'That Devnet test review is no longer fresh. Nothing was approved or moved.';
    case 'DEVNET_STAGE0_APPROVAL_BLOCKED':
      return 'The one-time Devnet test approval was not recorded. Nothing was signed, broadcast, or moved.';
    case 'DEVNET_STAGE0_APPROVAL_RECONCILING':
      return 'A previous Devnet test approval request is being reconciled. No second approval, signature, or transaction will be created.';
    default:
      return error.message;
  }
}

function withErrors(handler: Handler): Handler {
  return async (ctx) => {
    try {
      await handler(ctx);
    } catch (error) {
      if (error instanceof ServiceError) {
        await replyHtml(ctx, escapeHtml(renderServiceError(error)));
        return;
      }
      console.error(error instanceof Error ? error.stack ?? error.message : error);
      await replyHtml(ctx, escapeHtml(UNEXPECTED_ERROR));
    }
  };
}

async function requireTenant(ctx: Context, service: LpShadowService): Promise<TenantRef | null> {
  const tenant = await service.getTenantByChatId(chatId(ctx));
  if (!tenant) await replyHtml(ctx, NOT_REGISTERED);
  return tenant;
}

function parsePositiveAmount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) return null;
  const amount = Number(trimmed);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

/**
 * A durable Stage 0 approval may only start from a direct private chat. The
 * tenant is also re-resolved on every callback below; this helper never treats
 * in-memory card state as authentication.
 */
async function requirePrivateTenant(ctx: Context, service: LpShadowService): Promise<TenantRef | null> {
  if (!ctx.chat || ctx.chat.type !== 'private' || !ctx.from || String(ctx.chat.id) !== String(ctx.from.id)) {
    await replyHtml(ctx, 'For safety, Devnet Stage 0 review is available only from your direct private chat.');
    return null;
  }
  return requireTenant(ctx, service);
}

/**
 * Convert one trusted GrammY update plus its just-resolved tenant into a local
 * Stage 0 capability. The resulting object carries no client-supplied tenant
 * or chat identifier through the approval calls; it is reconstructed on every
 * callback after the direct-private-chat check above.
 */
function stage0CapabilityForPrivateTenant(
  ctx: Context,
  tenant: TenantRef,
  stage0: DevnetStage0BotPort,
): DevnetStage0BotTenantCapability | null {
  if (!ctx.chat || ctx.chat.type !== 'private' || !ctx.from || String(ctx.chat.id) !== String(ctx.from.id)) {
    return null;
  }
  if (tenant.telegramChatId !== String(ctx.chat.id)) return null;
  return stage0.forTrustedBotTenant(tenant);
}

function sameStage0Candidate(
  state: PendingStage0Review | PendingStage0Confirm,
  candidate: DevnetStage0ReviewCandidate,
): boolean {
  return candidate.state === 'PENDING_CONFIRMATION' &&
    candidate.candidateId === state.candidateId &&
    candidate.reviewDigest === state.reviewDigest;
}

function parseLaunchInput(text: string): {
  tokenAmount: number;
  solAmount: number;
  tokenSupply: number;
  tokenDecimals: number;
  solPriceUsd: number;
} | null {
  const parts = text.trim().split(/[\s,]+/);
  if (parts.length !== 5) return null;
  const values = parts.map(parsePositiveAmount);
  if (values.some((value) => value === null)) return null;
  const [tokenAmount, solAmount, tokenSupply, tokenDecimals, solPriceUsd] = values;
  if (
    tokenDecimals === null ||
    tokenDecimals === undefined ||
    !Number.isInteger(tokenDecimals) ||
    tokenDecimals < 0 ||
    tokenDecimals > 18
  ) return null;
  return {
    tokenAmount: tokenAmount!,
    solAmount: solAmount!,
    tokenSupply: tokenSupply!,
    tokenDecimals: tokenDecimals!,
    solPriceUsd: solPriceUsd!,
  };
}

export function createLpBot(
  token: string,
  service: LpShadowService,
  stage0: DevnetStage0BotPort,
): Bot {
  const bot = new Bot(token);
  const pending = new Map<string, PendingState>();

  bot.command(
    'start',
    withErrors(async (ctx) => {
      const id = chatId(ctx);
      pending.delete(id);
      const tokenArgument = commandArgument(ctx);
      if (tokenArgument) {
        await service.redeemHandoff(tokenArgument, id);
        await replyHtml(ctx, WELCOME);
        return;
      }

      const tenant = await service.getTenantByChatId(id);
      if (!tenant) {
        await replyHtml(ctx, NOT_REGISTERED);
        return;
      }
      await replyHtml(
        ctx,
        `Welcome back, <b>${escapeHtml(tenant.label)}</b>. Use /pools to see what you're shadowing.`,
      );
    }),
  );

  bot.command(
    'help',
    withErrors(async (ctx) => {
      await replyHtml(ctx, HELP);
    }),
  );

  bot.command(
    'add',
    withErrors(async (ctx) => {
      const id = chatId(ctx);
      pending.delete(id);
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;

      const address = commandArgument(ctx);
      if (!address) {
        await replyHtml(ctx, 'Use /add &lt;address&gt; - paste a Meteora DLMM pool address.');
        return;
      }

      const preview = await service.previewPool(address);
      pending.set(id, { kind: 'add-size', tenantId: tenant.tenantId, preview });
      await replyHtml(ctx, renderPoolPreview(preview));
    }),
  );

  bot.command(
    'liquidity',
    withErrors(async (ctx) => {
      const id = chatId(ctx);
      pending.delete(id);
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;

      const tokenMint = commandArgument(ctx);
      if (!tokenMint) {
        await replyHtml(
          ctx,
          'Use /liquidity &lt;token mint&gt; \u2014 paste the token address, not a pool or pair address.',
        );
        return;
      }

      pending.set(id, { kind: 'liquidity-budget', tokenMint });
      await replyHtml(
        ctx,
        [
          '<b>Read-only additional-liquidity analyzer</b>',
          'I will find the primary supported SOL pool automatically. You never need to paste a pool or pair address.',
          '',
          'How much new liquidity should I analyze, in USD?',
          'Nothing will be deposited, signed, moved, or changed.',
        ].join('\n'),
      );
    }),
  );

  bot.command(
    'stage0review',
    withErrors(async (ctx) => {
      const id = chatId(ctx);
      pending.delete(id);
      const tenant = await requirePrivateTenant(ctx, service);
      if (!tenant) return;
      const capability = stage0CapabilityForPrivateTenant(ctx, tenant, stage0);
      if (!capability) return;

      // The service resolves the candidate entirely server-side. Chat supplies
      // no wallet, run, blockhash, price, scope, or transaction data.
      const candidate = await capability.getReviewCandidate();
      const nonce = newNonce();
      pending.set(id, {
        kind: 'stage0-review',
        tenantId: tenant.tenantId,
        candidateId: candidate.candidateId,
        reviewDigest: candidate.reviewDigest,
        nonce,
      });
      const keyboard = new InlineKeyboard()
        .text('Review Stage 0 details', `stage0:review:${nonce}`)
        .row()
        .text('Cancel', `stage0:cancel:${nonce}`);
      await replyHtml(ctx, renderDevnetStage0ReviewCandidate(candidate), { reply_markup: keyboard });
    }),
  );

  bot.command(
    'pools',
    withErrors(async (ctx) => {
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      await replyHtml(ctx, renderPools(await service.listPools(tenant.tenantId)));
    }),
  );

  bot.command(
    'status',
    withErrors(async (ctx) => {
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      const report = await service.getStatus(tenant.tenantId, commandArgument(ctx));
      await replyHtml(ctx, report.html);
    }),
  );

  bot.command(
    'why',
    withErrors(async (ctx) => {
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      await replyHtml(ctx, renderWhy(await service.getWhy(tenant.tenantId, commandArgument(ctx))));
    }),
  );

  bot.command(
    'strategy',
    withErrors(async (ctx) => {
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      await replyHtml(ctx, renderStrategy(await service.getStrategy()));
    }),
  );

  bot.command(
    'replay',
    withErrors(async (ctx) => {
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      const report = await service.runReplay(tenant.tenantId, commandArgument(ctx));
      await replyHtml(ctx, renderReplay(report));
    }),
  );

  bot.command(
    'verdict',
    withErrors(async (ctx) => {
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      const report = await service.getVerdict(tenant.tenantId, commandArgument(ctx));
      await replyHtml(ctx, renderVerdict(report));
    }),
  );

  bot.command(
    'pause',
    withErrors(async (ctx) => {
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      const pool = await service.pausePool(tenant.tenantId, commandArgument(ctx));
      await replyHtml(ctx, `<b>${escapeHtml(pool.label)}</b> is now paused.`);
    }),
  );

  bot.command(
    'resume',
    withErrors(async (ctx) => {
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      const pool = await service.resumePool(tenant.tenantId, commandArgument(ctx));
      await replyHtml(ctx, `<b>${escapeHtml(pool.label)}</b> is shadowing again.`);
    }),
  );

  bot.command(
    'remove',
    withErrors(async (ctx) => {
      const id = chatId(ctx);
      pending.delete(id);
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      const poolRef = commandArgument(ctx);
      const nonce = newNonce();
      pending.set(id, { kind: 'remove-confirm', tenantId: tenant.tenantId, poolRef, nonce });

      const subject = poolRef ? ` <b>${escapeHtml(poolRef)}</b>` : ' this pool';
      const keyboard = new InlineKeyboard()
        .text('Stop shadowing - history is kept', `remove:confirm:${nonce}`)
        .row()
        .text('Cancel', `remove:cancel:${nonce}`);
      await replyHtml(ctx, `Stop shadowing${subject}?`, { reply_markup: keyboard });
    }),
  );

  bot.command(
    'withdraw',
    withErrors(async (ctx) => {
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      const receipt = await service.requestWithdrawal(tenant.tenantId);
      await replyHtml(
        ctx,
        `Withdrawal requested. The full position and wallet balances will return to <code>${escapeHtml(
          receipt.withdrawalAddress,
        )}</code>. Request <code>${escapeHtml(receipt.requestId)}</code>.`,
      );
    }),
  );

  bot.command(
    'launchplan',
    withErrors(async (ctx) => {
      const id = chatId(ctx);
      pending.delete(id);
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      pending.set(id, { kind: 'launch-input', tenantId: tenant.tenantId });
      await replyHtml(
        ctx,
        [
          '<b>Read-only initial liquidity planner</b>',
          'Nothing will launch, sign, or move funds.',
          '',
          'Send these five values in order, separated by spaces:',
          '<code>token amount  SOL amount  total supply  token decimals  SOL/USD</code>',
          'Example: <code>10000000 132 1000000000 6 75.89</code>',
          '',
          'Token decimals must come from the token mint. Use /cancel if you do not know them yet.',
        ].join('\n'),
      );
    }),
  );

  bot.command(
    'cancel',
    withErrors(async (ctx) => {
      const id = chatId(ctx);
      const prior = pending.get(id);
      pending.delete(id);
      const tenant = await requireTenant(ctx, service);
      if (!tenant) return;
      await replyHtml(
        ctx,
        prior?.kind === 'stage0-review' || prior?.kind === 'stage0-confirm'
          ? 'Cancelled. No Stage 0 approval was recorded, signed, or sent.'
          : 'Cancelled.',
      );
    }),
  );

  /** Send (or re-send) the add-confirmation card and arm its pending state. */
  async function sendAddConfirmCard(
    ctx: Context,
    id: string,
    tenantId: string,
    preview: PoolPreview,
    amount: number,
  ): Promise<void> {
    const nonce = newNonce();
    const keyboard = new InlineKeyboard()
      .text('Shadow it', `add:confirm:${nonce}`)
      .row()
      .text('Cancel', `add:cancel:${nonce}`);
    const card = await ctx.reply(renderAddConfirmation(preview, amount), {
      ...replyDefaults,
      reply_markup: keyboard,
    });
    pending.set(id, {
      kind: 'add-confirm',
      tenantId,
      preview,
      virtualNavUsd: amount,
      nonce,
      cardMessageId: card.message_id,
    });
  }

  bot.on(
    'message:text',
    withErrors(async (ctx) => {
      const id = chatId(ctx);
      const state = pending.get(id);
      if (!state) return;

      if (state.kind === 'add-size') {
        const amount = parsePositiveAmount(ctx.message?.text ?? '');
        if (amount === null) {
          await replyHtml(ctx, 'Send a positive number in USD, or use /cancel.');
          return;
        }
        await sendAddConfirmCard(ctx, id, state.tenantId, state.preview, amount);
        return;
      }

      if (state.kind === 'add-confirm') {
        // A corrected size must not be silently swallowed while the old card
        // sits there armed with the old amount.
        const amount = parsePositiveAmount(ctx.message?.text ?? '');
        if (amount === null) {
          await replyHtml(
            ctx,
            'You have a pending confirmation - tap Shadow it, send a corrected USD size, or /cancel.',
          );
          return;
        }
        if (state.cardMessageId !== undefined && ctx.chat) {
          await ctx.api
            .editMessageReplyMarkup(ctx.chat.id, state.cardMessageId, { reply_markup: undefined })
            .catch(() => undefined);
        }
        await sendAddConfirmCard(ctx, id, state.tenantId, state.preview, amount);
        return;
      }

      if (state.kind === 'launch-input') {
        const input = parseLaunchInput(ctx.message?.text ?? '');
        if (!input) {
          await replyHtml(
            ctx,
            'Send exactly five positive values: token amount, SOL amount, total supply, token decimals, and SOL/USD - or use /cancel.',
          );
          return;
        }
        const report = await service.planInitialLiquidity(input);
        pending.delete(id);
        await replyHtml(ctx, renderInitialLiquidityPlan(report));
        return;
      }

      if (state.kind === 'liquidity-budget') {
        const amount = parsePositiveAmount(ctx.message?.text ?? '');
        if (amount === null) {
          await replyHtml(ctx, 'Send a positive number in USD, or use /cancel.');
          return;
        }
        // Keep the prompt armed until the service succeeds, so a temporary
        // public-data failure can be retried by sending the same budget.
        const report = await service.analyzeAdditionalLiquidity({
          tokenMint: state.tokenMint,
          budgetUsd: amount,
        });
        pending.delete(id);
        await replyHtml(ctx, renderAdditionalLiquidityAnalysis(report));
      }
    }),
  );

  /** Best-effort ack: a stale query ("query is too old") must not derail the handler. */
  const ack = (ctx: Context): Promise<unknown> => ctx.answerCallbackQuery().catch(() => undefined);
  const clearTappedKeyboard = (ctx: Context): Promise<unknown> =>
    ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);

  bot.callbackQuery(
    /^add:confirm:(.+)$/,
    withErrors(async (ctx) => {
      await ack(ctx);
      const id = chatId(ctx);
      const state = pending.get(id);
      if (!state || state.kind !== 'add-confirm' || state.nonce !== ctx.match?.[1]) {
        // A stale card: neutralize the tapped card only - an unrelated
        // in-flight flow in this chat must survive.
        await clearTappedKeyboard(ctx);
        await replyHtml(ctx, 'That confirmation is no longer active. Start again with /add.');
        return;
      }
      // Service call FIRST: on failure the state and keyboard survive, so the
      // user can retry or /cancel instead of losing the flow.
      const pool = await service.addPool(state.tenantId, {
        poolAddress: state.preview.poolAddress,
        label: state.preview.name ?? state.preview.poolAddress.slice(0, 8),
        virtualNavUsd: state.virtualNavUsd,
      });
      pending.delete(id);
      await clearTappedKeyboard(ctx);
      await replyHtml(
        ctx,
        `<b>${escapeHtml(pool.label)}</b> is now shadowing ${escapeHtml(
          pool.virtualNavUsd.toLocaleString('en-US', { style: 'currency', currency: 'USD' }),
        )}.`,
      );
    }),
  );

  bot.callbackQuery(
    /^add:cancel:(.+)$/,
    withErrors(async (ctx) => {
      await ack(ctx);
      const id = chatId(ctx);
      const state = pending.get(id);
      await clearTappedKeyboard(ctx);
      if (state?.kind === 'add-confirm' && state.nonce === ctx.match?.[1]) {
        pending.delete(id);
        await replyHtml(ctx, 'Cancelled.');
        return;
      }
      await replyHtml(ctx, 'That confirmation is no longer active.');
    }),
  );

  bot.callbackQuery(
    /^remove:confirm:(.+)$/,
    withErrors(async (ctx) => {
      await ack(ctx);
      const id = chatId(ctx);
      const state = pending.get(id);
      if (!state || state.kind !== 'remove-confirm' || state.nonce !== ctx.match?.[1]) {
        await clearTappedKeyboard(ctx);
        await replyHtml(ctx, 'That confirmation is no longer active. Start again with /remove.');
        return;
      }
      const pool = await service.removePool(state.tenantId, state.poolRef);
      pending.delete(id);
      await clearTappedKeyboard(ctx);
      await replyHtml(ctx, `Stopped shadowing <b>${escapeHtml(pool.label)}</b>. History is kept.`);
    }),
  );

  bot.callbackQuery(
    /^remove:cancel:(.+)$/,
    withErrors(async (ctx) => {
      await ack(ctx);
      const id = chatId(ctx);
      const state = pending.get(id);
      await clearTappedKeyboard(ctx);
      if (state?.kind === 'remove-confirm' && state.nonce === ctx.match?.[1]) {
        pending.delete(id);
        await replyHtml(ctx, 'Cancelled.');
        return;
      }
      await replyHtml(ctx, 'That confirmation is no longer active.');
    }),
  );

  bot.callbackQuery(
    /^stage0:review:(.+)$/,
    withErrors(async (ctx) => {
      await ack(ctx);
      const id = chatId(ctx);
      const state = pending.get(id);
      if (!state || state.kind !== 'stage0-review' || state.nonce !== ctx.match?.[1]) {
        await clearTappedKeyboard(ctx);
        await replyHtml(ctx, 'That Devnet test review is no longer active. No new approval was created.');
        return;
      }
      const tenant = await requirePrivateTenant(ctx, service);
      if (!tenant || tenant.tenantId !== state.tenantId) {
        pending.delete(id);
        await clearTappedKeyboard(ctx);
        if (tenant) await replyHtml(ctx, 'That Devnet test review is no longer active. No new approval was created.');
        return;
      }
      const capability = stage0CapabilityForPrivateTenant(ctx, tenant, stage0);
      if (!capability) return;
      const candidate = await capability.getReviewCandidate();
      if (!sameStage0Candidate(state, candidate)) {
        pending.delete(id);
        await clearTappedKeyboard(ctx);
        await replyHtml(ctx, 'That Devnet test review changed or expired. Nothing was approved or moved.');
        return;
      }

      const nonce = newNonce();
      pending.set(id, {
        kind: 'stage0-confirm',
        tenantId: tenant.tenantId,
        candidateId: candidate.candidateId,
        reviewDigest: candidate.reviewDigest,
        nonce,
      });
      await clearTappedKeyboard(ctx);
      const keyboard = new InlineKeyboard()
        .text('Record one-time test-mint approval - no signing or sending', `stage0:confirm:${nonce}`)
        .row()
        .text('Cancel', `stage0:cancel:${nonce}`);
      await replyHtml(ctx, renderDevnetStage0ApprovalConfirmation(candidate), { reply_markup: keyboard });
    }),
  );

  bot.callbackQuery(
    /^stage0:confirm:(.+)$/,
    withErrors(async (ctx) => {
      await ack(ctx);
      const id = chatId(ctx);
      const state = pending.get(id);
      if (!state || state.kind !== 'stage0-confirm' || state.nonce !== ctx.match?.[1]) {
        await clearTappedKeyboard(ctx);
        await replyHtml(ctx, 'That Devnet test review is no longer active. No new approval was created.');
        return;
      }
      const tenant = await requirePrivateTenant(ctx, service);
      if (!tenant || tenant.tenantId !== state.tenantId) {
        pending.delete(id);
        await clearTappedKeyboard(ctx);
        if (tenant) await replyHtml(ctx, 'That Devnet test review is no longer active. No new approval was created.');
        return;
      }
      const capability = stage0CapabilityForPrivateTenant(ctx, tenant, stage0);
      if (!capability) return;

      // Service call first. If it fails, the card remains so the service can
      // explain a temporary error or the user can cancel; nothing is retried
      // automatically and this handler has no signer or worker path.
      const receipt = await capability.recordApproval({
        candidateId: state.candidateId,
        expectedReviewDigest: state.reviewDigest,
      });
      pending.delete(id);
      await clearTappedKeyboard(ctx);
      await replyHtml(ctx, renderDevnetStage0ApprovalReceipt(receipt));
    }),
  );

  bot.callbackQuery(
    /^stage0:cancel:(.+)$/,
    withErrors(async (ctx) => {
      await ack(ctx);
      const id = chatId(ctx);
      const state = pending.get(id);
      await clearTappedKeyboard(ctx);
      if (
        (state?.kind === 'stage0-review' || state?.kind === 'stage0-confirm') &&
        state.nonce === ctx.match?.[1]
      ) {
        pending.delete(id);
        await replyHtml(ctx, 'Cancelled. No Stage 0 approval was recorded, signed, or sent.');
        return;
      }
      await replyHtml(ctx, 'That Devnet test review is no longer active. No new approval was created.');
    }),
  );

  // Safety net: an error that escapes a handler (e.g. a failed reply inside
  // withErrors' own catch) must not kill long polling for every tenant.
  bot.catch((err) => {
    console.error('unhandled bot error:', err.error instanceof Error ? err.error.stack : err.error);
  });

  return bot;
}
