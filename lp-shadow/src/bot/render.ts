import type {
  AdditionalLiquidityAnalysisReport,
  TokenSafetyResult,
  DevnetStage0ApprovalReceipt,
  DevnetStage0ReviewCandidate,
  InitialLiquidityPlanningReport,
  PoolPreview,
  PoolSummary,
  ReplayReport,
  StrategyInfo,
  VerdictReport,
  WhyReport,
} from '../service/index.js';

export const TELEGRAM_MESSAGE_LIMIT = 4096;

const moneyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const numberFormatter = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 4,
});

const priceFormatter = new Intl.NumberFormat('en-US', {
  maximumSignificantDigits: 12,
});

export function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * Headroom reserved per chunk so re-balancing HTML tags across chunk
 * boundaries (closing at the end, reopening at the start) can never push a
 * chunk over the Telegram limit.
 */
const BALANCE_HEADROOM = 64;

/** The formatting tags this bot emits. Escaped user content never matches. */
const TAG_RE = /<\/?(b|i|pre|code)>/g;

/** Tags still open after scanning `html`, in opening order. */
function openTagsAfter(html: string): string[] {
  const stack: string[] = [];
  for (const match of html.matchAll(TAG_RE)) {
    const tag = match[1]!;
    if (match[0].startsWith('</')) {
      const at = stack.lastIndexOf(tag);
      if (at >= 0) stack.splice(at, 1);
    } else {
      stack.push(tag);
    }
  }
  return stack;
}

/**
 * Telegram parses each message's HTML independently, so a <pre> table (or any
 * tag pair) spanning a chunk boundary would 400 both chunks. Close whatever is
 * open at each boundary and reopen it at the start of the next chunk.
 */
function balanceHtml(chunks: string[]): string[] {
  const out: string[] = [];
  let carry: string[] = [];
  for (const [index, chunk] of chunks.entries()) {
    const prefixed = carry.map((tag) => `<${tag}>`).join('') + chunk;
    if (index === chunks.length - 1) {
      out.push(prefixed);
      break;
    }
    carry = openTagsAfter(prefixed);
    out.push(prefixed + [...carry].reverse().map((tag) => `</${tag}>`).join(''));
  }
  return out;
}

/**
 * Largest cut point at or below `budget` that does not land inside a `<...>`
 * literal: balanceHtml can only reason about whole tags, so a boundary
 * through one would produce exactly the parse error it exists to prevent.
 */
function safeCut(line: string, budget: number): number {
  const open = line.lastIndexOf('<', budget - 1);
  if (open === -1) return budget;
  const close = line.indexOf('>', open);
  // Cutting is safe when the tag before the boundary is already closed.
  if (close !== -1 && close < budget) return budget;
  // Otherwise stop just before the tag opens - unless that would make no
  // progress, in which case the "tag" is longer than the budget and cannot be
  // a real one.
  return open > 0 ? open : budget;
}

/**
 * Split without discarding any content. Newline-terminated pieces are kept
 * together whenever possible; a single overlong line is split as a fallback,
 * never through a tag literal.
 */
export function chunkMessage(message: string, limit = TELEGRAM_MESSAGE_LIMIT): string[] {
  if (!Number.isInteger(limit) || limit <= BALANCE_HEADROOM) {
    throw new RangeError(`Message limit must be an integer above ${BALANCE_HEADROOM}.`);
  }
  if (message.length <= limit) return [message];
  const budget = limit - BALANCE_HEADROOM;

  const pieces = message.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const chunks: string[] = [];
  let current = '';

  const flush = (): void => {
    if (current.length > 0) {
      chunks.push(current);
      current = '';
    }
  };

  for (const piece of pieces) {
    if (piece.length > budget) {
      flush();
      let offset = 0;
      while (piece.length - offset > budget) {
        const take = safeCut(piece.slice(offset), budget);
        chunks.push(piece.slice(offset, offset + take));
        offset += take;
      }
      current = piece.slice(offset);
      continue;
    }

    if (current.length + piece.length > budget) flush();
    current += piece;
  }

  flush();
  return balanceHtml(chunks);
}

function formatMoney(value: number): string {
  return moneyFormatter.format(value);
}

function formatOptionalMoney(value: number | null): string {
  return value === null ? 'Unavailable' : formatMoney(value);
}

