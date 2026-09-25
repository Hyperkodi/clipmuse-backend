import { describe, expect, it } from 'vitest';
import { ServiceError } from '../src/service/index.js';
import { renderAdditionalLiquidityAnalysis } from '../src/bot/render.js';
import {
  createFakeService,
  createHarness,
  FAKE_ADDITIONAL_LIQUIDITY_ANALYSIS,
} from './helpers/botHarness.js';

const TOKEN_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

describe('/liquidity read-only token-mint flow', () => {
  it('asks only for a USD budget, analyzes the mint, and never shadows a pool', async () => {
    const service = createFakeService();
    const harness = createHarness(service);

    await harness.send(`/liquidity ${TOKEN_MINT}`);

    expect(harness.texts().at(-1)).toContain('How much new liquidity should I analyze, in USD?');
    expect(harness.texts().at(-1)).toContain('never need to paste a pool or pair address');
    expect(service.calls.map((call) => call.method)).not.toContain('analyzeAdditionalLiquidity');

    await harness.send('1250');

    expect(service.calls.find((call) => call.method === 'analyzeAdditionalLiquidity')?.args).toEqual([
      { tokenMint: TOKEN_MINT, budgetUsd: 1250 },
    ]);
    expect(service.calls.map((call) => call.method)).not.toContain('addPool');
    const result = harness.texts().join('\n');
    expect(result).toContain('Additional liquidity analysis');
    expect(result).toContain('Ranked curated add-on strategies');
    expect(result).toContain('Balanced core + depth sleeve');
    expect(result).toContain('Nothing was deposited, signed, moved, withdrawn, or changed.');
  });

  it('keeps the budget prompt armed after bad input and clears it on cancel', async () => {
    const service = createFakeService();
    const harness = createHarness(service);

    await harness.send(`/liquidity ${TOKEN_MINT}`);
    await harness.send('about a thousand');
    expect(harness.texts().at(-1)).toBe('Send a positive number in USD, or use /cancel.');
    expect(service.calls.map((call) => call.method)).not.toContain('analyzeAdditionalLiquidity');

    await harness.send('/cancel');
    await harness.send('1000');
    expect(service.calls.map((call) => call.method)).not.toContain('analyzeAdditionalLiquidity');
  });

  it('does not arm an analysis without a token mint', async () => {
    const service = createFakeService();
    const harness = createHarness(service);

    await harness.send('/liquidity');
    expect(harness.texts().at(-1)).toContain('paste the token address, not a pool or pair address');
    await harness.send('1000');
    expect(service.calls.map((call) => call.method)).not.toContain('analyzeAdditionalLiquidity');
  });

  it('leaves the prompt retryable after a service failure', async () => {
    let attempts = 0;
    const service = createFakeService({
      analyzeAdditionalLiquidity: async () => {
        attempts += 1;
        if (attempts === 1) throw new ServiceError('POOL_UNREACHABLE', 'transient');
        return FAKE_ADDITIONAL_LIQUIDITY_ANALYSIS;
      },
    });
    const harness = createHarness(service);

    await harness.send(`/liquidity ${TOKEN_MINT}`);
    await harness.send('500');
    expect(harness.texts().at(-1)).toContain("doesn't look like a reachable Meteora DLMM pool");

    await harness.send('500');
    expect(attempts).toBe(2);
    expect(harness.texts().join('\n')).toContain('Additional liquidity analysis');
  });

  it('escapes pool metadata and recommendation text before rendering HTML', () => {
    const html = renderAdditionalLiquidityAnalysis({
      ...FAKE_ADDITIONAL_LIQUIDITY_ANALYSIS,
      pool: {
        ...FAKE_ADDITIONAL_LIQUIDITY_ANALYSIS.pool,
        poolName: '<unsafe & pool>',
        selectedBecause: 'best < pool & volume',
      },
      analysis: {
        ...FAKE_ADDITIONAL_LIQUIDITY_ANALYSIS.analysis,
        risks: [{ severity: 'WARNING', code: 'TEST', message: 'review <this> & that' }],
      },
    });

    expect(html).toContain('&lt;unsafe &amp; pool&gt;');
    expect(html).toContain('best &lt; pool &amp; volume');
    expect(html).toContain('review &lt;this&gt; &amp; that');
    expect(html).not.toContain('<unsafe & pool>');
  });
});
