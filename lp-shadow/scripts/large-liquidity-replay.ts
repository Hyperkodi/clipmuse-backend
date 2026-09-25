import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { loadRawConfig, toParams } from '../src/config.js';
import { fetchJson, HttpError } from '../src/poller/http.js';
import { fetchPoolOhlcvRange } from '../src/poller/meteoraApi.js';
import { BINS_PER_CLASSIC_POSITION } from '../src/poller/sdkConstants.js';
import {
  evaluateInitialLiquidityCandidate,
  fillOhlcvGaps,
  historicalScenarioFromOhlcv,
  initialLiquidityCandidates,
  initialLiquidityInventoryPolicy,
  runInitialLiquidityCandidate,
  selectInitialLiquidityOptions,
  type InitialLiquidityCandidate,
  type InitialLiquidityScore,
  type StrategyScenario,
} from '../src/strategy/index.js';
import type { Params } from '../src/types.js';
import { buyDepthWithinPriceImpact, openPosition } from '../src/virtual/position.js';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const API_BASE = 'https://dlmm.datapi.meteora.ag';
const HOUR = 3_600;

type ListedToken = { address: string; symbol?: string };
type ListedPool = {
  address: string;
  name: string;
  created_at: number;
  tvl?: number;
  launchpad?: string;
  token_x: ListedToken;
  token_y: ListedToken;
  pool_config: { bin_step: number; base_fee_pct: number };
};
type PoolPage = { data: ListedPool[] };
type LoadedPath = {
  pool: ListedPool;
  tokenMint: string;
  launchpad: string;
  observedCandles: number;
  scenario: StrategyScenario;
  capturedReturnPct: number;
};
type FailedPath = { address: string; reason: string };

