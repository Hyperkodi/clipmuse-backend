import { describe, expect, it } from 'vitest';
import { renderAdditionalLiquidityAnalysis } from '../src/bot/render.js';
import { FAKE_ADDITIONAL_LIQUIDITY_ANALYSIS } from './helpers/botHarness.js';
import type {
  AdditionalLiquidityAnalysisReport,
  LpBreakEvenResult,
  TokenSafetyRefusalCategory,
  TokenSafetyResult,
} from '../src/service/index.js';

const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

function leg(overrides: Partial<TokenSafetyResult> = {}): TokenSafetyResult {
  return {
    screenVersion: 2,
    mode: 'THIRD_PARTY',
    mintAddress: MINT,
    observedAtSlot: 12345,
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

function refused(
  category: TokenSafetyRefusalCategory,
  message: string,
  overridable = false,
): TokenSafetyResult {
  return leg({
    allowed: false,
    primaryCategory: category,
    refusals: [message],
    refusalDetails: [{
      code: 'SOME_CODE',
      category,
      message,
      detail: null,
      extensionId: null,
      overridable,
    }],
    blockedButOverridable: overridable,
    overridableCodes: overridable ? ['SOME_CODE'] : [],
  });
}

function breakEven(overrides: Partial<LpBreakEvenResult> = {}): LpBreakEvenResult {
  return {
    verdict: 'MARGINAL',
    marginFactor: 2,
    feeAprEffective: { low: 0.1, point: 0.2, high: 0.6 },
    lvrAprRequired: { low: 0.34, point: 0.43, high: 0.52 },
    coverageRatio: { low: 0.19, point: 0.47, high: 1.8 },
    netEdgeApr: -0.23,
    requiredDailyVolumeToTvl: 0.117,
    observedDailyVolumeToTvl: 0.1,
    requiredVolumeMultiple: 4.2,
    maxSupportedAnnualVolPct: 89,
    maxSupportedAnnualVolPctNoMargin: 126,
    fixedCostUsd: null,
    lockedRefundableRentUsd: null,
    daysToRecoverFixedCosts: null,
    whatWouldHaveToBeTrue: 'Volume around 4.2x its current level would clear the margin.',
    inputs: [],
    dataQuality: [],
    assumptions: ['Divergence loss is compared against a value-matched rebalanced basket.'],
    notForecast: true,
    ...overrides,
  };
}

function report(
  overrides: Partial<AdditionalLiquidityAnalysisReport> = {},
): AdditionalLiquidityAnalysisReport {
  return { ...FAKE_ADDITIONAL_LIQUIDITY_ANALYSIS, ...overrides };
}

describe('rendering the token-safety screen', () => {
  it('says nothing about safety when no screen was configured', () => {
    const text = renderAdditionalLiquidityAnalysis(report({ tokenSafety: null }));

    expect(text).not.toContain('Token safety');
  });

  it('confirms both legs were checked when they pass', () => {
    const text = renderAdditionalLiquidityAnalysis(report({
      tokenSafety: { observedAtSlot: 12345, projectToken: leg(), quoteToken: leg() },
    }));

    expect(text).toContain('Token safety');
    expect(text).toMatch(/both.*checked|checked.*both/i);
    expect(text).toContain('12345');
  });

  it('frames an unreadable mint as our limitation, not the token being bad', () => {
    const text = renderAdditionalLiquidityAnalysis(report({
      tokenSafety: {
        observedAtSlot: 1,
        projectToken: refused('TOKEN_TYPE_UNSUPPORTED', 'uses an extension this build does not recognise'),
        quoteToken: leg(),
      },
    }));

    expect(text).toMatch(/limitation on my side|not a judgement/i);
  });

  it('describes a custody risk as a capability someone else holds', () => {
    const text = renderAdditionalLiquidityAnalysis(report({
      tokenSafety: {
        observedAtSlot: 1,
        projectToken: refused('CUSTODY_RISK_ACTIVE', 'Permanent delegate can seize tokens.'),
        quoteToken: leg(),
      },
    }));

    expect(text).toContain('Permanent delegate can seize tokens.');
    expect(text).toMatch(/someone else/i);
  });

  it('tells the operator when a refusal is one they could accept', () => {
    const text = renderAdditionalLiquidityAnalysis(report({
      tokenSafety: {
        observedAtSlot: 1,
        projectToken: refused('CUSTODY_RISK_ARMABLE', 'Freeze authority is live.', true),
        quoteToken: leg(),
      },
    }));

    expect(text).toMatch(/review and accept|acknowledge/i);
  });

  it('never calls a token a scam, whatever it refuses on', () => {
    for (const category of [
      'MINT_UNREADABLE',
      'TOKEN_TYPE_UNSUPPORTED',
      'TOKEN_CANNOT_BE_POOLED',
      'CUSTODY_RISK_ACTIVE',
      'CUSTODY_RISK_ARMABLE',
    ] as const) {
      const text = renderAdditionalLiquidityAnalysis(report({
        tokenSafety: {
          observedAtSlot: 1,
          projectToken: refused(category, 'something is wrong'),
          quoteToken: leg(),
        },
      })).toLowerCase();

      for (const banned of ['scam', 'rug', 'fraud', 'malicious']) {
        expect(text).not.toContain(banned);
      }
    }
  });

  it('names the quote leg separately when it is the one that refused', () => {
    const text = renderAdditionalLiquidityAnalysis(report({
      tokenSafety: {
        observedAtSlot: 1,
        projectToken: leg(),
        quoteToken: refused('CUSTODY_RISK_ARMABLE', 'Freeze authority is live.', true),
      },
    }));

    expect(text).toMatch(/quote|SOL/i);
    expect(text).toContain('Freeze authority is live.');
  });
});

describe('rendering the break-even verdict', () => {
  it('omits the section when no verdict was computed', () => {
    const text = renderAdditionalLiquidityAnalysis(report({ breakEven: null }));

    expect(text).not.toContain('Break-even');
  });

  it('leads with the verdict and always shows the band, never a lone point', () => {
    const text = renderAdditionalLiquidityAnalysis(report({ breakEven: breakEven() }));

    expect(text).toContain('Break-even');
    expect(text).toContain('MARGINAL');
    // Coverage band low..high, not just the midpoint.
    expect(text).toMatch(/0\.19.*1\.8|0\.2.*1\.8/);
  });

  it('states plainly what would have to change', () => {
    const text = renderAdditionalLiquidityAnalysis(report({ breakEven: breakEven() }));

    expect(text).toContain('Volume around 4.2x its current level would clear the margin.');
  });

  it('gives a recommendation rather than an instruction when the answer is no', () => {
    const text = renderAdditionalLiquidityAnalysis(report({
      breakEven: breakEven({
        verdict: 'DO_NOT_LP',
        whatWouldHaveToBeTrue: 'Daily volume would have to be about 9x its current level.',
      }),
    }));

    expect(text).toMatch(/don't recommend providing liquidity/i);
    // It advises; it does not command. The user owns the decision.
    expect(text).not.toMatch(/^do not provide liquidity/im);
  });

  it('admits when it cannot judge rather than implying a weak yes', () => {
    const text = renderAdditionalLiquidityAnalysis(report({
      breakEven: breakEven({
        verdict: 'INSUFFICIENT_DATA',
        dataQuality: ['POOL_TOO_NEW_FOR_ANY_VERDICT'],
        feeAprEffective: null,
        lvrAprRequired: null,
        coverageRatio: null,
      }),
    }));

    expect(text).toMatch(/can't judge|cannot judge|not enough/i);
    expect(text).toContain('POOL_TOO_NEW_FOR_ANY_VERDICT');
  });

  it('never presents itself as a forecast', () => {
    const text = renderAdditionalLiquidityAnalysis(report({
      breakEven: breakEven({ verdict: 'CLEARS_BREAK_EVEN' }),
    })).toLowerCase();

    expect(text).toMatch(/not a forecast|no forecast/i);
    for (const banned of ['expected apr', 'projected return', 'guaranteed']) {
      expect(text).not.toContain(banned);
    }
  });
});
