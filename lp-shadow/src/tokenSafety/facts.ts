/**
 * Liveness classification for Token-2022 mint extensions.
 *
 * The v1 screen recorded presence: hasTransferHook, hasTransferFee. Presence is
 * the wrong question in both directions. A transfer-fee extension with a zero
 * rate and revoked authorities is harmless, and refusing it excludes real
 * tokens; a transfer hook with no program installed but a live authority is
 * dangerous, because the authority can install one after we deposit and block
 * the withdrawal. So each extension is classified by what it can still do:
 *
 *   ACTIVE              acting now, or irrevocably scheduled to
 *   DORMANT_BUT_ARMABLE off now, but someone can switch it on after we deposit
 *   PERMANENTLY_INERT   off, and nothing can ever turn it on
 *   UNKNOWN             the bytes do not decode to anything we recognise
 *
 * UNKNOWN is never treated as safe. An extension we cannot read is a refusal,
 * not a shrug.
 */

import type { PublicKey } from '@solana/web3.js';
import type { TlvSurvey } from './tlv.js';

export const TOKEN_MINT_SAFETY_FACTS_VERSION = 2 as const;

export type ExtensionLiveness =
  | 'PERMANENTLY_INERT'
  | 'DORMANT_BUT_ARMABLE'
  | 'ACTIVE'
  | 'UNKNOWN';

/** Bytes of an all-zero Solana public key, which several getters use for "revoked". */
const ZERO_PUBKEY_BASE58 = '11111111111111111111111111111111';

/**
 * Collapse a revoked authority to null.
 *
 * Several Token-2022 getters (permanent delegate, transfer hook, pausable,
 * scaled UI amount, interest bearing, mint close, transfer fee) return the zero
 * pubkey rather than null when the authority has been revoked. Reading that as
 * a real address refuses correctly-hardened tokens.
 *
 * This must NOT be applied to mint.mintAuthority or mint.freezeAuthority --
 * unpackMint already resolves those through their option discriminants, so a
 * zero there is a genuine address rather than a sentinel.
 *
 * Safe only because the TLV region is proven well-formed first: a truncated
 * entry also decodes to the zero pubkey, and collapsing that to null would turn
 * a seizable token into a clean one. See ./tlv.ts.
 */
export function normalizeAuthority(key: PublicKey | null | undefined): string | null {
  if (key === null || key === undefined) return null;
  const address = key.toBase58();
  return address === ZERO_PUBKEY_BASE58 ? null : address;
}

/**
 * Clock-free by construction: feeMaxAtomic is the larger of the older and newer
 * schedules, so a fee committed to a future epoch reads ACTIVE now. A stale or
 * unavailable epoch therefore cannot make a live fee look harmless.
 */
export function classifyTransferFee(evidence: {
  transferFeeConfigAuthority: string | null;
  feeMaxAtomic: string;
}): ExtensionLiveness {
  if (evidence.feeMaxAtomic !== '0') return 'ACTIVE';
  if (evidence.transferFeeConfigAuthority !== null) return 'DORMANT_BUT_ARMABLE';
  return 'PERMANENTLY_INERT';
}

/** A permanent delegate cannot be reinstated once revoked, so there is no armable state. */
export function classifyPermanentDelegate(evidence: {
  delegate: string | null;
}): ExtensionLiveness {
  return evidence.delegate !== null ? 'ACTIVE' : 'PERMANENTLY_INERT';
}

export function classifyTransferHook(evidence: {
  authority: string | null;
  programId: string | null;
}): ExtensionLiveness {
  if (evidence.programId !== null) return 'ACTIVE';
  if (evidence.authority !== null) return 'DORMANT_BUT_ARMABLE';
  return 'PERMANENTLY_INERT';
}

export function classifyPausable(evidence: {
  authority: string | null;
  paused: boolean;
}): ExtensionLiveness {
  if (evidence.paused) return 'ACTIVE';
  if (evidence.authority !== null) return 'DORMANT_BUT_ARMABLE';
  return 'PERMANENTLY_INERT';
}

/**
 * The extension itself carries no authority -- its payload is a single state
 * byte -- so whether it can change is governed by the mint freeze authority.
 * An unrecognised state byte is UNKNOWN rather than assumed safe.
 */
