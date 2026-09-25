import { describe, expect, it } from 'vitest';
import { analyzeAdditionalLiquidity } from '../src/service/addLiquidityAnalysis.js';
import { SOL_MINT } from '../src/poller/jupiter.js';
import type {
  MeteoraDlmmPoolListing,
  MeteoraDlmmPoolSource,
} from '../src/pool/primaryMeteoraSolPool.js';
import type { TokenSafetyPairResult } from '../src/service/addLiquidityAnalysis.js';
import type {
  TokenSafetyRefusalCategory,
  TokenSafetyResult,
} from '../src/tokenSafety/index.js';

const TOKEN_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const NOW = Date.UTC(2026, 7, 14, 12, 0, 0);

function listing(): MeteoraDlmmPoolListing {
  return {
    address: 'PoolA111111111111111111111111111111111111111',
    name: 'Example / SOL',
    created_at: NOW - 10 * 24 * 3_600_000,
    tvl: 100_000,
    current_price: 0.02,
    volume: { '24h': 80_000 },
    fees: { '24h': 800 },
    pool_config: { bin_step: 25, base_fee_pct: 1 },
    token_x: { address: TOKEN_MINT },
    token_y: { address: SOL_MINT },
  };
}

function source(): MeteoraDlmmPoolSource {
  return { findPoolsForToken: async () => [listing()] };
}

function legResult(overrides: Partial<TokenSafetyResult> = {}): TokenSafetyResult {
  return {
    screenVersion: 2,
    mode: 'THIRD_PARTY',
    mintAddress: TOKEN_MINT,
    observedAtSlot: 999,
    allowed: true,
    refusals: [],
    warnings: [],
    requiresAcknowledgement: false,
    refusalDetails: [],
    warningDetails: [],
    primaryCategory: null,
    blockedButOverridable: false,
    overridableCodes: [],
    acknowledgedCodes: [],
    unknownExtensionIds: [],
    evaluatedExtensionIds: [],
    ...overrides,
  };
}

function pair(overrides: Partial<TokenSafetyPairResult> = {}): TokenSafetyPairResult {
  return {
    projectToken: legResult(),
    quoteToken: legResult({ mintAddress: SOL_MINT }),
    allowed: true,
    blockedButOverridable: false,
    primaryCategory: null,
    ...overrides,
  };
}

function blocked(
  primaryCategory: TokenSafetyRefusalCategory,
  blockedButOverridable = false,
): TokenSafetyPairResult {
  return pair({
    projectToken: legResult({ allowed: false, primaryCategory, refusals: ['nope'] }),
    allowed: false,
    blockedButOverridable,
    primaryCategory,
  });
}

async function analyze(
  screenPool?: () => Promise<TokenSafetyPairResult>,
) {
  return analyzeAdditionalLiquidity(
    { tokenMint: TOKEN_MINT, budgetUsd: 1_000 },
    {
      poolSource: source(),
      fetchOhlcv: async () => [],
      now: () => NOW,
      ...(screenPool ? { screenPool } : {}),
    },
  );
}

/** The user-visible outcome of a flag is its risk entry, so assert on that. */
const flags = (report: { analysis: { risks: readonly { code: string }[] } }) =>
  report.analysis.risks.map((risk) => risk.code);

describe('token-safety wiring into the liquidity analysis', () => {
  it('reports the screen as unconfigured, and runs no network call, when none is injected', async () => {
    const report = await analyze();

    expect(flags(report)).toContain('TOKEN_SAFETY_UNVERIFIED');
    expect(report.tokenSafety).toBeNull();
  });

  it('blocks rather than downgrading to a warning when the screen fails', async () => {
    // An RPC hiccup must not turn an unchecked token into advisory text.
    const report = await analyze(async () => {
      throw new Error('rpc exploded');
    });

    expect(flags(report)).toContain('TOKEN_SAFETY_SCREEN_FAILED');
    expect(flags(report)).not.toContain('TOKEN_SAFETY_UNVERIFIED');
    expect(report.tokenSafety).toBeNull();
  });

  it('adds no safety flags when both legs pass', async () => {
    const report = await analyze(async () => pair());

    expect(flags(report)).not.toContain('TOKEN_SAFETY_BLOCKED');
    expect(flags(report)).not.toContain('TOKEN_SAFETY_UNVERIFIED');
    expect(flags(report)).not.toContain('TOKEN_SAFETY_SCREEN_FAILED');
  });

  it('distinguishes a risk refusal the operator could accept', async () => {
    const report = await analyze(async () => blocked('CUSTODY_RISK_ARMABLE', true));

    expect(flags(report)).toContain('TOKEN_SAFETY_OVERRIDABLE');
    expect(flags(report)).not.toContain('TOKEN_SAFETY_BLOCKED');
  });

  it('separates "this build cannot read it" from "this token is risky"', async () => {
    for (const category of ['MINT_UNREADABLE', 'TOKEN_TYPE_UNSUPPORTED'] as const) {
      const report = await analyze(async () => blocked(category));

      expect(flags(report)).toContain('TOKEN_SAFETY_UNSUPPORTED');
      expect(flags(report)).toContain('TOKEN_SAFETY_BLOCKED');
    }
  });

  it('blocks plainly on an active custody risk', async () => {
    const report = await analyze(async () => blocked('CUSTODY_RISK_ACTIVE'));

    expect(flags(report)).toContain('TOKEN_SAFETY_BLOCKED');
    expect(flags(report)).not.toContain('TOKEN_SAFETY_UNSUPPORTED');
    expect(flags(report)).not.toContain('TOKEN_SAFETY_OVERRIDABLE');
  });

  it('carries both legs of the screen through to the report', async () => {
    const report = await analyze(async () => pair());

    expect(report.tokenSafety?.projectToken.mintAddress).toBe(TOKEN_MINT);
    expect(report.tokenSafety?.quoteToken.mintAddress).toBe(SOL_MINT);
    expect(report.tokenSafety?.observedAtSlot).toBe(999);
  });

  it('screens the resolved pair, not a bare mint string', async () => {
    let seen: { projectMint: string; quoteMint: string; projectTokenSide: string } | null = null;
    await analyze(async (...args: unknown[]) => {
      seen = args[0] as typeof seen;
      return pair();
    });

    expect(seen).toMatchObject({
      projectMint: TOKEN_MINT,
      quoteMint: SOL_MINT,
      projectTokenSide: 'X',
    });
  });

  it('drops the stale "no safety screen" limitation once a screen has run', async () => {
    const withScreen = await analyze(async () => pair());
    const withoutScreen = await analyze();

    expect(withoutScreen.limitations.join(' ')).toMatch(/token-safety/i);
    expect(withScreen.limitations.join(' ')).not.toMatch(/does not yet perform a full token-safety/i);
  });
});
