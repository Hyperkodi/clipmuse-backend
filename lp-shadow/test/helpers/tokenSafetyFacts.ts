import {
  TOKEN_MINT_SAFETY_FACTS_VERSION,
  type MintExtensionEvidence,
  type TokenMintSafetyFacts,
} from '../../src/tokenSafety/facts.js';
import { emptyTlvSurvey, type TlvSurvey } from '../../src/tokenSafety/tlv.js';

/**
 * Builders for safety facts v2.
 *
 * The point of v2 is that presence is not risk, so these helpers make the
 * distinction explicit: an extension is only dangerous when its evidence says
 * it is live. A fixture that merely lists an extension id models a token that
 * allocated the extension and then hardened it, which is the common and safe
 * case.
 */

export function noExtensions(): MintExtensionEvidence {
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

export function tlvWith(presentIds: number[]): TlvSurvey {
  return { ...emptyTlvSurvey(), presentIds: [...presentIds], rawIds: [...presentIds] };
}

export function legacyMintFacts(
  overrides: Partial<TokenMintSafetyFacts> = {},
): TokenMintSafetyFacts {
  return {
    factsVersion: TOKEN_MINT_SAFETY_FACTS_VERSION,
    mintAddress: 'So11111111111111111111111111111111111111112',
    program: 'LEGACY_SPL',
    decimals: 6,
    supplyAtomic: '1000000000000000',
    mintAuthority: null,
    freezeAuthority: null,
    observedAtSlot: null,
    tlv: emptyTlvSurvey(),
    extensions: noExtensions(),
    ...overrides,
  };
}

export function token2022MintFacts(
  overrides: Partial<TokenMintSafetyFacts> = {},
): TokenMintSafetyFacts {
  return legacyMintFacts({ program: 'TOKEN_2022', ...overrides });
}

/** A permanent delegate that can seize balances right now. */
export function withLivePermanentDelegate(delegate: string): Partial<TokenMintSafetyFacts> {
  return {
    program: 'TOKEN_2022',
    tlv: tlvWith([12]),
    extensions: { ...noExtensions(), permanentDelegate: { delegate, liveness: 'ACTIVE' } },
  };
}

/** A hook program installed and running on every transfer. */
export function withLiveTransferHook(programId: string): Partial<TokenMintSafetyFacts> {
  return {
    program: 'TOKEN_2022',
    tlv: tlvWith([14]),
    extensions: {
      ...noExtensions(),
      transferHook: { authority: null, programId, liveness: 'ACTIVE' },
    },
  };
}

/** A fee being charged now, with an authority that can still change it. */
export function withLiveTransferFee(authority: string, bps = 100): Partial<TokenMintSafetyFacts> {
  return {
    program: 'TOKEN_2022',
    tlv: tlvWith([1]),
    extensions: {
      ...noExtensions(),
      transferFee: {
        transferFeeConfigAuthority: authority,
        withdrawWithheldAuthority: null,
        feeMaxAtomic: '1000',
        effectiveBps: bps,
        liveness: 'ACTIVE',
      },
    },
  };
}

export function withNonTransferable(): Partial<TokenMintSafetyFacts> {
  return {
    program: 'TOKEN_2022',
    tlv: tlvWith([9]),
    extensions: { ...noExtensions(), nonTransferable: true },
  };
}
