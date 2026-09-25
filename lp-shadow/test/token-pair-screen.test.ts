import { describe, expect, it } from 'vitest';
import { SOL_MINT } from '../src/poller/jupiter.js';
import { createTokenPairScreen } from '../src/service/tokenSafetyScreenSource.js';
import {
  legacyMintFacts,
  noExtensions,
  tlvWith,
  token2022MintFacts,
  withLivePermanentDelegate,
} from './helpers/tokenSafetyFacts.js';
import type { TokenMintSafetyFacts } from '../src/tokenSafety/index.js';

const PROJECT_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const STRANGER = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';

/** Reads canned facts per mint instead of hitting an RPC. */
function readerFor(byMint: Record<string, TokenMintSafetyFacts>) {
  return async (mintAddress: string) => {
    const facts = byMint[mintAddress];
    if (facts === undefined) throw new Error(`no canned facts for ${mintAddress}`);
    return facts;
  };
}

const cleanProject = () => legacyMintFacts({ mintAddress: PROJECT_MINT });
const cleanQuote = () => legacyMintFacts({ mintAddress: SOL_MINT });

function screenWith(byMint: Record<string, TokenMintSafetyFacts>) {
  return createTokenPairScreen(readerFor(byMint));
}

describe('token pair screen', () => {
  it('screens both legs and allows a clean pair', async () => {
    const screen = screenWith({ [PROJECT_MINT]: cleanProject(), [SOL_MINT]: cleanQuote() });

    const result = await screen({
      projectMint: PROJECT_MINT,
      quoteMint: SOL_MINT,
      projectTokenSide: 'X',
    });

    expect(result.allowed).toBe(true);
    expect(result.projectToken.mintAddress).toBe(PROJECT_MINT);
    expect(result.quoteToken.mintAddress).toBe(SOL_MINT);
    expect(result.primaryCategory).toBeNull();
  });

  it('screens third-party, so a live mint authority is not waved through', async () => {
    const screen = screenWith({
      [PROJECT_MINT]: legacyMintFacts({ mintAddress: PROJECT_MINT, mintAuthority: STRANGER }),
      [SOL_MINT]: cleanQuote(),
    });

    const result = await screen({
      projectMint: PROJECT_MINT,
      quoteMint: SOL_MINT,
      projectTokenSide: 'X',
    });

    expect(result.projectToken.mode).toBe('THIRD_PARTY');
    expect(result.allowed).toBe(false);
  });

  it('refuses a quote mint that is not SOL, rather than leaving a leg unscreened', async () => {
    const screen = screenWith({ [PROJECT_MINT]: cleanProject(), [SOL_MINT]: cleanQuote() });

    await expect(screen({
      projectMint: PROJECT_MINT,
      quoteMint: STRANGER,
      projectTokenSide: 'X',
    })).rejects.toThrow(/SOL/i);
  });

  it('blocks on the quote leg too, not only the project token', async () => {
    const screen = screenWith({
      [PROJECT_MINT]: cleanProject(),
      [SOL_MINT]: token2022MintFacts({
        mintAddress: SOL_MINT,
        ...withLivePermanentDelegate(STRANGER),
      }),
    });

    const result = await screen({
      projectMint: PROJECT_MINT,
      quoteMint: SOL_MINT,
      projectTokenSide: 'Y',
    });

    expect(result.allowed).toBe(false);
    expect(result.primaryCategory).toBe('CUSTODY_RISK_ACTIVE');
  });

  it('is overridable only when every refusal across both legs is', async () => {
    const overridableOnly = screenWith({
      [PROJECT_MINT]: legacyMintFacts({ mintAddress: PROJECT_MINT, freezeAuthority: STRANGER }),
      [SOL_MINT]: cleanQuote(),
    });
    const mixed = screenWith({
      [PROJECT_MINT]: token2022MintFacts({
        mintAddress: PROJECT_MINT,
        freezeAuthority: STRANGER,
        tlv: tlvWith([12]),
        extensions: {
          ...noExtensions(),
          permanentDelegate: { delegate: STRANGER, liveness: 'ACTIVE' },
        },
      }),
      [SOL_MINT]: cleanQuote(),
    });
    const input = {
      projectMint: PROJECT_MINT,
      quoteMint: SOL_MINT,
      projectTokenSide: 'X' as const,
    };

    expect((await overridableOnly(input)).blockedButOverridable).toBe(true);
    expect((await mixed(input)).blockedButOverridable).toBe(false);
  });

  it('reports the most severe category across the two legs', async () => {
    const screen = screenWith({
      // Project leg: armable only. Quote leg: active custody risk.
      [PROJECT_MINT]: legacyMintFacts({ mintAddress: PROJECT_MINT, freezeAuthority: STRANGER }),
      [SOL_MINT]: token2022MintFacts({
        mintAddress: SOL_MINT,
        ...withLivePermanentDelegate(STRANGER),
      }),
    });

    const result = await screen({
      projectMint: PROJECT_MINT,
      quoteMint: SOL_MINT,
      projectTokenSide: 'X',
    });

    expect(result.primaryCategory).toBe('CUSTODY_RISK_ACTIVE');
  });

  it('lets a read failure propagate, so the caller blocks rather than assuming clean', async () => {
    const screen = createTokenPairScreen(async () => {
      throw new Error('rpc unavailable');
    });

    await expect(screen({
      projectMint: PROJECT_MINT,
      quoteMint: SOL_MINT,
      projectTokenSide: 'X',
    })).rejects.toThrow(/rpc unavailable/i);
  });
});
