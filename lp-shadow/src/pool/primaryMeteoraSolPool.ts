/**
 * Resolve a project-token mint to one active, supported Meteora DLMM SOL pool.
 *
 * This module is deliberately read-only.  It only reads Meteora's public data
 * API and ranks the returned pools; it never constructs a transaction or
 * touches a wallet.  Keeping the API source behind an interface also lets the
 * service test and preview the exact selection decision without a network
 * dependency.
 */
import { PublicKey } from '@solana/web3.js';
import { SOL_MINT } from '../poller/jupiter.js';
import { fetchJson } from '../poller/http.js';
import { meteoraApiBase } from '../poller/meteoraApi.js';

type TimeBuckets = Partial<Record<'30m' | '1h' | '2h' | '4h' | '12h' | '24h', number>>;

/** The fields from Meteora's DLMM pool-list API used for eligibility and ranking. */
export type MeteoraDlmmPoolListing = {
  address: string;
  name?: string;
  created_at?: number;
  tvl?: number;
  current_price?: number;
  is_blacklisted?: boolean;
  volume?: TimeBuckets;
  fees?: TimeBuckets;
  pool_config?: { bin_step?: number; base_fee_pct?: number; max_fee_pct?: number };
  token_x?: { address?: string; symbol?: string; decimals?: number };
  token_y?: { address?: string; symbol?: string; decimals?: number };
};

type PoolPage = {
  data?: MeteoraDlmmPoolListing[];
  current_page?: number;
  pages?: number;
};

/** A read-only source of all candidate DLMM pools for one mint. */
export interface MeteoraDlmmPoolSource {
  findPoolsForToken(tokenMint: string): Promise<readonly MeteoraDlmmPoolListing[]>;
}

export type PrimaryMeteoraSolPoolPolicy = {
  /**
   * Empty pools are never useful to the add-liquidity analyzer.  The small
   * defaults reject empty/stale records without imposing a capital policy on
   * the caller; the strategy analyzer can apply stricter thresholds later.
   */
  minimumTvlUsd?: number;
  minimumVolume24hUsd?: number;
  /**
   * Ask for a user-visible pool choice when the top two relative activity
   * scores are this many points or closer.  Scores are on a 0..100 scale.
   */
  ambiguityScoreDelta?: number;
};

const DEFAULT_POLICY: Required<PrimaryMeteoraSolPoolPolicy> = {
  minimumTvlUsd: 1,
  minimumVolume24hUsd: 1,
  ambiguityScoreDelta: 8,
};

export type MeteoraSolPoolMetrics = {
  tvlUsd: number;
  volume24hUsd: number;
  fees24hUsd: number | null;
  binStepBps: number;
  currentPrice: number;
  createdAtMs: number | null;
  baseFeePct: number | null;
};

export type EligibleMeteoraSolPool = {
  poolAddress: string;
  poolName: string | null;
  tokenMint: string;
  /** Which on-chain side is the project token, useful when building a position. */
  projectTokenSide: 'X' | 'Y';
  metrics: MeteoraSolPoolMetrics;
  /** Relative score among the eligible pools found for this mint (0..100). */
  selectionScore: number;
};

export type RejectedMeteoraSolPool = {
  poolAddress: string;
  reason:
    | 'DUPLICATE'
    | 'NOT_SOL_PAIR'
    | 'BLACKLISTED'
    | 'INVALID_POOL_CONFIG'
    | 'NO_RELIABLE_PRICE'
    | 'INSUFFICIENT_TVL'
    | 'INACTIVE_24H';
};

export type PrimaryMeteoraSolPoolResolution = {
  tokenMint: string;
  selected: EligibleMeteoraSolPool;
  candidateCount: number;
  /**
   * Human-readable and deterministic: the service may show this verbatim, or
   * replace it with a richer explanation from the later strategy analyzer.
   */
  selectionReason: string;
  /** All eligible candidates, ranked best first, for an advanced override/UI. */
  candidates: EligibleMeteoraSolPool[];
  rejected: RejectedMeteoraSolPool[];
};

