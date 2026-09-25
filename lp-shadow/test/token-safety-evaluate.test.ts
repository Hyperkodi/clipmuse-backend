import { describe, expect, it } from 'vitest';
import { emptyTlvSurvey, type TlvSurvey } from '../src/tokenSafety/tlv.js';
import {
  TOKEN_MINT_SAFETY_FACTS_VERSION,
  type MintExtensionEvidence,
  type TokenMintSafetyFacts,
} from '../src/tokenSafety/facts.js';
import {
  NATIVE_MINT_ADDRESSES,
  evaluateTokenMintSafety,
} from '../src/tokenSafety/evaluate.js';

const MINT = 'So11111111111111111111111111111111111111112';
const OTHER = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const FOUNDER = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';

function noExtensions(): MintExtensionEvidence {
  return {
    transferFee: null,
    mintCloseAuthority: null,
    confidentialTransfer: null,
    defaultAccountState: null,
    nonTransferable: null,
    interestBearing: null,
    permanentDelegate: null,
    transferHook: null,
    hasConfidentialTransferFee: false,
    metadataPointer: null,
    hasTokenMetadata: false,
    groupPointer: null,
    hasTokenGroup: false,
    groupMemberPointer: null,
    hasTokenGroupMember: false,
    hasConfidentialMintBurn: false,
    scaledUiAmount: null,
    pausable: null,
    permissionedBurn: null,
  };
}

function facts(overrides: Partial<TokenMintSafetyFacts> = {}): TokenMintSafetyFacts {
  return {
    factsVersion: TOKEN_MINT_SAFETY_FACTS_VERSION,
    mintAddress: MINT,
    program: 'TOKEN_2022',
    decimals: 6,
    supplyAtomic: '1000000',
    mintAuthority: null,
    freezeAuthority: null,
    observedAtSlot: 1234,
    tlv: emptyTlvSurvey(),
    extensions: noExtensions(),
    ...overrides,
  };
}

function withTlv(partial: Partial<TlvSurvey>): TlvSurvey {
  return { ...emptyTlvSurvey(), ...partial };
}

function third(
  value: TokenMintSafetyFacts = facts(),
  acknowledged: { mintAddress: string; code: string }[] = [],
) {
  return evaluateTokenMintSafety(value, {
    mode: 'THIRD_PARTY',
    acknowledgedRefusals: acknowledged,
  });
}

function launch(value: TokenMintSafetyFacts = facts(), founderAddress = FOUNDER) {
  return evaluateTokenMintSafety(value, { mode: 'SELF_LAUNCH', founderAddress });
}

const codes = (result: { refusalDetails: { code: string }[] }) =>
  result.refusalDetails.map((item) => item.code);
const warnCodes = (result: { warningDetails: { code: string }[] }) =>
  result.warningDetails.map((item) => item.code);

describe('evaluator - clean tokens', () => {
  it('allows a mint with no authorities and no extensions', () => {
    const result = third();

    expect(result.allowed).toBe(true);
    expect(result.refusals).toEqual([]);
    expect(result.primaryCategory).toBeNull();
  });

  it('keeps allowed exactly equal to having no refusals', () => {
    for (const value of [facts(), facts({ freezeAuthority: OTHER }), facts({ supplyAtomic: '0' })]) {
      const result = third(value);
      expect(result.allowed).toBe(result.refusalDetails.length === 0);
      expect(result.allowed).toBe(result.refusals.length === 0);
    }
  });

  it('skips extension work entirely for a legacy SPL mint', () => {
    const result = third(facts({
      program: 'LEGACY_SPL',
      extensions: { ...noExtensions(), permanentDelegate: { delegate: OTHER, liveness: 'ACTIVE' } },
    }));

    expect(codes(result)).not.toContain('PERMANENT_DELEGATE_ACTIVE');
    expect(result.allowed).toBe(true);
  });
});

