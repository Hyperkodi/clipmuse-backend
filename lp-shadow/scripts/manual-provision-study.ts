import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fetchJson, HttpError } from '../src/poller/http.js';
import {
  addedPoolVaultAmounts,
  hasLiquidityInstruction,
  type ProvisionTransaction,
} from '../src/research/initialProvision.js';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const METEORA_API = 'https://dlmm.datapi.meteora.ag';
const RPC = process.env.RESEARCH_SOLANA_RPC_URL?.trim()
  || 'https://api.mainnet.solana.com';
const RPC_INTERVAL_MS = Number(process.env.RESEARCH_RPC_INTERVAL_MS ?? 750);

type Token = { address: string; symbol?: string; total_supply?: number };
type Pool = {
  address: string;
  name: string;
  created_at: number;
  tvl?: number;
  launchpad?: string;
  token_x: Token;
  token_y: Token;
  token_x_amount?: number;
  token_y_amount?: number;
  pool_config?: { bin_step?: number; base_fee_pct?: number };
};
type SignatureRow = { signature: string; blockTime: number | null; err: unknown };
type RpcResponse<T> = { result?: T; error?: { message?: string } };
type DecodedProvision = {
  pool: string;
  name: string;
  tokenMint: string;
  tokenSymbol: string;
  createdAt: string;
  addSignature: string;
  addedAt: string;
  initialSol: number;
  initialTokens: number;
  initialPriceSolPerToken: number | null;
  initialFdvSol: number | null;
  currentTvlUsd: number;
  currentSol: number;
  firstRemovalMinutes: number | null;
  binStepBps: number | null;
  baseFeePct: number | null;
  signaturePages: number;
};

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function integer(value: string | undefined, fallback: number, label: string): number {
  const parsed = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${label} must be a positive integer`);
  return parsed;
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await waitForRpcSlot();
      const response = await fetchJson<RpcResponse<T>>(RPC, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        timeoutMs: 15_000,
      });
      if (response.error || response.result === undefined) {
        throw new Error(response.error?.message ?? `${method} returned no result`);
      }
      return response.result;
    } catch (error) {
      lastError = error;
      if (attempt === 4) throw error;
      const backoff = error instanceof HttpError && error.status === 429
        ? 12_000 * (attempt + 1)
        : 750 * 2 ** attempt;
      await delay(backoff);
    }
  }
  throw lastError;
}

let nextRpcAt = 0;

async function waitForRpcSlot(): Promise<void> {
  const waitMs = Math.max(0, nextRpcAt - Date.now());
  nextRpcAt = Math.max(nextRpcAt, Date.now()) + RPC_INTERVAL_MS;
  if (waitMs > 0) await delay(waitMs);
}

async function discoverManualPools(rawTarget: number): Promise<Pool[]> {
  const rows: Pool[] = [];
  const pageSize = 1_000;
  for (let page = 1; page <= Math.ceil(rawTarget / pageSize); page += 1) {
    const query = new URLSearchParams({
      sort_by: 'pool_created_at:desc',
      page: String(page),
      page_size: String(pageSize),
    });
    const response = await fetchJson<{ data: Pool[] }>(`${METEORA_API}/pools?${query}`, {
      timeoutMs: 30_000,
    });
    rows.push(...response.data);
  }
  const byMint = new Map<string, Pool>();
  for (const pool of rows.slice(0, rawTarget)) {
    if (pool.launchpad?.trim()) continue;
    const mint = pool.token_x.address === SOL_MINT
      ? pool.token_y.address
      : pool.token_y.address === SOL_MINT
        ? pool.token_x.address
        : null;
    if (!mint) continue;
    const existing = byMint.get(mint);
    if (!existing || pool.created_at < existing.created_at) byMint.set(mint, pool);
  }
  return [...byMint.values()].sort((a, b) => a.created_at - b.created_at);
}

async function signaturesToCreation(pool: Pool): Promise<{ rows: SignatureRow[]; pages: number }> {
  const createdSec = Math.floor(pool.created_at / 1_000);
  const rows: SignatureRow[] = [];
  let before: string | undefined;
  for (let page = 1; page <= 3; page += 1) {
    const config: Record<string, unknown> = { limit: 1_000, commitment: 'finalized' };
    if (before) config.before = before;
    const batch = await rpc<SignatureRow[]>('getSignaturesForAddress', [pool.address, config]);
    rows.push(...batch.filter((row) => row.err === null));
    const oldest = batch.at(-1);
    if (!oldest || batch.length < 1_000 || (oldest.blockTime ?? Infinity) <= createdSec + 60) {
      return { rows, pages: page };
    }
    before = oldest.signature;
  }
  return { rows, pages: 3 };
}

async function decodePool(pool: Pool): Promise<DecodedProvision> {
  const history = await signaturesToCreation(pool);
  const createdSec = Math.floor(pool.created_at / 1_000);
  const early = history.rows
    .filter((row) => row.blockTime !== null && row.blockTime >= createdSec - 60)
    .sort((a, b) => a.blockTime! - b.blockTime!)
    .slice(0, 12);
  let addition: { row: SignatureRow; transaction: ProvisionTransaction } | null = null;
  let firstRemovalMinutes: number | null = null;
  for (const row of early) {
    const transaction = await rpc<ProvisionTransaction | null>('getTransaction', [
      row.signature,
      { encoding: 'jsonParsed', commitment: 'finalized', maxSupportedTransactionVersion: 0 },
    ]);
    if (!transaction) continue;
    if (!addition && hasLiquidityInstruction(transaction, 'ADD')) {
      addition = { row, transaction };
      continue;
    }
    if (addition && hasLiquidityInstruction(transaction, 'REMOVE')) {
      firstRemovalMinutes = ((row.blockTime ?? createdSec) - (addition.row.blockTime ?? createdSec)) / 60;
      break;
    }
  }
  if (!addition) throw new Error('no early AddLiquidity instruction found');
  const amounts = addedPoolVaultAmounts(addition.transaction, pool.address);
  const initialSol = amounts.find((amount) => amount.mint === SOL_MINT)?.amount ?? 0;
  const tokenAmount = amounts.find((amount) => amount.mint !== SOL_MINT);
  if (!(initialSol > 0) && !tokenAmount) throw new Error('add transaction had no positive pool vault deltas');
  const token = pool.token_x.address === SOL_MINT ? pool.token_y : pool.token_x;
  const currentSol = pool.token_x.address === SOL_MINT
    ? Number(pool.token_x_amount ?? 0)
    : Number(pool.token_y_amount ?? 0);
  const initialTokens = tokenAmount?.amount ?? 0;
  const initialPrice = initialSol > 0 && initialTokens > 0 ? initialSol / initialTokens : null;
  return {
    pool: pool.address,
    name: pool.name,
    tokenMint: token.address,
    tokenSymbol: token.symbol ?? '',
    createdAt: new Date(pool.created_at).toISOString(),
    addSignature: addition.row.signature,
    addedAt: new Date((addition.row.blockTime ?? createdSec) * 1_000).toISOString(),
    initialSol,
    initialTokens,
    initialPriceSolPerToken: initialPrice,
    initialFdvSol: initialPrice !== null && token.total_supply
      ? initialPrice * token.total_supply
      : null,
    currentTvlUsd: Number(pool.tvl ?? 0),
    currentSol,
    firstRemovalMinutes,
    binStepBps: pool.pool_config?.bin_step ?? null,
    baseFeePct: pool.pool_config?.base_fee_pct ?? null,
    signaturePages: history.pages,
  };
}

function quantile(values: number[], probability: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * probability;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  if (lower === upper) return sorted[lower]!;
  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (index - lower);
}

function summary(rows: DecodedProvision[], attempted: number, failures: Record<string, number>) {
  const sol = rows.map((row) => row.initialSol);
  const twoSided = rows.filter((row) => row.initialSol > 0 && row.initialTokens > 0);
  const twoSidedSol = twoSided.map((row) => row.initialSol);
  const removals = rows.filter((row) => row.firstRemovalMinutes !== null);
  return {
    attempted,
    decoded: rows.length,
    twoSided: twoSided.length,
    oneSided: rows.length - twoSided.length,
    removalObservedInFirst12EarlyTransactions: removals.length,
    removalWithin10Minutes: removals.filter((row) => row.firstRemovalMinutes! <= 10).length,
    removalWithin60Minutes: removals.filter((row) => row.firstRemovalMinutes! <= 60).length,
    initialSol: {
      minimum: quantile(sol, 0),
      p10: quantile(sol, 0.1),
      p25: quantile(sol, 0.25),
      median: quantile(sol, 0.5),
      p75: quantile(sol, 0.75),
      p90: quantile(sol, 0.9),
      maximum: quantile(sol, 1),
    },
    twoSidedInitialSol: {
      minimum: quantile(twoSidedSol, 0),
      p25: quantile(twoSidedSol, 0.25),
      median: quantile(twoSidedSol, 0.5),
      p75: quantile(twoSidedSol, 0.75),
      maximum: quantile(twoSidedSol, 1),
    },
    currentTvlZero: rows.filter((row) => row.currentTvlUsd <= 0).length,
    currentTvlAtLeast1k: rows.filter((row) => row.currentTvlUsd >= 1_000).length,
    currentTvlAtLeast10k: rows.filter((row) => row.currentTvlUsd >= 10_000).length,
    failures,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      target: { type: 'string', default: '400' },
      discovery: { type: 'string', default: '15000' },
      output: { type: 'string', default: 'research/manual-provision-sample.json' },
    },
  });
  const target = integer(values.target, 400, 'target');
  const rawTarget = integer(values.discovery, 15_000, 'discovery');
  const candidates = await discoverManualPools(rawTarget);
  process.stdout.write(`${candidates.length} distinct manual SOL candidates discovered\n`);
  const selectedCount = Math.min(target, candidates.length);
  const selected = Array.from({ length: selectedCount }, (_, index) =>
    candidates[Math.min(
      candidates.length - 1,
      Math.floor(((index + 0.5) * candidates.length) / selectedCount),
    )]!,
  );
  const decoded: DecodedProvision[] = [];
  const failures: Record<string, number> = {};
  const concurrency = 2;
  for (let cursor = 0; cursor < selected.length; cursor += concurrency) {
    const batch = selected.slice(cursor, cursor + concurrency);
    const results = await Promise.allSettled(batch.map(decodePool));
    results.forEach((result) => {
      if (result.status === 'fulfilled') decoded.push(result.value);
      else {
        const reason = (result.reason instanceof Error ? result.reason.message : String(result.reason))
          .replace(/\d+/g, '#')
          .slice(0, 160);
        failures[reason] = (failures[reason] ?? 0) + 1;
      }
    });
    if (cursor % 20 === 0) {
      process.stdout.write(`decoded ${decoded.length}/${Math.min(cursor + concurrency, selected.length)}\n`);
    }
    await delay(400);
  }
  const report = {
    generatedAt: new Date().toISOString(),
    evidence: 'SOLANA_FINALIZED_TRANSACTION_HISTORY_AND_METEORA_POOL_METADATA',
    rpcEndpoint: new URL(RPC).origin,
    rawPoolsScanned: rawTarget,
    manualCandidates: candidates.length,
    selection: 'newest distinct manual/unlabelled SOL pairs, one earliest pool per token mint',
    summary: summary(decoded, selected.length, failures),
    rows: decoded.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    limitations: [
      'Manual/unlabelled is an API classification and does not prove this was the token canonical launch.',
      'The first AddLiquidity transaction defines initial provision; later initial-team positions are not aggregated.',
      'Removal timing is searched only in the first 12 successful transactions near pool creation.',
      'Current SOL reserve changes through swaps as well as liquidity operations and is not a retention measure.',
      'Public RPC history and jsonParsed transaction availability can exclude otherwise valid pools.',
    ],
  };
  const output = resolve(values.output!);
  await mkdir(dirname(output), { recursive: true });
  await writeFile(output, `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', flag: 'w' });
  process.stdout.write(`MANUAL_PROVISION_RESULT\n${JSON.stringify({
    output,
    manualCandidates: report.manualCandidates,
    summary: report.summary,
    limitations: report.limitations,
  }, null, 2)}\n`);
}

await main();