function formatOptionalNumber(value: number | null, suffix = ''): string {
  return value === null ? 'Unavailable' : `${numberFormatter.format(value)}${suffix}`;
}

/** Format an atomic lamport string without converting it to a lossy JS number. */
function formatLamports(value: string): string {
  if (!/^\d+$/.test(value)) return 'Unavailable';
  const padded = value.padStart(10, '0');
  const whole = padded.slice(0, -9).replace(/^0+(?=\d)/, '');
  const fractional = padded.slice(-9).replace(/0+$/, '');
  return `${whole}${fractional.length > 0 ? `.${fractional}` : ''} SOL`;
}

function shortDigest(value: string): string {
  return value.length <= 20 ? value : `${value.slice(0, 15)}â€¦${value.slice(-5)}`;
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

function plainTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => row[column]?.length ?? 0)),
  );
  const formatRow = (row: string[]): string =>
    row.map((cell, column) => cell.padEnd(widths[column] ?? cell.length)).join('  ').trimEnd();
  return [formatRow(headers), formatRow(widths.map((width) => '─'.repeat(width))), ...rows.map(formatRow)].join(
    '\n',
  );
}

export function renderPoolPreview(preview: PoolPreview): string {
  const name = preview.name ?? 'Unnamed pool';
  return [
    `<b>${escapeHtml(name)}</b>`,
    `Address: ${escapeHtml(preview.poolAddress)}`,
    `TVL: ${escapeHtml(formatOptionalMoney(preview.tvlUsd))}`,
    `24h volume: ${escapeHtml(formatOptionalMoney(preview.vol24hUsd))}`,
    `24h fees: ${escapeHtml(formatOptionalMoney(preview.fees24hUsd))}`,
    `Bin step: ${escapeHtml(formatOptionalNumber(preview.binStepBps, ' bps'))}`,
    '',
    'How much would you actually deploy, in USD?',
  ].join('\n');
}

export function renderAddConfirmation(preview: PoolPreview, virtualNavUsd: number): string {
  return [
    '<b>Confirm shadow pool</b>',
    `Pool: ${escapeHtml(preview.name ?? preview.poolAddress.slice(0, 8))}`,
    `Size: ${escapeHtml(formatMoney(virtualNavUsd))}`,
  ].join('\n');
}

/**
 * Render a strictly informational Stage 0 review. The input is a sanitized
 * service DTO, never the raw plan, observed facts, message bytes, or a
 * signature. Buttons are added by the bot only after this review is shown.
 */
export function renderDevnetStage0ReviewCandidate(candidate: DevnetStage0ReviewCandidate): string {
  return [
    '<b>Devnet Stage 0 review - no transaction</b>',
    'This is a disposable test-mint setup for a Devnet proxy test, not a token launch.',
    'Nothing has been approved, signed, broadcast, or moved.',
    '',
    `Run: <code>${escapeHtml(candidate.runId)}</code>`,
    `Project wallet: <code>${escapeHtml(candidate.projectWalletAddress)}</code>`,
    `Disposable mint: <code>${escapeHtml(candidate.disposableMintAddress)}</code>`,
    `Project token account: <code>${escapeHtml(candidate.projectTokenAtaAddress)}</code>`,
    `Test supply: ${escapeHtml(candidate.supplyAtomic)} atomic units (${escapeHtml(String(candidate.tokenDecimals))} decimals)`,
    '',
    '<b>Exactly four proposed setup actions</b>',
    '1. Create the deterministic disposable SPL test mint.',
    '2. Initialize it with six decimals and no freeze authority.',
    "3. Create the project wallet's associated token account.",
    '4. Mint the fixed test supply to that project token account only.',
    '',
    `Reviewed Stage 0 debit: ${escapeHtml(formatLamports(candidate.stage0DebitLamports))}`,
    `Stage 0 ceiling: ${escapeHtml(formatLamports(candidate.maximumStage0DebitLamports))}`,
    `Required retained reserve: ${escapeHtml(formatLamports(candidate.minimumReserveLamports))}`,
    `Projected remaining after the later proxy budget: ${escapeHtml(formatLamports(candidate.projectedRemainingLamports))}`,
    `Review reference: <code>${escapeHtml(shortDigest(candidate.reviewDigest))}</code>`,
    '',
    '<b>Excluded</b>: no pool, position, liquidity deposit, external recipient, withdrawal, cleanup, rebalance, sweep, mainnet, signing, or broadcast.',
    `Review expires: ${escapeHtml(formatTimestamp(candidate.expiresAt))}`,
  ].join('\n');
}