describe('evaluator - the native mint', () => {
  it('pins the native mint addresses to the SDK', async () => {
    const splToken = await import('@solana/spl-token');

    expect(NATIVE_MINT_ADDRESSES).toContain(splToken.NATIVE_MINT.toBase58());
    expect(NATIVE_MINT_ADDRESSES).toContain(splToken.NATIVE_MINT_2022.toBase58());
  });

  it('does not refuse wrapped SOL for having zero supply', () => {
    // Verified on mainnet: the native mint's supply field is genuinely 0,
    // because wrapped SOL accounts hold lamports directly rather than minting.
    // wSOL is the quote leg of every pair, so treating that as "nothing to
    // pool" would block every single analysis.
    const result = third(facts({
      mintAddress: 'So11111111111111111111111111111111111111112',
      program: 'LEGACY_SPL',
      supplyAtomic: '0',
    }));

    expect(codes(result)).not.toContain('ZERO_SUPPLY');
    expect(result.allowed).toBe(true);
  });

  it('still refuses an ordinary token that has no supply', () => {
    // Note the explicit mint: this file's default is wSOL, which is exempt.
    const result = third(facts({ mintAddress: OTHER, supplyAtomic: '0' }));

    expect(codes(result)).toContain('ZERO_SUPPLY');
  });
});

describe('evaluator - terminal structural checks', () => {
  it('stops at malformed TLV and reports nothing else', () => {
    const result = third(facts({
      freezeAuthority: OTHER,
      mintAuthority: OTHER,
      tlv: withTlv({
        wellFormed: false,
        structuralFault: {
          kind: 'TRUNCATED_ENTRY',
          offset: 0,
          id: 12,
          declaredLength: 32,
          remaining: 0,
        },
      }),
    }));

    expect(codes(result)).toEqual(['TLV_STRUCTURALLY_INVALID']);
    expect(result.primaryCategory).toBe('MINT_UNREADABLE');
  });

  it('stops at a duplicate TLV entry', () => {
    const result = third(facts({ tlv: withTlv({ duplicateIds: [12] }) }));

    expect(codes(result)).toEqual(['DUPLICATE_TLV_ENTRY']);
  });

  it('stops when an account-side extension appears in a mint', () => {
    const result = third(facts({ tlv: withTlv({ accountSideIds: [7, 11] }) }));

    expect(codes(result)).toEqual(['MALFORMED_TLV_ACCOUNT_EXTENSION']);
    expect(result.refusalDetails[0]?.detail).toContain('7');
    expect(result.refusalDetails[0]?.detail).toContain('11');
  });

  it('throws on a facts version it was not written against', () => {
    const stale = { ...facts(), factsVersion: 1 } as unknown as TokenMintSafetyFacts;

    expect(() => third(stale)).toThrow(/version/i);
  });
});

describe('evaluator - custody facts accumulate rather than hiding each other', () => {
  it('reports every independent refusal, not just the first', () => {
    const result = third(facts({
      freezeAuthority: OTHER,
      mintAuthority: OTHER,
      tlv: withTlv({ presentIds: [12, 31], unknownIds: [31] }),
      extensions: { ...noExtensions(), permanentDelegate: { delegate: OTHER, liveness: 'ACTIVE' } },
    }));

    expect(codes(result)).toEqual(expect.arrayContaining([
      'FREEZE_AUTHORITY_LIVE',
      'MINT_AUTHORITY_LIVE',
      'PERMANENT_DELEGATE_ACTIVE',
      'UNKNOWN_MINT_EXTENSION',
    ]));
  });

  it('ranks an active custody risk ahead of a capability limitation', () => {
    const result = third(facts({
      tlv: withTlv({ presentIds: [12, 31], unknownIds: [31] }),
      extensions: { ...noExtensions(), permanentDelegate: { delegate: OTHER, liveness: 'ACTIVE' } },
    }));

    expect(result.primaryCategory).toBe('CUSTODY_RISK_ACTIVE');
  });

  it('never suppresses warnings just because something refused', () => {
    const result = third(facts({
      freezeAuthority: OTHER,
      extensions: {
        ...noExtensions(),
        mintCloseAuthority: { closeAuthority: OTHER, liveness: 'DORMANT_BUT_ARMABLE' },
      },
    }));

    expect(result.refusalDetails.length).toBeGreaterThan(0);
    expect(warnCodes(result)).toContain('MINT_CLOSE_AUTHORITY_PRESENT');
  });
});

