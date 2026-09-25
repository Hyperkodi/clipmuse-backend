import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_EXTENSION_IDS,
  MINT_EXTENSION_IDS,
  MINT_EXTENSION_POLICY_SDK_PIN,
  TLV_FIXED_LENGTHS,
  isKnownMintExtension,
  mintExtensionName,
} from '../src/tokenSafety/extensionPolicy.js';

const require_ = createRequire(import.meta.url);

/**
 * The package's exports map hides package.json, so resolve the entry point and
 * walk up to the manifest instead.
 */
function installedSplTokenVersion(): string {
  let directory = dirname(require_.resolve('@solana/spl-token'));
  for (;;) {
    const manifest = join(directory, 'package.json');
    if (existsSync(manifest)) {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: string; version?: string };
      if (parsed.name === '@solana/spl-token' && parsed.version) return parsed.version;
    }
    const parent = dirname(directory);
    if (parent === directory) throw new Error('could not locate @solana/spl-token package.json');
    directory = parent;
  }
}

describe('extension policy tables', () => {
  it('fails loudly when the SDK pin moves, rather than silently widening a deny list', () => {
    expect(installedSplTokenVersion()).toBe(MINT_EXTENSION_POLICY_SDK_PIN);
  });

  it('covers exactly the reviewed mint-side ids', () => {
    expect([...MINT_EXTENSION_IDS].sort((a, b) => a - b)).toEqual([
      0, 1, 3, 4, 6, 9, 10, 12, 14, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28,
    ]);
  });

  it('covers exactly the reviewed account-side ids', () => {
    expect([...ACCOUNT_EXTENSION_IDS].sort((a, b) => a - b)).toEqual([
      2, 5, 7, 8, 11, 13, 15, 17, 27,
    ]);
  });

  it('keeps mint-side and account-side ids disjoint', () => {
    const overlap = [...MINT_EXTENSION_IDS].filter((id) => ACCOUNT_EXTENSION_IDS.has(id));

    expect(overlap).toEqual([]);
  });

  it('omits a fixed length for every variable-length id', () => {
    for (const variableId of [16, 17, 19, 24]) {
      expect(TLV_FIXED_LENGTHS.has(variableId)).toBe(false);
    }
  });

  it('matches the SDK byte length for every fixed-length id it claims', () => {
    // Differential check: getTypeLen throws for variable ids, so only the
    // fixed table is comparable. Any drift here means the walk would
    // mis-measure a real mint.
    const { getTypeLen } = require_('@solana/spl-token') as { getTypeLen: (id: number) => number };
    const mismatches: string[] = [];
    for (const [id, length] of TLV_FIXED_LENGTHS) {
      let sdkLength: number | string;
      try {
        sdkLength = getTypeLen(id);
      } catch {
        sdkLength = 'THREW';
      }
      if (sdkLength !== length) mismatches.push(`id ${id}: ours ${length}, sdk ${sdkLength}`);
    }

    expect(mismatches).toEqual([]);
  });

  it('treats an unrecognised id as unknown rather than guessing', () => {
    expect(isKnownMintExtension(12)).toBe(true);
    expect(isKnownMintExtension(999)).toBe(false);
    expect(mintExtensionName(12)).toBe('PermanentDelegate');
    expect(mintExtensionName(999)).toBeNull();
  });
});