export type MeteoraSolPoolResolutionErrorCode =
  | 'INVALID_TOKEN_MINT'
  | 'UNSUPPORTED_TOKEN_MINT'
  | 'NO_ELIGIBLE_METEORA_SOL_POOL'
  | 'AMBIGUOUS_METEORA_SOL_POOL';

/**
 * Expected resolver outcomes that a service can map to a friendly user
 * response.  Ambiguity carries the ranked candidates so the UI can offer the
 * two close pools without asking the user to discover a pair address.
 */
export class MeteoraSolPoolResolutionError extends Error {
  constructor(
    readonly code: MeteoraSolPoolResolutionErrorCode,
    message: string,
    readonly tokenMint: string,
    readonly candidates: EligibleMeteoraSolPool[] = [],
    readonly rejected: RejectedMeteoraSolPool[] = [],
  ) {
    super(message);
    this.name = 'MeteoraSolPoolResolutionError';
  }
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function positiveNumber(value: unknown): value is number {
  return finiteNumber(value) && value > 0;
}

function resolvePolicy(policy: PrimaryMeteoraSolPoolPolicy): Required<PrimaryMeteoraSolPoolPolicy> {
  const merged = { ...DEFAULT_POLICY, ...policy };
  if (!finiteNumber(merged.minimumTvlUsd) || merged.minimumTvlUsd < 0) {
    throw new Error('minimumTvlUsd must be a finite number greater than or equal to zero');
  }
  if (!finiteNumber(merged.minimumVolume24hUsd) || merged.minimumVolume24hUsd < 0) {
    throw new Error('minimumVolume24hUsd must be a finite number greater than or equal to zero');
  }
  if (!finiteNumber(merged.ambiguityScoreDelta) || merged.ambiguityScoreDelta < 0) {
    throw new Error('ambiguityScoreDelta must be a finite number greater than or equal to zero');
  }
  return merged;
}

function canonicalTokenMint(tokenMint: string): string {
  const trimmed = tokenMint.trim();
  try {
    return new PublicKey(trimmed).toBase58();
  } catch {
    throw new MeteoraSolPoolResolutionError(
      'INVALID_TOKEN_MINT',
      'That is not a valid Solana token mint address.',
      trimmed,
    );
  }
}

function metricsFrom(
  listing: MeteoraDlmmPoolListing,
  tokenMint: string,
): { candidate: Omit<EligibleMeteoraSolPool, 'selectionScore'> } | { rejected: RejectedMeteoraSolPool } {
  const poolAddress = listing.address;
  const x = listing.token_x?.address;
  const y = listing.token_y?.address;
  const projectTokenSide = x === tokenMint && y === SOL_MINT
    ? 'X'
    : y === tokenMint && x === SOL_MINT
      ? 'Y'
      : null;
  if (!projectTokenSide) return { rejected: { poolAddress, reason: 'NOT_SOL_PAIR' } };
  if (listing.is_blacklisted === true) return { rejected: { poolAddress, reason: 'BLACKLISTED' } };

  const binStepBps = listing.pool_config?.bin_step;
  if (typeof binStepBps !== 'number' || !Number.isInteger(binStepBps) || binStepBps <= 0) {
    return { rejected: { poolAddress, reason: 'INVALID_POOL_CONFIG' } };
  }
  const currentPrice = listing.current_price;
  if (!positiveNumber(currentPrice)) {
    return { rejected: { poolAddress, reason: 'NO_RELIABLE_PRICE' } };
  }
  const tvlUsd = listing.tvl;
  if (!positiveNumber(tvlUsd)) {
    return { rejected: { poolAddress, reason: 'INSUFFICIENT_TVL' } };
  }
  const volume24hUsd = listing.volume?.['24h'];
  if (!finiteNumber(volume24hUsd) || volume24hUsd < 0) {
    return { rejected: { poolAddress, reason: 'INACTIVE_24H' } };
  }

  return {
    candidate: {
      poolAddress,
      poolName: listing.name?.trim() || null,
      tokenMint,
      projectTokenSide,
      metrics: {
        tvlUsd,
        volume24hUsd,
        fees24hUsd: finiteNumber(listing.fees?.['24h']) && listing.fees['24h'] >= 0
          ? listing.fees['24h']
          : null,
        binStepBps,
        currentPrice,
        createdAtMs: finiteNumber(listing.created_at) && listing.created_at >= 0
          ? listing.created_at
          : null,
        baseFeePct: finiteNumber(listing.pool_config?.base_fee_pct)
          ? listing.pool_config.base_fee_pct
          : null,
      },
    },
  };
}

/**
 * Pure selection half of the resolver.  It only examines supplied listings,
 * making its ranking repeatable in tests and suitable for a later cached
 * source.  The score is relative to pools for this one token: liquidity is
 * weighted most heavily, then 24h volume, then fees.
 */
export function rankEligibleMeteoraSolPools(
  tokenMint: string,
  listings: readonly MeteoraDlmmPoolListing[],
  policy: PrimaryMeteoraSolPoolPolicy = {},
): { candidates: EligibleMeteoraSolPool[]; rejected: RejectedMeteoraSolPool[] } {
  const rules = resolvePolicy(policy);
  const candidates: Array<Omit<EligibleMeteoraSolPool, 'selectionScore'>> = [];
  const rejected: RejectedMeteoraSolPool[] = [];
  const seen = new Set<string>();

  for (const listing of listings) {
    if (seen.has(listing.address)) {
      rejected.push({ poolAddress: listing.address, reason: 'DUPLICATE' });
      continue;
    }
    seen.add(listing.address);

    const result = metricsFrom(listing, tokenMint);
    if ('rejected' in result) {
      rejected.push(result.rejected);
      continue;
    }
    if (result.candidate.metrics.tvlUsd < rules.minimumTvlUsd) {
      rejected.push({ poolAddress: listing.address, reason: 'INSUFFICIENT_TVL' });
      continue;
    }
    if (result.candidate.metrics.volume24hUsd < rules.minimumVolume24hUsd) {
      rejected.push({ poolAddress: listing.address, reason: 'INACTIVE_24H' });
      continue;
    }
    candidates.push(result.candidate);
  }

  const totalTvl = candidates.reduce((sum, candidate) => sum + candidate.metrics.tvlUsd, 0);
  const totalVolume = candidates.reduce((sum, candidate) => sum + candidate.metrics.volume24hUsd, 0);
  const totalFees = candidates.reduce(
    (sum, candidate) => sum + (candidate.metrics.fees24hUsd ?? 0),
    0,
  );
  const withScores = candidates.map((candidate) => {
    const score =
      (totalTvl > 0 ? 55 * candidate.metrics.tvlUsd / totalTvl : 0) +
      (totalVolume > 0 ? 35 * candidate.metrics.volume24hUsd / totalVolume : 0) +
      (totalFees > 0 ? 10 * (candidate.metrics.fees24hUsd ?? 0) / totalFees : 0);
    return { ...candidate, selectionScore: score };
  });
  withScores.sort((left, right) =>
    right.selectionScore - left.selectionScore ||
    right.metrics.tvlUsd - left.metrics.tvlUsd ||
    right.metrics.volume24hUsd - left.metrics.volume24hUsd ||
    left.poolAddress.localeCompare(right.poolAddress),
  );
  return { candidates: withScores, rejected };
}

function selectionReason(selected: EligibleMeteoraSolPool, runnerUp: EligibleMeteoraSolPool | undefined): string {
  if (!runnerUp) {
    return 'Only one eligible active Meteora SOL DLMM pool was found for this token.';
  }
  const difference = selected.selectionScore - runnerUp.selectionScore;
  return (
    `Selected for the strongest combined liquidity, 24-hour volume, and fee activity ` +
    `(${selected.selectionScore.toFixed(1)}/100, ${difference.toFixed(1)} points above the next pool).`
  );
}

/**
 * Resolve one token mint through a read-only source.  A close contest is not
 * silently guessed: callers receive AMBIGUOUS_METEORA_SOL_POOL plus the
 * ranked candidates and can show a simple recommended-pool choice instead.
 */
export async function resolvePrimaryMeteoraSolPool(
  tokenMint: string,
  source: MeteoraDlmmPoolSource,
  policy: PrimaryMeteoraSolPoolPolicy = {},
): Promise<PrimaryMeteoraSolPoolResolution> {
  const canonicalMint = canonicalTokenMint(tokenMint);
  if (canonicalMint === SOL_MINT) {
    throw new MeteoraSolPoolResolutionError(
      'UNSUPPORTED_TOKEN_MINT',
      'Wrapped SOL cannot be used as the project token for a SOL-paired pool search.',
      canonicalMint,
    );
  }

  const rules = resolvePolicy(policy);
  const listings = await source.findPoolsForToken(canonicalMint);
  const { candidates, rejected } = rankEligibleMeteoraSolPools(canonicalMint, listings, rules);
  if (candidates.length === 0) {
    throw new MeteoraSolPoolResolutionError(
      'NO_ELIGIBLE_METEORA_SOL_POOL',
      'No active, supported Meteora SOL DLMM pool was found for that token.',
      canonicalMint,
      [],
      rejected,
    );
  }

  const selected = candidates[0]!;
  const runnerUp = candidates[1];
  if (runnerUp && selected.selectionScore - runnerUp.selectionScore <= rules.ambiguityScoreDelta) {
    throw new MeteoraSolPoolResolutionError(
      'AMBIGUOUS_METEORA_SOL_POOL',
      'More than one active Meteora SOL pool is similarly strong; choose the recommended pool or an alternative.',
      canonicalMint,
      candidates,
      rejected,
    );
  }

  return {
    tokenMint: canonicalMint,
    selected,
    candidateCount: candidates.length,
    selectionReason: selectionReason(selected, runnerUp),
    candidates,
    rejected,
  };
}

type JsonFetcher = <T>(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
) => Promise<T>;

/**
 * Production read-only adapter for Meteora's documented DLMM /pools endpoint.
 * It makes one exact token_x query and one exact token_y query, because a
 * project token can appear on either side of a SOL pair.  The resolver still
 * validates both sides locally rather than trusting search results.
 */
export class MeteoraDlmmApiPoolSource implements MeteoraDlmmPoolSource {
  constructor(
    private readonly requestJson: JsonFetcher = fetchJson,
    private readonly apiBase = meteoraApiBase(),
    private readonly maxPages = 20,
  ) {
    if (!Number.isInteger(maxPages) || maxPages < 1) {
      throw new Error('maxPages must be a positive integer');
    }
  }