/** Second explicit card: it records a narrow approval and cannot trigger a worker. */
export function renderDevnetStage0ApprovalConfirmation(candidate: DevnetStage0ReviewCandidate): string {
  return [
    '<b>Record one-time Devnet test-mint approval?</b>',
    'This approval applies only to the reviewed four-action Stage 0 setup above.',
    '',
    `Run: <code>${escapeHtml(candidate.runId)}</code>`,
    `Wallet: <code>${escapeHtml(candidate.projectWalletAddress)}</code>`,
    `Expires: ${escapeHtml(formatTimestamp(candidate.expiresAt))}`,
    '',
    'Recording approval does not sign, broadcast, confirm, or move anything. It does not approve pool creation, a position, liquidity, withdrawal, cleanup, or any later step.',
    'A real signature would be a separate future decision and could be broadcastable, so this bot will stop after recording approval.',
  ].join('\n');
}

export function renderDevnetStage0ApprovalReceipt(receipt: DevnetStage0ApprovalReceipt): string {
  return [
    '<b>One-time Stage 0 approval recorded</b>',
    `Approval status: ${escapeHtml(receipt.approvalState)}`,
    `Review reference: <code>${escapeHtml(shortDigest(receipt.reviewDigest))}</code>`,
    '',
    'No transaction has been signed, broadcast, or confirmed. Nothing has moved. This approval does not create a pool, add liquidity, withdraw, rebalance, sweep, or authorize any later stage.',
  ].join('\n');
}

export function renderInitialLiquidityPlan(report: InitialLiquidityPlanningReport): string {
  const plan = report.plan;
  const onePercent = plan.buyer.averageImpactCapacity.find(
    (point) => point.maxAverageImpactBps === 100,
  );
  const capacityRows = plan.buyer.averageImpactCapacity.map((point) => [
    `${numberFormatter.format(point.maxAverageImpactBps / 100)}%`,
    `${numberFormatter.format(point.maxOrderSol)} SOL`,
    point.maxOrderUsd === null ? 'Unavailable' : formatMoney(point.maxOrderUsd),
  ]);
  const durabilityRows = plan.durability.checkpoints.map((point) => [
    `${point.representedPriceChangePct >= 0 ? '+' : ''}${numberFormatter.format(point.representedPriceChangePct)}%`,
    `${numberFormatter.format(point.maxBuyerOrderSol)} SOL`,
    point.insideFundedRange ? 'in' : 'out',
  ]);
  const wideRows = report.strategyDecision.wideComparison.map((candidate) => [
    candidate.distributionShape,
    `${numberFormatter.format(candidate.openingCapacityAtOnePctSol)} SOL`,
    `${numberFormatter.format(candidate.minimumSampledInRangeCapacityAtOnePctSol)} SOL`,
  ]);
  const binStepRows = report.binStepSensitivity.map((candidate) => [
    `${candidate.binStepBps} bps`,
    `-${numberFormatter.format(candidate.downsideCoveragePct)}% / +${numberFormatter.format(candidate.upsideCoveragePct)}%`,
    `${numberFormatter.format(candidate.openingCapacityAtOnePctSol)} SOL`,
  ]);
  return [
    '<b>Initial liquidity plan - read only</b>',
    'This is a planning result, not a launch or transaction.',
    '',
    `Deposit: ${escapeHtml(numberFormatter.format(plan.deposit.tokenAmount))} tokens + ${escapeHtml(numberFormatter.format(plan.deposit.positionSolAmount))} SOL`,
    `Opening price: ${escapeHtml(priceFormatter.format(plan.price.representedPriceSolPerToken))} SOL/token`,
    `Represented FDV: ${escapeHtml(formatOptionalMoney(plan.price.representedFdvUsd))}`,
    `Default recipe: ${escapeHtml(plan.distributionShape)} / ${escapeHtml(String(plan.fundedRange.totalBins))} funded bins`,
    '<b>Selected: Spot / 69</b>: durability-first for a non-rebalancing position.',
    `Pool type: ${escapeHtml(report.defaults.poolType)} (provisional preset not yet verified)`,
    `Price coverage: -${escapeHtml(numberFormatter.format(plan.fundedRange.downsidePct * 100))}% / +${escapeHtml(numberFormatter.format(plan.fundedRange.upsidePct * 100))}%`,
    `Known SDK account rent: ${escapeHtml(numberFormatter.format(plan.creationCost.knownRequiredAccountRentSol))} SOL`,
    `Known wallet minimum: ${escapeHtml(numberFormatter.format(plan.creationCost.minimumWalletSolWithKnownAccountRent))} SOL + unresolved preflight costs`,
    onePercent
      ? `Modeled order capacity at 1% average impact: ${escapeHtml(numberFormatter.format(onePercent.maxOrderSol))} SOL (${escapeHtml(formatOptionalMoney(onePercent.maxOrderUsd))})`
      : '',
    '',
    '<b>Buyer capacity from this position only</b>',
    `<pre>${escapeHtml(plainTable(['Avg impact', 'Order', 'USD'], capacityRows))}</pre>`,
    '<b>1% capacity as price moves</b>',
    `<pre>${escapeHtml(plainTable(['Price', 'Order', 'Range'], durabilityRows))}</pre>`,
    '<b>Wide-shape trade-off at 1% average impact</b>',
    `<pre>${escapeHtml(plainTable(['Shape', 'Opening', 'Min sampled'], wideRows))}</pre>`,
    '<b>Bin-step trade-off â€” modeled, not preset availability</b>',
    `<pre>${escapeHtml(plainTable(['Step', 'Coverage', '1% opening'], binStepRows))}</pre>`,
    escapeHtml(report.strategyDecision.evidenceLimit),
    '<b>Still required</b>',
    ...report.blockers.map((blocker) => `• ${escapeHtml(blocker)}`),
    '',
    'The initial position is marked permanent: the bot will not compound, rebalance, exit, or withdraw it. Founder withdrawal remains available.',
  ].filter((line) => line !== '').join('\n');
}