function numeric(value: string | undefined, fallback: number, label: string): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${label} must be a positive integer`);
  return parsed;
}

function positiveNumber(value: string | undefined, fallback: number, label: string): number {
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`${label} must be a positive number`);
  return parsed;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function discoverPools(rawTarget: number): Promise<ListedPool[]> {
  const pageSize = 1_000;
  const pages = Math.ceil(rawTarget / pageSize);
  const rows: ListedPool[] = [];
  for (let page = 1; page <= pages; page += 1) {
    const query = new URLSearchParams({
      sort_by: 'pool_created_at:desc',
      page: String(page),
      page_size: String(pageSize),
    });
    const response = await fetchJson<PoolPage>(`${API_BASE}/pools?${query}`, { timeoutMs: 30_000 });
    rows.push(...response.data);
    process.stdout.write(`discovery ${Math.min(rows.length, rawTarget)}/${rawTarget}\n`);
  }
  return rows.slice(0, rawTarget);
}

function distinctSolCandidates(rows: ListedPool[], lookbackDays: number): ListedPool[] {
  const now = Date.now();
  const minimumCreatedAt = now - lookbackDays * 24 * HOUR * 1_000;
  const maximumCreatedAt = now - 72 * HOUR * 1_000;
  const byMint = new Map<string, ListedPool>();
  for (const pool of rows) {
    if (
      pool.created_at < minimumCreatedAt ||
      pool.created_at > maximumCreatedAt ||
      !(pool.pool_config?.bin_step > 0) ||
      pool.pool_config?.base_fee_pct === undefined
    ) continue;
    const tokenMint = pool.token_x.address === SOL_MINT
      ? pool.token_y.address
      : pool.token_y.address === SOL_MINT
        ? pool.token_x.address
        : null;
    if (!tokenMint || tokenMint === SOL_MINT) continue;
    const existing = byMint.get(tokenMint);
    if (!existing || pool.created_at < existing.created_at) byMint.set(tokenMint, pool);
  }
  return [...byMint.values()].sort((a, b) => a.created_at - b.created_at);
}

async function withRetry<T>(task: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await task();
    } catch (error) {
      lastError = error;
      const retryable = !(error instanceof HttpError) || error.status === 429 || (error.status ?? 0) >= 500;
      if (!retryable || attempt === 3) throw error;
      await delay(500 * 2 ** attempt);
    }
  }
  throw lastError;
}

async function loadPath(pool: ListedPool): Promise<LoadedPath> {
  const start = Math.floor(pool.created_at / 1_000 / HOUR) * HOUR;
  const end = start + 72 * HOUR;
  const observed = await withRetry(() => fetchPoolOhlcvRange(pool.address, '1h', start, end));
  if (observed.length < 6) throw new Error(`only ${observed.length} observed hourly candles`);
  const candles = fillOhlcvGaps(observed, start, end, HOUR);
  if (candles.length < 21) throw new Error(`only ${candles.length} replay candles after gap fill`);
  const scenario = historicalScenarioFromOhlcv(pool.name, candles, {
    binStepBps: pool.pool_config.bin_step,
  }, {
    modeledTvlUsd: 100_000,
    baseFeePct: pool.pool_config.base_fee_pct,
    virtualRangeBins: BINS_PER_CLASSIC_POSITION - 1,
    swapFallbackImpactBps: 50,
  });
  const first = candles[0]!.close;
  const last = candles.at(-1)!.close;
  return {
    pool,
    tokenMint: pool.token_x.address === SOL_MINT ? pool.token_y.address : pool.token_x.address,
    launchpad: pool.launchpad?.trim() || 'manual/unlabelled',
    observedCandles: observed.length,
    scenario,
    capturedReturnPct: (last / first - 1) * 100,
  };
}

function systematicOrder<T>(rows: T[]): T[] {
  const evens = rows.filter((_, index) => index % 2 === 0);
  const odds = rows.filter((_, index) => index % 2 === 1).reverse();
  return evens.concat(odds);
}

async function loadQualifiedPaths(
  candidates: ListedPool[],
  target: number,
): Promise<{ loaded: LoadedPath[]; failed: FailedPath[] }> {
  const loaded: LoadedPath[] = [];
  const failed: FailedPath[] = [];
  const queue = systematicOrder(candidates);
  const concurrency = 10;
  for (let cursor = 0; cursor < queue.length && loaded.length < target; cursor += concurrency) {
    const batch = queue.slice(cursor, cursor + concurrency);
    const results = await Promise.allSettled(batch.map(loadPath));
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') loaded.push(result.value);
      else failed.push({
        address: batch[index]!.address,
        reason: result.reason instanceof Error ? result.reason.message : String(result.reason),
      });
    });
    if ((cursor / concurrency) % 10 === 0) {
      process.stdout.write(`history ${loaded.length}/${target} qualified; ${failed.length} unavailable\n`);
    }
    await delay(400);
  }
  return { loaded: loaded.slice(0, target).sort((a, b) => a.pool.created_at - b.pool.created_at), failed };
}

function scoreSummary(score: InitialLiquidityScore) {
  return {
    candidate: score.candidate,
    scenarioCount: score.scenarioCount,
    averageNetVsHodlUsd: score.averageNetVsHodlUsd,
    medianNetVsHodlUsd: score.medianNetVsHodlUsd,
    worstNetVsHodlUsd: score.worstNetVsHodlUsd,
    averageMaxDrawdownPct: score.averageMaxDrawdownPct,
    averageFeesUsd: score.averageFeesUsd,
    averageTimeInRange: score.averageTimeInRange,
    averageInitialBuyerDepth1PctUsd: score.averageInitialBuyerDepth1PctUsd,
    averageBuyerDepth1PctUsd: score.averageBuyerDepth1PctUsd,
    averageBuyerFillRate: score.averageBuyerFillRate,
    averageBuyerSlippageBps: score.averageBuyerSlippageBps,
  };
}

function countBy(rows: LoadedPath[], key: (row: LoadedPath) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) counts[key(row)] = (counts[key(row)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort((a, b) => b[1] - a[1]));
}

function outcome(row: LoadedPath): string {
  if (row.capturedReturnPct <= -50) return 'CRASH_50_PLUS';
  if (row.capturedReturnPct >= 100) return 'GAIN_100_PLUS';
  return 'MIDDLE';
}

function average(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1]! + sorted[middle]!) / 2
    : sorted[middle]!;
}

function compositeScore(
  baseline: Params,
  paths: LoadedPath[],
  components: { candidate: InitialLiquidityCandidate; share: number }[],
) {
  const componentRuns = components.map(({ candidate, share }) => {
    const params = { ...baseline, virtualNavUsd: baseline.virtualNavUsd * share };
    return {
      candidate,
      share,
      params,
      results: runInitialLiquidityCandidate(params, paths.map((path) => path.scenario), candidate),
    };
  });
  const net = paths.map((_, index) => componentRuns.reduce(
    (sum, component) => sum + component.results[index]!.replay.netVsHodlUsd,
    0,
  ));
  const scenarioMetric = (select: (run: typeof componentRuns[number]['results'][number]['replay']) => number) =>
    paths.map((_, index) => componentRuns.reduce(
      (sum, component) => sum + select(component.results[index]!.replay),
      0,
    ));
  const weightedScenarioMetric = (
    select: (run: typeof componentRuns[number]['results'][number]['replay']) => number,
  ) => paths.map((_, index) => componentRuns.reduce(
    (sum, component) => sum + component.share * select(component.results[index]!.replay),
    0,
  ));
  const initialDepth = paths.map((path) => componentRuns.reduce((sum, component) => {
    const snapshot = path.scenario.snapshots[0]!.snapshot;
    const half = Math.floor(component.candidate.totalBins / 2);
    const position = openPosition(
      snapshot,
      snapshot.activeBinId - half,
      snapshot.activeBinId + half,
      component.params.virtualNavUsd,
      component.candidate.distributionShape,
      initialLiquidityInventoryPolicy(component.candidate.inventory),
    );
    return sum + buyDepthWithinPriceImpact(position, snapshot, 100);
  }, 0));
  return {
    name: components.map((component) =>
      `${Math.round(component.share * 100)}% ${component.candidate.name}`).join(' + '),
    scenarioCount: paths.length,
    averageNetVsHodlUsd: average(net),
    medianNetVsHodlUsd: median(net),
    worstNetVsHodlUsd: Math.min(...net),
    averageComponentWeightedMaxDrawdownPct: average(weightedScenarioMetric(
      (run) => run.maxDrawdownPct,
    )),
    averageFeesUsd: average(scenarioMetric((run) => run.totalFeesUsd)),
    averageComponentWeightedTimeInRange: average(weightedScenarioMetric(
      (run) => run.timeInRange,
    )),
    averageInitialBuyerDepth1PctUsd: average(initialDepth),
    averageBuyerDepth1PctUsd: average(scenarioMetric((run) => run.averageBuyDepth1PctUsd)),
    averageProportionallyRoutedBuyerFillRate: average(weightedScenarioMetric(
      (run) => run.buyerOrderFillRate,
    )),
    averageProportionallyRoutedBuyerSlippageBps: average(weightedScenarioMetric(
      (run) => run.averageBuyerSlippageBps,
    )),
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      target: { type: 'string', default: '2000' },
      discovery: { type: 'string', default: '15000' },
      'lookback-days': { type: 'string', default: '120' },
      'virtual-nav-usd': { type: 'string' },
      output: { type: 'string', default: 'research/large-liquidity-replay.json' },
    },
  });
  const target = numeric(values.target, 2_000, 'target');
  const rawTarget = numeric(values.discovery, 15_000, 'discovery');
  const lookbackDays = numeric(values['lookback-days'], 120, 'lookback-days');
  const discovered = await discoverPools(rawTarget);
  const candidates = distinctSolCandidates(discovered, lookbackDays);
  process.stdout.write(`${candidates.length} distinct mature SOL candidates\n`);
  const { loaded, failed } = await loadQualifiedPaths(candidates, target);
  if (loaded.length < target) {
    process.stdout.write(`warning: only ${loaded.length}/${target} candidates had usable first-72h history\n`);
  }
  if (loaded.length < Math.min(100, target)) {
    throw new Error(`only ${loaded.length} historical paths qualified`);
  }

  const trainingEnd = Math.floor(loaded.length * 0.6);
  const validationEnd = trainingEnd + Math.floor(loaded.length * 0.2);
  const training = loaded.slice(0, trainingEnd);
  const validation = loaded.slice(trainingEnd, validationEnd);
  const holdout = loaded.slice(validationEnd);
  const baseParams = toParams(loadRawConfig('config/default.toml'), BINS_PER_CLASSIC_POSITION);
  const params = {
    ...baseParams,
    virtualNavUsd: positiveNumber(
      values['virtual-nav-usd'],
      baseParams.virtualNavUsd,
      'virtual-nav-usd',
    ),
  };
  const candidatesToTest = initialLiquidityCandidates().filter((row) => row.inventory === 'BALANCED');
  const evaluate = (paths: LoadedPath[]) => candidatesToTest.map((candidate) =>
    evaluateInitialLiquidityCandidate(params, paths.map((path) => path.scenario), candidate));
  const trainingScores = evaluate(training);
  const validationScores = evaluate(validation);
  const holdoutScores = evaluate(holdout);
  const byCandidateName = new Map(candidatesToTest.map((candidate) => [candidate.name, candidate]));
  const composite = {
    training: compositeScore(params, training, [
      { candidate: byCandidateName.get('spot_balanced_69bins')!, share: 0.8 },
      { candidate: byCandidateName.get('curve_balanced_15bins')!, share: 0.2 },
    ]),
    validation: compositeScore(params, validation, [
      { candidate: byCandidateName.get('spot_balanced_69bins')!, share: 0.8 },
      { candidate: byCandidateName.get('curve_balanced_15bins')!, share: 0.2 },
    ]),
    holdout: compositeScore(params, holdout, [
      { candidate: byCandidateName.get('spot_balanced_69bins')!, share: 0.8 },
      { candidate: byCandidateName.get('curve_balanced_15bins')!, share: 0.2 },
    ]),
  };
  const selected = selectInitialLiquidityOptions(trainingScores);
  const byName = (scores: InitialLiquidityScore[]) => new Map(
    scores.map((score) => [score.candidate.name, score]),
  );
  const validationByName = byName(validationScores);
  const holdoutByName = byName(holdoutScores);
  const selectedResults = Object.fromEntries(Object.entries(selected).map(([objective, score]) => [
    objective,
    {
      training: scoreSummary(score),
      validation: scoreSummary(validationByName.get(score.candidate.name)!),
      holdout: scoreSummary(holdoutByName.get(score.candidate.name)!),
    },
  ]));
  const oldest = loaded[0]!.pool.created_at;
  const newest = loaded.at(-1)!.pool.created_at;
  const report = {
    generatedAt: new Date().toISOString(),
    evidence: 'PUBLIC_METEORA_DLMM_API_FIRST_72H_1H_OHLCV',
    requested: { rawTarget, target, lookbackDays },
    assumptions: {
      virtualPositionUsd: params.virtualNavUsd,
      modeledPoolTvlUsd: 100_000,
    },
    discovery: {
      rawPools: discovered.length,
      distinctMatureSolCandidates: candidates.length,
      qualifiedPaths: loaded.length,
      unavailablePaths: failed.length,
      oldestQualified: new Date(oldest).toISOString(),
      newestQualified: new Date(newest).toISOString(),
      launchpads: countBy(loaded, (row) => row.launchpad),
      outcomes: countBy(loaded, outcome),
      missingReasons: Object.fromEntries(
        Object.entries(failed.reduce<Record<string, number>>((counts, row) => {
          const reason = row.reason.replace(/\d+/g, '#').slice(0, 120);
          counts[reason] = (counts[reason] ?? 0) + 1;
          return counts;
        }, {})).sort((a, b) => b[1] - a[1]).slice(0, 10),
      ),
    },
    split: { training: training.length, validation: validation.length, holdout: holdout.length },
    testedCandidates: candidatesToTest.length,
    selectedResults,
    composite,
    allHoldoutScores: holdoutScores.map(scoreSummary),
    limitations: [
      'The replay sample contains Meteora DLMM pools only; it is not a cross-protocol population estimate.',
      'Pool origin labels describe token provenance and do not prove this DLMM was the canonical launch pool.',
      'OHLCV price and volume are historical; historical TVL and per-bin state are unavailable.',
      'Every strategy uses the same modeled position size and pool TVL to isolate distribution behavior.',
      'At least six observed hourly candles and 21 replay candles are required, so no-history launches are counted as unavailable rather than replayed.',
      'Composite drawdown and time-in-range are capital-weighted component metrics; exact combined-path drawdown would require a shared per-tick equity curve.',
    ],
  };
  const output = resolve(values.output!);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', flag: 'w' });
  process.stdout.write(`RESEARCH_RESULT_JSON\n${JSON.stringify({
    output,
    discovery: report.discovery,
    split: report.split,
    testedCandidates: report.testedCandidates,
    selectedResults: report.selectedResults,
    composite: report.composite,
    limitations: report.limitations,
  }, null, 2)}\n`);
}

await main();