describe('evaluator - transfer fee', () => {
  const fee = (over: Partial<NonNullable<MintExtensionEvidence['transferFee']>>) => ({
    ...noExtensions(),
    transferFee: {
      transferFeeConfigAuthority: null,
      withdrawWithheldAuthority: null,
      effectiveBps: 0,
      feeMaxAtomic: '0',
      liveness: 'PERMANENTLY_INERT' as const,
      ...over,
    },
  });

  it('allows an immutable disclosed fee at or below the cap, with a warning', () => {
    const result = third(facts({
      extensions: fee({ liveness: 'ACTIVE', effectiveBps: 300, feeMaxAtomic: '1' }),
    }));

    expect(result.allowed).toBe(true);
    expect(warnCodes(result)).toContain('TRANSFER_FEE_FIXED');
  });

  it('refuses an immutable fee above the cap on economic grounds, not custody', () => {
    const result = third(facts({
      extensions: fee({ liveness: 'ACTIVE', effectiveBps: 900, feeMaxAtomic: '1' }),
    }));

    expect(codes(result)).toContain('TRANSFER_FEE_EXCESSIVE');
    expect(result.refusalDetails[0]?.category).toBe('TOKEN_CANNOT_BE_POOLED');
  });

  it('refuses an active fee whose authority can still change it', () => {
    const result = third(facts({
      extensions: fee({
        liveness: 'ACTIVE',
        effectiveBps: 100,
        feeMaxAtomic: '1',
        transferFeeConfigAuthority: OTHER,
      }),
    }));

    expect(codes(result)).toContain('TRANSFER_FEE_ACTIVE');
    expect(result.refusalDetails[0]?.category).toBe('CUSTODY_RISK_ACTIVE');
  });

  it('refuses a dormant fee that an authority could raise after deposit', () => {
    const result = third(facts({
      extensions: fee({ liveness: 'DORMANT_BUT_ARMABLE', transferFeeConfigAuthority: OTHER }),
    }));

    expect(codes(result)).toContain('TRANSFER_FEE_ARMABLE');
    expect(result.refusalDetails[0]?.overridable).toBe(true);
  });
});

describe('evaluator - transfer hook', () => {
  it('says plainly that no hook is installed today when refusing an armable one', () => {
    const result = third(facts({
      extensions: {
        ...noExtensions(),
        transferHook: { authority: OTHER, programId: null, liveness: 'DORMANT_BUT_ARMABLE' },
      },
    }));

    const refusal = result.refusalDetails.find((item) => item.code === 'TRANSFER_HOOK_ARMABLE');
    expect(refusal?.overridable).toBe(true);
    expect(refusal?.message.toLowerCase()).toContain('no transfer hook');
  });
});

