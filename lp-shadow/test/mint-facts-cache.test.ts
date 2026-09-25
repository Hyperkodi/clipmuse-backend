import { describe, expect, it } from 'vitest';
import { createCachedMintFactsReader } from '../src/service/tokenSafetyScreenSource.js';
import { legacyMintFacts } from './helpers/tokenSafetyFacts.js';
import type { TokenMintSafetyFacts } from '../src/tokenSafety/index.js';

const MINT_A = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const MINT_B = 'So11111111111111111111111111111111111111112';

/** Counts calls so a cache hit is observable rather than inferred. */
function countingReader(
  facts: (mint: string) => TokenMintSafetyFacts = (mint) => legacyMintFacts({ mintAddress: mint }),
) {
  const calls: string[] = [];
  const read = async (mintAddress: string) => {
    calls.push(mintAddress);
    return facts(mintAddress);
  };
  return { read, calls };
}

describe('mint facts cache', () => {
  it('reads through once and serves the second call from cache', async () => {
    const source = countingReader();
    let now = 1_000;
    const cached = createCachedMintFactsReader(source.read, { ttlMs: 60_000, now: () => now });

    await cached(MINT_A);
    now += 30_000;
    await cached(MINT_A);

    expect(source.calls).toEqual([MINT_A]);
  });

  it('reads again once the entry has expired', async () => {
    const source = countingReader();
    let now = 1_000;
    const cached = createCachedMintFactsReader(source.read, { ttlMs: 60_000, now: () => now });

    await cached(MINT_A);
    now += 60_001;
    await cached(MINT_A);

    expect(source.calls).toEqual([MINT_A, MINT_A]);
  });

  it('caches each mint independently', async () => {
    const source = countingReader();
    const cached = createCachedMintFactsReader(source.read, { now: () => 1_000 });

    await cached(MINT_A);
    await cached(MINT_B);
    await cached(MINT_A);

    expect(source.calls).toEqual([MINT_A, MINT_B]);
  });

  it('never caches a failure, so a transient error does not stick', async () => {
    let attempt = 0;
    const read = async (mintAddress: string) => {
      attempt += 1;
      if (attempt === 1) throw new Error('rpc unavailable');
      return legacyMintFacts({ mintAddress });
    };
    const cached = createCachedMintFactsReader(read, { now: () => 1_000 });

    await expect(cached(MINT_A)).rejects.toThrow(/rpc unavailable/i);
    await expect(cached(MINT_A)).resolves.toMatchObject({ mintAddress: MINT_A });
    expect(attempt).toBe(2);
  });

  it('collapses concurrent reads of the same mint into one call', async () => {
    // Both legs of a pair resolve at once, and several users may ask about the
    // same token in the same second. Without this they each hit the RPC.
    let calls = 0;
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const read = async (mintAddress: string) => {
      calls += 1;
      await gate;
      return legacyMintFacts({ mintAddress });
    };
    const cached = createCachedMintFactsReader(read, { now: () => 1_000 });

    const both = Promise.all([cached(MINT_A), cached(MINT_A), cached(MINT_A)]);
    release();
    const results = await both;

    expect(calls).toBe(1);
    expect(results.map((facts) => facts.mintAddress)).toEqual([MINT_A, MINT_A, MINT_A]);
  });

  it('does not let an in-flight failure poison the waiters permanently', async () => {
    let calls = 0;
    const read = async () => {
      calls += 1;
      throw new Error('boom');
    };
    const cached = createCachedMintFactsReader(read, { now: () => 1_000 });

    await expect(Promise.all([cached(MINT_A), cached(MINT_A)])).rejects.toThrow(/boom/i);
    await expect(cached(MINT_A)).rejects.toThrow(/boom/i);

    expect(calls).toBe(2);
  });

  it('bounds its own size rather than growing without limit', async () => {
    const source = countingReader();
    const cached = createCachedMintFactsReader(source.read, { maxEntries: 2, now: () => 1_000 });

    await cached('mintOne');
    await cached('mintTwo');
    await cached('mintThree');
    await cached('mintOne');

    // mintOne was evicted when mintThree arrived, so it reads through again.
    expect(source.calls).toEqual(['mintOne', 'mintTwo', 'mintThree', 'mintOne']);
  });
});