function formatPoolAge(hours: number | null): string {
  if (hours === null) return 'Unavailable';
  if (hours < 24) return `${numberFormatter.format(hours)} hours`;
  return `${numberFormatter.format(hours / 24)} days`;
}

function formatAllocation(
  allocations: AdditionalLiquidityAnalysisReport['analysis']['recommendations'][number]['allocations'],
): string {
  const rows = allocations.map((allocation) => [
    allocation.label,
    `${numberFormatter.format(allocation.shareBps / 100)}%`,
    `${allocation.distributionShape} ${allocation.totalBins}`,
    formatMoney(allocation.notionalUsd),
  ]);
  return `<pre>${escapeHtml(plainTable(['Position', 'Share', 'Shape/bins', 'Budget'], rows))}</pre>`;
}

/**
 * Human-readable output for the token-mint-only additional-liquidity flow.
 * This consumes a service report only; it contains no action controls or
 * transaction data, keeping the analysis path separate from execution.
 */
/**
 * Copy is fixed per refusal category, because the categories mean different
 * things to a person. Two of them are statements about OUR limits; one is a
 * structural fact about the token; only the custody pair describes power
 * someone else holds over the tokens. Collapsing them into one "blocked" line
 * would tell a user their token is dangerous when the truth is that this build
 * cannot read it.
 *
 * No wording here accuses anyone. The screen proves mechanics and cannot prove
 * intent, so every line describes a capability instead.
 */
const TOKEN_SAFETY_CATEGORY_COPY: Record<string, string> = {
  MINT_UNREADABLE: "I couldn't read this mint account - its extension data is malformed. That is a limitation on my side, not a judgement about the token.",
  TOKEN_TYPE_UNSUPPORTED: "I can't evaluate this token - it uses a Token-2022 extension this build doesn't recognise. That is a limitation on my side, not a judgement about the token.",
  TOKEN_CANNOT_BE_POOLED: 'This token cannot be placed in a liquidity pool.',
  CUSTODY_RISK_ACTIVE: 'Someone else can move or block these tokens right now, without your signature.',
  CUSTODY_RISK_ARMABLE: 'Someone else holds an authority that could be switched on after you deposit.',
};