describe('evaluator - override mechanism', () => {
  it('moves an acknowledged overridable refusal into warnings', () => {
    const result = third(facts({ freezeAuthority: OTHER }), [
      { mintAddress: MINT, code: 'FREEZE_AUTHORITY_LIVE' },
    ]);

    expect(codes(result)).not.toContain('FREEZE_AUTHORITY_LIVE');
    expect(warnCodes(result)).toContain('FREEZE_AUTHORITY_LIVE_ACKNOWLEDGED');
    expect(result.acknowledgedCodes).toEqual(['FREEZE_AUTHORITY_LIVE']);
    expect(result.allowed).toBe(true);
  });

  it('refuses to acknowledge a non-overridable refusal', () => {
    const result = third(
      facts({
        extensions: { ...noExtensions(), permanentDelegate: { delegate: OTHER, liveness: 'ACTIVE' } },
      }),
      [{ mintAddress: MINT, code: 'PERMANENT_DELEGATE_ACTIVE' }],
    );

    expect(codes(result)).toContain('PERMANENT_DELEGATE_ACTIVE');
    expect(result.allowed).toBe(false);
  });

  it('scopes an acknowledgement to one mint, so it cannot be reused', () => {
    const result = third(facts({ freezeAuthority: OTHER }), [
      { mintAddress: OTHER, code: 'FREEZE_AUTHORITY_LIVE' },
    ]);

    expect(codes(result)).toContain('FREEZE_AUTHORITY_LIVE');
  });

  it('flags a block as overridable only when every refusal can be acknowledged', () => {
    const overridableOnly = third(facts({ freezeAuthority: OTHER, mintAuthority: OTHER }));
    const mixed = third(facts({
      freezeAuthority: OTHER,
      extensions: { ...noExtensions(), permanentDelegate: { delegate: OTHER, liveness: 'ACTIVE' } },
    }));

    expect(overridableOnly.blockedButOverridable).toBe(true);
    expect(mixed.blockedButOverridable).toBe(false);
  });

  it('only ever marks armable custody risks as overridable', () => {
    const result = third(facts({
      freezeAuthority: OTHER,
      mintAuthority: OTHER,
      supplyAtomic: '0',
      tlv: withTlv({ presentIds: [9] }),
      extensions: { ...noExtensions(), nonTransferable: true },
    }));

    for (const refusal of result.refusalDetails) {
      if (refusal.overridable) expect(refusal.category).toBe('CUSTODY_RISK_ARMABLE');
    }
  });
});

describe('evaluator - SELF_LAUNCH parity', () => {
  it('preserves the legacy refusal wording the launch flow renders', () => {
    const result = launch(facts({
      extensions: {
        ...noExtensions(),
        permanentDelegate: { delegate: OTHER, liveness: 'ACTIVE' },
        transferHook: { authority: null, programId: OTHER, liveness: 'ACTIVE' },
      },
    }));

    expect(result.refusals).toContain('Permanent delegate can seize tokens from the project wallet.');
    expect(result.refusals).toContain('Transfer hook runs arbitrary code on every transfer.');
  });

  it('warns rather than refuses when the founder holds freeze authority', () => {
    const result = launch(facts({ freezeAuthority: FOUNDER }));

    expect(result.allowed).toBe(true);
    expect(result.warnings).toContain(
      'You retain freeze authority and can freeze the managed position.',
    );
  });

  it('refuses a freeze authority held by anyone else', () => {
    const result = launch(facts({ freezeAuthority: OTHER }));

    expect(result.refusals).toContain(
      'Freeze authority is held by an address other than the registered founder.',
    );
    expect(result.refusalDetails[0]?.overridable).toBe(false);
  });

  it('treats a live mint authority as a warning, unlike a third-party token', () => {
    expect(launch(facts({ mintAuthority: FOUNDER })).allowed).toBe(true);
    expect(third(facts({ mintAuthority: FOUNDER })).allowed).toBe(false);
  });

  it('degrades rather than throwing when no founder address was supplied', () => {
    const result = launch(facts({ freezeAuthority: OTHER }), '  ');

    expect(() => launch(facts(), '')).not.toThrow();
    expect(codes(result)).toContain('FOUNDER_ADDRESS_UNVERIFIED');
  });

  it('closes the pause blind spot that let a founder strand their own position', () => {
    const result = launch(facts({
      extensions: {
        ...noExtensions(),
        pausable: { authority: OTHER, paused: false, liveness: 'DORMANT_BUT_ARMABLE' },
      },
    }));

    expect(codes(result)).toContain('PAUSE_AUTHORITY_LIVE');
  });
});
