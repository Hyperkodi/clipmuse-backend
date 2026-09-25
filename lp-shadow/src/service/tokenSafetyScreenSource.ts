/**
 * The default on-chain backing for the pair screen.
 *
 * Both legs are screened, never just the project token. For a SOL-USDC pool
 * the "project token" genuinely is USDC, and the reserves on both sides are
 * ordinary token accounts that a live freeze authority could lock after the
 * deposit lands. The SOL invariant is asserted here rather than assumed in a
 * comment, so widening pool resolution beyond SOL pairs fails loudly instead
 * of quietly leaving a leg unchecked.
 *
 * A read failure propagates. The caller maps it to a blocker, which is the
 * point: an RPC hiccup must never be indistinguishable from a clean result.
 *
 * This is the only module under src/service that constructs a Connection.
 */

import { Connection, PublicKey } from '@solana/web3.js';
import { SOL_MINT } from '../poller/jupiter.js';
import {
  readTokenMintDetailsWithContext,
  screenTokenMint,
  type TokenMintSafetyFacts,
  type TokenSafetyAcknowledgement,
  type TokenSafetyRefusalCategory,
  type TokenSafetyResult,
} from '../tokenSafety/index.js';
import type { TokenSafetyPairResult } from './addLiquidityAnalysis.js';

export type TokenPairScreenInput = {
  projectMint: string;
  quoteMint: string;
  projectTokenSide: 'X' | 'Y';
  acknowledgedRefusals?: readonly TokenSafetyAcknowledgement[];
};

export type TokenPairScreen = (input: TokenPairScreenInput) => Promise<TokenSafetyPairResult>;

/** Reads the facts for one mint. Injectable so the screen is testable offline. */
export type TokenMintFactsReader = (mintAddress: string) => Promise<TokenMintSafetyFacts>;

/** Same ordering the evaluator uses, so a pair agrees with its legs. */
const CATEGORY_RANK: Record<TokenSafetyRefusalCategory, number> = {
  MINT_UNREADABLE: 0,
  CUSTODY_RISK_ACTIVE: 1,
  TOKEN_CANNOT_BE_POOLED: 2,
  CUSTODY_RISK_ARMABLE: 3,
  TOKEN_TYPE_UNSUPPORTED: 4,
};

function mostSevere(
  legs: readonly TokenSafetyResult[],
): TokenSafetyRefusalCategory | null {
  const categories = legs
    .map((leg) => leg.primaryCategory)
    .filter((category): category is TokenSafetyRefusalCategory => category !== null);
  if (categories.length === 0) return null;
  return categories.reduce((worst, category) =>
    CATEGORY_RANK[category] < CATEGORY_RANK[worst] ? category : worst);
}

export type MintFactsCacheOptions = {
  /** How long a mint's facts stay usable. Mints change rarely. */
  ttlMs?: number;
  maxEntries?: number;
  now?: () => number;
};

const DEFAULT_CACHE_TTL_MS = 60_000;
const DEFAULT_CACHE_MAX_ENTRIES = 256;

/**
 * Caches mint facts so screening every /liquidity call does not mean two RPC
 * reads every time. Mint accounts change rarely, one leg is always wSOL, and
 * the same token gets pasted repeatedly, so a short TTL collapses almost all
 * of the traffic into "two reads per new token".
 *
 * Two rules keep it honest. Failures are never cached, so a transient RPC
 * error cannot linger as a stored result. And concurrent reads of the same
 * mint share one underlying call rather than racing, which matters because
 * both legs of a pair resolve at once.
 *
 * Only facts are cached, never verdicts. The screen still runs on every call,
 * so changing the policy takes effect immediately instead of waiting for
 * entries to age out.
 */
export function createCachedMintFactsReader(
  read: TokenMintFactsReader,
  options: MintFactsCacheOptions = {},
): TokenMintFactsReader {
  const ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const maxEntries = options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;
  const now = options.now ?? Date.now;
  const settled = new Map<string, { facts: TokenMintSafetyFacts; storedAtMs: number }>();
  const inFlight = new Map<string, Promise<TokenMintSafetyFacts>>();

  return async (mintAddress: string): Promise<TokenMintSafetyFacts> => {
    const cached = settled.get(mintAddress);
    if (cached !== undefined && now() - cached.storedAtMs < ttlMs) {
      return cached.facts;
    }
    settled.delete(mintAddress);

    const existing = inFlight.get(mintAddress);
    if (existing !== undefined) return existing;

    const pending = read(mintAddress)
      .then((facts) => {
        // Oldest-first eviction keeps the map bounded without a full LRU.
        if (settled.size >= maxEntries) {
          const oldest = settled.keys().next();
          if (!oldest.done) settled.delete(oldest.value);
        }
        settled.set(mintAddress, { facts, storedAtMs: now() });
        return facts;
      })
      .finally(() => {
        inFlight.delete(mintAddress);
      });
    inFlight.set(mintAddress, pending);
    return pending;
  };
}

export function createTokenPairScreen(readFacts: TokenMintFactsReader): TokenPairScreen {
  return async (input: TokenPairScreenInput): Promise<TokenSafetyPairResult> => {
    if (input.quoteMint !== SOL_MINT) {
      throw new Error(
        `token pair screen expects a SOL quote leg, received ${input.quoteMint}`,
      );
    }
    const acknowledgedRefusals = input.acknowledgedRefusals ?? [];
    const [projectFacts, quoteFacts] = await Promise.all([
      readFacts(input.projectMint),
      readFacts(input.quoteMint),
    ]);
    const projectToken = screenTokenMint(projectFacts, {
      mode: 'THIRD_PARTY',
      acknowledgedRefusals,
    });
    const quoteToken = screenTokenMint(quoteFacts, {
      mode: 'THIRD_PARTY',
      acknowledgedRefusals,
    });
    const legs = [projectToken, quoteToken];
    const refusals = legs.flatMap((leg) => leg.refusalDetails);
    return {
      projectToken,
      quoteToken,
      allowed: legs.every((leg) => leg.allowed),
      blockedButOverridable: refusals.length > 0 &&
        refusals.every((refusal) => refusal.overridable),
      primaryCategory: mostSevere(legs),
    };
  };
}

/**
 * Production wiring: one Connection, reused for both legs. Kept separate from
 * createTokenPairScreen so every rule above is testable without a network.
 */
export function createRpcTokenPairScreen(
  rpcUrl: string,
  cacheOptions: MintFactsCacheOptions = {},
): TokenPairScreen {
  const connection = new Connection(rpcUrl, 'confirmed');
  const readFromChain: TokenMintFactsReader = async (mintAddress: string) => {
    const details = await readTokenMintDetailsWithContext(
      connection,
      new PublicKey(mintAddress),
    );
    return details.safety;
  };
  return createTokenPairScreen(createCachedMintFactsReader(readFromChain, cacheOptions));
}