function renderTokenSafetyLeg(
  label: string,
  leg: TokenSafetyResult,
  lines: string[],
): void {
  if (leg.allowed) return;
  const category = leg.primaryCategory ?? 'TOKEN_CANNOT_BE_POOLED';
  lines.push(
    '',
    `<b>${escapeHtml(label)}</b>: ${escapeHtml(TOKEN_SAFETY_CATEGORY_COPY[category] ?? '')}`,
  );
  for (const refusal of leg.refusalDetails) {
    lines.push(`• ${escapeHtml(refusal.message)}`);
  }
  if (leg.blockedButOverridable) {
    lines.push('You can review and accept these before any deposit; nothing proceeds automatically.');
  }
}

function renderTokenSafety(
  safety: AdditionalLiquidityAnalysisReport['tokenSafety'],
): string[] {
  if (safety === null) return [];
  const lines = ['', '<b>Token safety</b>'];
  const bothAllowed = safety.projectToken.allowed && safety.quoteToken.allowed;
  if (bothAllowed) {
    lines.push(
      `Both legs of the pair were checked on-chain and neither is blocked${
        safety.observedAtSlot === null ? '' : ` (slot ${escapeHtml(String(safety.observedAtSlot))})`
      }.`,
    );
  } else {
    lines.push(
      `Checked both legs of the pair on-chain${
        safety.observedAtSlot === null ? '' : ` at slot ${escapeHtml(String(safety.observedAtSlot))}`
      }.`,
    );
    renderTokenSafetyLeg('Project token', safety.projectToken, lines);
    renderTokenSafetyLeg('Quote token (SOL)', safety.quoteToken, lines);
  }
  const warnings = [
    ...safety.projectToken.warningDetails,
    ...safety.quoteToken.warningDetails,
  ];
  if (warnings.length > 0) {
    lines.push('', '<b>Worth knowing</b>');
    lines.push(...warnings.map((warning) => `• ${escapeHtml(warning.message)}`));
  }
  lines.push('This screen proves what the token can do, not what anyone intends.');
  return lines;
}

function formatBand(band: { low: number; point: number; high: number } | null): string {
  if (band === null) return 'Unavailable';
  return `${numberFormatter.format(band.low)}-${numberFormatter.format(band.high)} (mid ${
    numberFormatter.format(band.point)
  })`;
}

/**
 * The verdict leads, and the band always accompanies the midpoint. Volatility
 * is estimated from a week of candles and fee income does not persist, so a
 * lone number would imply a precision that is not there.
 */
function renderBreakEven(
  breakEven: AdditionalLiquidityAnalysisReport['breakEven'],
): string[] {
  if (breakEven === null) return [];
  const lines = ['', '<b>Break-even check</b>'];
  switch (breakEven.verdict) {
    case 'DO_NOT_LP':
      lines.push("<b>I don't recommend providing liquidity with this token in this pool.</b>");
      break;
    case 'CLEARS_BREAK_EVEN':
      lines.push('<b>CLEARS_BREAK_EVEN</b>: fee income covers divergence loss with margin to spare.');
      break;
    case 'MARGINAL':
      lines.push('<b>MARGINAL</b>: fees cover divergence in the optimistic case but not the pessimistic one.');
      break;
    default:
      lines.push("<b>I can't judge this one.</b> There is not enough reliable data to say.");
      break;
  }
  if (breakEven.coverageRatio !== null) {
    lines.push(
      `Fee income vs divergence loss: ${escapeHtml(formatBand(breakEven.coverageRatio))}. Above ${
        escapeHtml(numberFormatter.format(breakEven.marginFactor))
      } clears the margin.`,
    );
  }
  lines.push(escapeHtml(breakEven.whatWouldHaveToBeTrue));
  if (breakEven.dataQuality.length > 0) {
    lines.push(`Data limits: ${escapeHtml(breakEven.dataQuality.join(', '))}`);
  }
  lines.push('This is a break-even threshold, not a forecast - it says nothing about which way price moves.');
  return lines;
}