export function classifyDefaultAccountState(
  state: number,
  freezeAuthority: string | null,
): ExtensionLiveness {
  if (state === 2) return 'ACTIVE';
  if (state === 1) return freezeAuthority !== null ? 'DORMANT_BUT_ARMABLE' : 'PERMANENTLY_INERT';
  return 'UNKNOWN';
}

export function classifyMintCloseAuthority(evidence: {
  closeAuthority: string | null;
}): ExtensionLiveness {
  return evidence.closeAuthority !== null ? 'DORMANT_BUT_ARMABLE' : 'PERMANENTLY_INERT';
}

export function classifyPermissionedBurn(evidence: {
  authority: string | null;
}): ExtensionLiveness {
  return evidence.authority !== null ? 'DORMANT_BUT_ARMABLE' : 'PERMANENTLY_INERT';
}

/* ------------------------------------------------------------------------- */
/* Facts v2                                                                   */
/* ------------------------------------------------------------------------- */

export type TransferFeeEvidence = {
  transferFeeConfigAuthority: string | null;
  withdrawWithheldAuthority: string | null;
  /** Larger of the older and newer schedules, so a future fee reads live now. */
  feeMaxAtomic: string;
  effectiveBps: number;
  liveness: ExtensionLiveness;
};

export type MintCloseAuthorityEvidence = {
  closeAuthority: string | null;
  liveness: ExtensionLiveness;
};

export type ConfidentialTransferEvidence = {
  authority: string | null;
  autoApproveNewAccounts: boolean;
  auditorPresent: boolean;
};

export type DefaultAccountStateEvidence = {
  state: number;
  liveness: ExtensionLiveness;
};

export type InterestBearingEvidence = {
  rateAuthority: string | null;
  currentRate: number;
};

export type PermanentDelegateEvidence = {
  delegate: string | null;
  liveness: ExtensionLiveness;
};

export type TransferHookEvidence = {
  authority: string | null;
  programId: string | null;
  liveness: ExtensionLiveness;
};

export type MetadataPointerEvidence = {
  authority: string | null;
  metadataAddress: string | null;
};

export type GroupPointerEvidence = {
  authority: string | null;
  groupAddress: string | null;
};

export type GroupMemberPointerEvidence = {
  authority: string | null;
  memberAddress: string | null;
};

export type ScaledUiAmountEvidence = {
  authority: string | null;
  multiplier: number;
  scheduledChangePending: boolean | null;
};

export type PausableEvidence = {
  authority: string | null;
  paused: boolean;
  liveness: ExtensionLiveness;
};

export type PermissionedBurnEvidence = {
  authority: string | null;
  liveness: ExtensionLiveness;
};

/** Every member is null when the extension is absent or failed to decode. */
export type MintExtensionEvidence = {
  transferFee: TransferFeeEvidence | null;
  mintCloseAuthority: MintCloseAuthorityEvidence | null;
  confidentialTransfer: ConfidentialTransferEvidence | null;
  defaultAccountState: DefaultAccountStateEvidence | null;
  nonTransferable: true | null;
  interestBearing: InterestBearingEvidence | null;
  permanentDelegate: PermanentDelegateEvidence | null;
  transferHook: TransferHookEvidence | null;
  hasConfidentialTransferFee: boolean;
  metadataPointer: MetadataPointerEvidence | null;
  hasTokenMetadata: boolean;
  groupPointer: GroupPointerEvidence | null;
  hasTokenGroup: boolean;
  groupMemberPointer: GroupMemberPointerEvidence | null;
  hasTokenGroupMember: boolean;
  hasConfidentialMintBurn: boolean;
  scaledUiAmount: ScaledUiAmountEvidence | null;
  pausable: PausableEvidence | null;
  permissionedBurn: PermissionedBurnEvidence | null;
};

export type TokenMintSafetyFacts = {
  factsVersion: typeof TOKEN_MINT_SAFETY_FACTS_VERSION;
  mintAddress: string;
  program: 'LEGACY_SPL' | 'TOKEN_2022';
  decimals: number;
  supplyAtomic: string;
  /** Straight from unpackMint; never routed through normalizeAuthority. */
  mintAuthority: string | null;
  freezeAuthority: string | null;
  observedAtSlot: number | null;
  tlv: TlvSurvey;
  extensions: MintExtensionEvidence;
};