  async findPoolsForToken(tokenMint: string): Promise<readonly MeteoraDlmmPoolListing[]> {
    const [tokenX, tokenY] = await Promise.all([
      this.fetchAllForSide(tokenMint, 'token_x'),
      this.fetchAllForSide(tokenMint, 'token_y'),
    ]);
    return [...tokenX, ...tokenY];
  }

  private async fetchAllForSide(
    tokenMint: string,
    field: 'token_x' | 'token_y',
  ): Promise<MeteoraDlmmPoolListing[]> {
    const listings: MeteoraDlmmPoolListing[] = [];
    for (let page = 1; page <= this.maxPages; page += 1) {
      const params = new URLSearchParams({
        page: String(page),
        page_size: '1000',
        sort_by: 'tvl:desc',
        filter_by: `${field}=${tokenMint}`,
      });
      const response = await this.requestJson<PoolPage>(
        `${this.apiBase}/pools?${params}`,
        { timeoutMs: 15_000 },
      );
      if (!Array.isArray(response.data)) {
        throw new Error("Meteora's pool-list response did not contain a data array");
      }
      listings.push(...response.data);
      const pages = response.pages;
      if (typeof pages !== 'number' || !Number.isInteger(pages) || pages <= page) return listings;
    }
    throw new Error(`Meteora returned more than ${this.maxPages} pages for one token side`);
  }
}