export function renderAdditionalLiquidityAnalysis(report: AdditionalLiquidityAnalysisReport): string {
  const { analysis, pool } = report;
  const lines = [
    '<b>Additional liquidity analysis - read only</b>',
    'No transaction was created, signed, or sent. Existing LP positions are untouched.',
    '',
    `Token mint: <code>${escapeHtml(report.tokenMint)}</code>`,
    `Selected SOL pool: <b>${escapeHtml(pool.poolName ?? pool.poolAddress.slice(0, 8))}</b>`,
    `Pool: <code>${escapeHtml(pool.poolAddress)}</code>`,
    `Why selected: ${escapeHtml(pool.selectedBecause)}`,
    `Eligible SOL pools found: ${escapeHtml(String(pool.candidateCount))}${pool.automaticallySelectedFromCloseCandidates ? ' (closest candidates were automatically ranked)' : ''}`,
    `Budget analyzed: ${escapeHtml(formatMoney(report.budgetUsd))}`,
    `TVL: ${escapeHtml(formatMoney(pool.tvlUsd))} · 24h volume: ${escapeHtml(formatMoney(pool.volume24hUsd))} · 24h fees: ${escapeHtml(formatOptionalMoney(pool.fees24hUsd))}`,
    `Bin step: ${escapeHtml(formatOptionalNumber(pool.binStepBps, ' bps'))} · Base fee: ${escapeHtml(formatOptionalNumber(pool.baseFeeBps, ' bps'))} · Pool age: ${escapeHtml(formatPoolAge(pool.poolAgeHours))}`,
    '',
    '<b>Market read</b>',
    `Activity: ${escapeHtml(analysis.market.activity)} · Volatility: ${escapeHtml(analysis.market.volatility)} · Trend: ${escapeHtml(analysis.market.trend)}`,
    `Opening 1% depth: ${escapeHtml(analysis.market.openingDepth)} · Maturity: ${escapeHtml(analysis.market.poolMaturity)} · Confidence: ${escapeHtml(analysis.market.analysisConfidence)}`,
    `Volume / TVL (24h): ${escapeHtml(analysis.market.volumeToTvl24h === null ? 'Unavailable' : `${numberFormatter.format(analysis.market.volumeToTvl24h * 100)}%`)} · Proposed budget / TVL: ${escapeHtml(analysis.market.budgetToTvl === null ? 'Unavailable' : `${numberFormatter.format(analysis.market.budgetToTvl * 100)}%`)}`,
    `Result: <b>${escapeHtml(analysis.status.replaceAll('_', ' '))}</b>`,
  ];

  if (analysis.risks.length > 0) {
    lines.push('', '<b>Review flags</b>');
    lines.push(...analysis.risks.map((risk) =>
      `• ${escapeHtml(risk.severity)} - ${escapeHtml(risk.message)}`,
    ));
  }

  lines.push(...renderTokenSafety(report.tokenSafety));
  lines.push(...renderBreakEven(report.breakEven));

  if (analysis.recommendations.length === 0) {
    lines.push('', '<b>Do not deposit until the blockers above are resolved.</b>');
  } else {
    lines.push('', '<b>Ranked curated add-on strategies</b>');
    for (const recommendation of analysis.recommendations) {
      lines.push(
        '',
        `<b>${escapeHtml(String(recommendation.rank))}. ${escapeHtml(recommendation.name)}</b>: ${escapeHtml(recommendation.summary)}`,
        `Fit: ${escapeHtml(numberFormatter.format(recommendation.fitScore))}/100 · Risk: ${escapeHtml(recommendation.riskLevel)}`,
        formatAllocation(recommendation.allocations),
        `Why it fits: ${escapeHtml(recommendation.rationale.join(' '))}`,
        `Trade-off: ${escapeHtml(recommendation.tradeoff)}`,
      );
    }
  }

  lines.push('', '<b>Known limits</b>');
  lines.push(...report.limitations.map((limitation) => `• ${escapeHtml(limitation)}`));
  lines.push(
    '',
    'This is an analysis only. Nothing was deposited, signed, moved, withdrawn, or changed. Any future liquidity add will be a new, separate position and will not modify your original LP.',
  );
  return lines.join('\n');
}

export function renderPools(pools: PoolSummary[]): string {
  if (pools.length === 0) return 'No pools yet - add one with /add.';

  const rows = pools.map((pool) => [
    pool.label,
    pool.mode,
    formatMoney(pool.virtualNavUsd),
    numberFormatter.format(pool.daysOfData),
  ]);
  return `<b>Pools</b>\n<pre>${escapeHtml(plainTable(['Label', 'Mode', 'Size', 'Days'], rows))}</pre>`;
}

