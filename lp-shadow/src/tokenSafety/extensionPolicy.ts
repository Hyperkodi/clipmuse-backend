/**
 * Token-2022 extension tables, keyed on raw numeric TLV ids.
 *
 * Deliberately not a switch over the SDK's ExtensionType enum. The TLV walk in
 * ./tlv.ts emits unvalidated readUInt16LE values, so enum exhaustiveness is a
 * lie at runtime: an id the installed SDK has no name for still appears on
 * chain, and a screen that only knows named cases would wave it through.
 *
 * The lengths below are kept as literals rather than read from the SDK's
 * getTypeLen, which ends in a default throw and would turn an unrecognised id
 * into an exception instead of a refusal. A test pins every entry here against
 * getTypeLen for the ids where that function does answer, so drift fails loudly.
 */

/** A test asserts the installed package still matches, so a bump is not silent. */
export const MINT_EXTENSION_POLICY_SDK_PIN = '0.4.15';
export const MINT_EXTENSION_POLICY_REVIEWED_ON = '2026-08-18';

/**
 * Extensions that belong on token accounts, not mints. Finding one in a mint
 * TLV region means the data is malformed or a token account was parsed as a
 * mint, which is a different failure from "this build is too old to know it".
 */
export const ACCOUNT_EXTENSION_IDS: ReadonlySet<number> = new Set([
  2, 5, 7, 8, 11, 13, 15, 17, 27,
]);

/** Mint-side ids this build has reviewed. Anything else is unknown by definition. */
export const MINT_EXTENSION_IDS: ReadonlySet<number> = new Set([
  0, 1, 3, 4, 6, 9, 10, 12, 14, 16, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28,
]);

/**
 * Exact payload length per id. Ids 16, 17, 19 and 24 are absent on purpose:
 * their on-chain length is variable, so only the bounds check applies to them.
 */
export const TLV_FIXED_LENGTHS: ReadonlyMap<number, number> = new Map([
  [0, 0],
  [1, 108],
  [2, 8],
  [3, 32],
  [4, 65],
  [5, 295],
  [6, 1],
  [7, 0],
  [8, 1],
  [9, 0],
  [10, 52],
  [11, 1],
  [12, 32],
  [13, 0],
  [14, 64],
  [15, 1],
  [18, 64],
  [20, 64],
  [21, 80],
  [22, 64],
  [23, 72],
  [25, 56],
  [26, 33],
  [27, 0],
  [28, 32],
]);

const MINT_EXTENSION_NAMES: ReadonlyMap<number, string> = new Map([
  [0, 'Uninitialized'],
  [1, 'TransferFeeConfig'],
  [3, 'MintCloseAuthority'],
  [4, 'ConfidentialTransferMint'],
  [6, 'DefaultAccountState'],
  [9, 'NonTransferable'],
  [10, 'InterestBearingConfig'],
  [12, 'PermanentDelegate'],
  [14, 'TransferHook'],
  [16, 'ConfidentialTransferFeeConfig'],
  [18, 'MetadataPointer'],
  [19, 'TokenMetadata'],
  [20, 'GroupPointer'],
  [21, 'TokenGroup'],
  [22, 'GroupMemberPointer'],
  [23, 'TokenGroupMember'],
  [24, 'ConfidentialMintBurn'],
  [25, 'ScaledUiAmountConfig'],
  [26, 'PausableConfig'],
  [28, 'PermissionedBurn'],
]);

export function isKnownMintExtension(id: number): boolean {
  return MINT_EXTENSION_IDS.has(id);
}

export function mintExtensionName(id: number): string | null {
  return MINT_EXTENSION_NAMES.get(id) ?? null;
}