export function renderWhy(report: WhyReport): string {
  const lines = [`<b>Why - ${escapeHtml(report.pool.label)}</b>`, ''];

  if (report.lastNonHold) {
    lines.push(
      `<b>${escapeHtml(report.lastNonHold.kind)}</b>: ${escapeHtml(formatTimestamp(report.lastNonHold.ts))}`,
      ...report.lastNonHold.reasons.map((reason) => `• ${escapeHtml(reason)}`),
      '',
      `Since then: HOLD ×${escapeHtml(String(report.decisions24h.HOLD ?? 0))}`,
    );
    return lines.join('\n');
  }

  lines.push('No non-HOLD decisions yet. The latest tick decided:');
  if (report.latest) {
    lines.push(
      `<b>${escapeHtml(report.latest.kind)}</b>: ${escapeHtml(formatTimestamp(report.latest.ts))}`,
      ...report.latest.reasons.map((reason) => `• ${escapeHtml(reason)}`),
    );
  } else {
    lines.push('No decisions have been recorded yet.');
  }
  return lines.join('\n');
}

const strategyGroups: Array<{
  name: string;
  explanation: string;
  keys: string[];
}> = [
  {
    name: 'rebalance',
    explanation:
      're-centre only when out of range, past the edge, settled, and the fees would repay the cost',
    keys: [
      'oorDwellMin',
      'edgeOvershootPct',
      'settleBandPct',
      'settleMin',
      'costCoverageMultiple',
      'inRangeShareEstimate',
    ],
  },
  {
    name: 'compound',
    explanation: 'fold pending fees back in once they clear the minimum',
    keys: ['minFeesUsd', 'minFeesPctNav'],
  },
  {
    name: 'exit',
    explanation: "leave when the pool's volume/TVL stays under the floor too long",
    keys: ['volTvlFloor', 'volTvlDwellHours'],
  },
  {
    name: 'golive',
    explanation: 'the advisory gate: enough days, a regime change, and beating HODL',
    keys: ['goLiveMinShadowDays', 'goLiveRegimeChangeRatio'],
  },
];

function formatParam(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return 'not set';
  const serialized = JSON.stringify(value);
  return serialized ?? String(value);
}

export function renderStrategy(strategy: StrategyInfo): string {
  const lines = [
    `<b>Strategy v${escapeHtml(String(strategy.version))}</b>`,
    escapeHtml(strategy.note),
    `Published: ${escapeHtml(formatTimestamp(strategy.createdAt))}`,
  ];

  for (const group of strategyGroups) {
    const params = group.keys.map((key) => `${key}: ${formatParam(strategy.params[key])}`).join('\n');
    lines.push(
      '',
      `<b>${escapeHtml(group.name)}</b>: ${escapeHtml(group.explanation)}`,
      `<pre>${escapeHtml(params)}</pre>`,
    );
  }

  return lines.join('\n');
}

export function renderReplay(report: ReplayReport): string {
  if (report.snapshots === 0) {
    return 'No stored snapshots yet - the loop needs to run first.';
  }

  const rows = report.results.map((result) => [
    result.variant,
    `${result.netVsHodlUsd >= 0 ? '+' : ''}${formatMoney(result.netVsHodlUsd)}`,
    formatMoney(result.totalFeesUsd),
    formatMoney(result.totalCostsUsd),
    String(result.rebalances),
    `${numberFormatter.format(result.timeInRange * 100)}%`,
  ]);
  const table = plainTable(['Variant', 'vs HODL', 'Fees', 'Costs', 'Rebal', 'In range'], rows);

  return [
    `<b>Replay - ${escapeHtml(report.pool.label)}</b>`,
    `${escapeHtml(formatTimestamp(report.fromTs))} to ${escapeHtml(formatTimestamp(report.toTs))}`,
    `Snapshots: ${escapeHtml(String(report.snapshots))}`,
    `<pre>${escapeHtml(table)}</pre>`,
  ].join('\n');
}

export function renderVerdict(report: VerdictReport): string {
  const result = report.pass
    ? 'GATE CLEAR - worth discussing next steps.'
    : 'KEEP SHADOWING.';
  return [
    `<b>Verdict - ${escapeHtml(report.pool.label)}</b>`,
    '',
    ...report.lines.map(escapeHtml),
    '',
    `<b>${escapeHtml(result)}</b>`,
  ].join('\n');
}
