/**
 * Decode a mint account into safety facts v2.
 *
 * Ordering is a security property, not a style choice. The TLV region is
 * surveyed first (./tlv.ts), and the SDK getters run only once that survey
 * reports the bytes well-formed. Running them first would defeat the survey
 * entirely: a truncated entry decodes silently to the zero pubkey rather than
 * throwing, and the zero pubkey is also what a *revoked* authority looks like.
 * Measured first, decoded second, those two cases stay distinguishable.
 *
 * Every getter is additionally wrapped, because a getter that throws on one
 * extension must not lose the facts already gathered from the others. A throw
 * is recorded in tlv.decodeErrors, which the evaluator treats as terminally
 * unreadable.
 *
 * Anything that cannot be decoded is absent, and absent is never safe -- the
 * evaluator refuses on decodeErrors rather than proceeding with a partial
 * picture.
 */

import {
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  calculateFee,
  getDefaultAccountState,
  getGroupMemberPointerState,
  getGroupPointerState,
  getInterestBearingMintConfigState,
  getMetadataPointerState,
  getMintCloseAuthority,
  getPausableConfig,
  getPermanentDelegate,
  getPermissionedBurn,
  getScaledUiAmountConfig,
  getTransferFeeConfig,
  getTransferHook,
  unpackMint,
  type Mint,
} from '@solana/spl-token';
import { PublicKey, type AccountInfo, type Connection } from '@solana/web3.js';
import Decimal from 'decimal.js';
import {
  TOKEN_MINT_SAFETY_FACTS_VERSION,
  classifyDefaultAccountState,
  classifyMintCloseAuthority,
  classifyPausable,
  classifyPermanentDelegate,
  classifyPermissionedBurn,
  classifyTransferFee,
  classifyTransferHook,
  normalizeAuthority,
  type MintExtensionEvidence,
  type TokenMintSafetyFacts,
} from './facts.js';
import { emptyTlvSurvey, surveyMintTlv, type TlvSurvey } from './tlv.js';

export type TokenMintAccountDetails = {
  mintAddress: string;
  programId: string;
  decimals: number;
  supplyAtomic: string;
  supplyTokens: string;
  safety: TokenMintSafetyFacts;
};

/** Extension ids, named here so the decode reads as prose rather than integers. */
const TRANSFER_FEE_CONFIG = 1;
const MINT_CLOSE_AUTHORITY = 3;
const CONFIDENTIAL_TRANSFER_MINT = 4;
const DEFAULT_ACCOUNT_STATE = 6;
const NON_TRANSFERABLE = 9;
const INTEREST_BEARING = 10;
const PERMANENT_DELEGATE = 12;
const TRANSFER_HOOK = 14;
const CONFIDENTIAL_TRANSFER_FEE = 16;
const METADATA_POINTER = 18;
const TOKEN_METADATA = 19;
const GROUP_POINTER = 20;
const TOKEN_GROUP = 21;
const GROUP_MEMBER_POINTER = 22;
const TOKEN_GROUP_MEMBER = 23;
const CONFIDENTIAL_MINT_BURN = 24;
const SCALED_UI_AMOUNT = 25;
const PAUSABLE = 26;
const PERMISSIONED_BURN = 28;

const CONFIDENTIAL_TRANSFER_MINT_BYTES = 65;

function emptyEvidence(): MintExtensionEvidence {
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

/**
 * Run one getter, recording a throw rather than letting it discard the facts
 * already collected. A recorded error is terminal downstream.
 */
function decodeOne<T>(survey: TlvSurvey, extensionId: number, read: () => T): T | null {
  try {
    return read();
  } catch (error) {
    survey.decodeErrors.push({
      extensionId,
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * The transfer fee that could ever be charged, taken across both schedules.
 * Deliberately clock-free: a fee committed to a future epoch must read as live
 * now, so a stale or missing epoch cannot make it look harmless. calculateFee
 * is used rather than a bare basis-points comparison because a schedule with a
 * maximumFee of zero charges nothing regardless of its rate.
 */
function transferFeeEvidence(mint: Mint, decimals: number, survey: TlvSurvey) {
  const config = decodeOne(survey, TRANSFER_FEE_CONFIG, () => getTransferFeeConfig(mint));
  if (config === null || config === undefined) return null;
  const probe = 10n ** BigInt(decimals);
  const olderFee = calculateFee(config.olderTransferFee, probe);
  const newerFee = calculateFee(config.newerTransferFee, probe);
  const feeMax = olderFee > newerFee ? olderFee : newerFee;
  const effectiveBps = feeMax === 0n
    ? 0
    : Math.max(
      config.olderTransferFee.transferFeeBasisPoints,
      config.newerTransferFee.transferFeeBasisPoints,
    );
  const partial = {
    transferFeeConfigAuthority: normalizeAuthority(config.transferFeeConfigAuthority),
    withdrawWithheldAuthority: normalizeAuthority(config.withdrawWithheldAuthority),
    feeMaxAtomic: feeMax.toString(),
    effectiveBps,
  };
  return { ...partial, liveness: classifyTransferFee(partial) };
}

/**
 * No getter exists for this extension at the pinned SDK version, so the 65-byte
 * payload is read directly from the offset our own survey recorded. Reading it
 * through getExtensionData would reintroduce the unbounded walk the survey
 * exists to replace.
 */
function confidentialTransferEvidence(tlvData: Buffer, survey: TlvSurvey) {
  const entry = survey.entries.find((item) => item.id === CONFIDENTIAL_TRANSFER_MINT);
  if (entry === undefined) return null;
  return decodeOne(survey, CONFIDENTIAL_TRANSFER_MINT, () => {
    const payload = tlvData.subarray(entry.dataOffset, entry.dataOffset + CONFIDENTIAL_TRANSFER_MINT_BYTES);
    if (payload.length !== CONFIDENTIAL_TRANSFER_MINT_BYTES) {
      throw new Error('confidential transfer payload is shorter than its declared length');
    }
    const auditor = payload.subarray(33, 65);
    return {
      authority: normalizeAuthority(new PublicKey(payload.subarray(0, 32))),
      autoApproveNewAccounts: payload[32] !== 0,
      auditorPresent: auditor.some((byte) => byte !== 0),
    };
  });
}

function collectEvidence(
  mint: Mint,
  decimals: number,
  freezeAuthority: string | null,
  survey: TlvSurvey,
): MintExtensionEvidence {
  const evidence = emptyEvidence();
  const present = new Set(survey.presentIds);

  if (present.has(TRANSFER_FEE_CONFIG)) {
    evidence.transferFee = transferFeeEvidence(mint, decimals, survey);
  }
  if (present.has(MINT_CLOSE_AUTHORITY)) {
    const decoded = decodeOne(survey, MINT_CLOSE_AUTHORITY, () => getMintCloseAuthority(mint));
    if (decoded != null) {
      const closeAuthority = normalizeAuthority(decoded.closeAuthority);
      evidence.mintCloseAuthority = {
        closeAuthority,
        liveness: classifyMintCloseAuthority({ closeAuthority }),
      };
    }
  }
  if (present.has(CONFIDENTIAL_TRANSFER_MINT)) {
    evidence.confidentialTransfer = confidentialTransferEvidence(mint.tlvData, survey);
  }
  if (present.has(DEFAULT_ACCOUNT_STATE)) {
    const decoded = decodeOne(survey, DEFAULT_ACCOUNT_STATE, () => getDefaultAccountState(mint));
    if (decoded != null) {
      evidence.defaultAccountState = {
        state: decoded.state,
        liveness: classifyDefaultAccountState(decoded.state, freezeAuthority),
      };
    }
  }
  if (present.has(NON_TRANSFERABLE)) {
    evidence.nonTransferable = true;
  }
  if (present.has(INTEREST_BEARING)) {
    const decoded = decodeOne(
      survey,
      INTEREST_BEARING,
      () => getInterestBearingMintConfigState(mint),
    );
    if (decoded != null) {
      evidence.interestBearing = {
        rateAuthority: normalizeAuthority(decoded.rateAuthority),
        currentRate: decoded.currentRate,
      };
    }
  }
  if (present.has(PERMANENT_DELEGATE)) {
    const decoded = decodeOne(survey, PERMANENT_DELEGATE, () => getPermanentDelegate(mint));
    if (decoded != null) {
      const delegate = normalizeAuthority(decoded.delegate);
      evidence.permanentDelegate = {
        delegate,
        liveness: classifyPermanentDelegate({ delegate }),
      };
    }
  }
  if (present.has(TRANSFER_HOOK)) {
    const decoded = decodeOne(survey, TRANSFER_HOOK, () => getTransferHook(mint));
    if (decoded != null) {
      const partial = {
        authority: normalizeAuthority(decoded.authority),
        programId: normalizeAuthority(decoded.programId),
      };
      evidence.transferHook = { ...partial, liveness: classifyTransferHook(partial) };
    }
  }
  if (present.has(METADATA_POINTER)) {
    const decoded = decodeOne(survey, METADATA_POINTER, () => getMetadataPointerState(mint));
    if (decoded != null) {
      evidence.metadataPointer = {
        authority: normalizeAuthority(decoded.authority),
        metadataAddress: normalizeAuthority(decoded.metadataAddress),
      };
    }
  }
  if (present.has(GROUP_POINTER)) {
    const decoded = decodeOne(survey, GROUP_POINTER, () => getGroupPointerState(mint));
    if (decoded != null) {
      evidence.groupPointer = {
        authority: normalizeAuthority(decoded.authority),
        groupAddress: normalizeAuthority(decoded.groupAddress),
      };
    }
  }
  if (present.has(GROUP_MEMBER_POINTER)) {
    const decoded = decodeOne(survey, GROUP_MEMBER_POINTER, () => getGroupMemberPointerState(mint));
    if (decoded != null) {
      evidence.groupMemberPointer = {
        authority: normalizeAuthority(decoded.authority),
        memberAddress: normalizeAuthority(decoded.memberAddress),
      };
    }
  }
  if (present.has(SCALED_UI_AMOUNT)) {
    const decoded = decodeOne(survey, SCALED_UI_AMOUNT, () => getScaledUiAmountConfig(mint));
    if (decoded != null) {
      evidence.scaledUiAmount = {
        authority: normalizeAuthority(decoded.authority),
        multiplier: Number(decoded.multiplier),
        scheduledChangePending: null,
      };
    }
  }
  if (present.has(PAUSABLE)) {
    const decoded = decodeOne(survey, PAUSABLE, () => getPausableConfig(mint));
    if (decoded != null) {
      const partial = {
        authority: normalizeAuthority(decoded.authority),
        paused: Boolean(decoded.paused),
      };
      evidence.pausable = { ...partial, liveness: classifyPausable(partial) };
    }
  }
  if (present.has(PERMISSIONED_BURN)) {
    const decoded = decodeOne(survey, PERMISSIONED_BURN, () => getPermissionedBurn(mint));
    if (decoded != null) {
      const authority = normalizeAuthority(decoded.authority);
      evidence.permissionedBurn = {
        authority,
        liveness: classifyPermissionedBurn({ authority }),
      };
    }
  }

  evidence.hasConfidentialTransferFee = present.has(CONFIDENTIAL_TRANSFER_FEE);
  evidence.hasTokenMetadata = present.has(TOKEN_METADATA);
  evidence.hasTokenGroup = present.has(TOKEN_GROUP);
  evidence.hasTokenGroupMember = present.has(TOKEN_GROUP_MEMBER);
  evidence.hasConfidentialMintBurn = present.has(CONFIDENTIAL_MINT_BURN);
  return evidence;
}

export function decodeTokenMintDetails(
  mintAddress: PublicKey,
  account: AccountInfo<Buffer>,
  options: { slot?: number } = {},
): TokenMintAccountDetails {
  const isLegacy = account.owner.equals(TOKEN_PROGRAM_ID);
  const isToken2022 = account.owner.equals(TOKEN_2022_PROGRAM_ID);
  if (!isLegacy && !isToken2022) {
    throw new Error(`unsupported token mint owner ${account.owner.toBase58()}`);
  }

  const mint = unpackMint(mintAddress, account, account.owner);
  if (!mint.isInitialized) throw new Error(`token mint ${mintAddress.toBase58()} is not initialized`);

  // unpackMint normalizes these through their option discriminants, so a zero
  // here is a genuine address rather than the revoked sentinel the extension
  // getters use. normalizeAuthority must not touch them.
  const mintAuthority = mint.mintAuthority?.toBase58() ?? null;
  const freezeAuthority = mint.freezeAuthority?.toBase58() ?? null;

  const survey = isToken2022 ? surveyMintTlv(mint.tlvData) : emptyTlvSurvey();
  // Getters only run once the bytes are proven to line up.
  const extensions = isToken2022 && survey.wellFormed
    ? collectEvidence(mint, mint.decimals, freezeAuthority, survey)
    : emptyEvidence();

  return {
    mintAddress: mintAddress.toBase58(),
    programId: account.owner.toBase58(),
    decimals: mint.decimals,
    supplyAtomic: mint.supply.toString(),
    supplyTokens: new Decimal(mint.supply.toString())
      .div(new Decimal(10).pow(mint.decimals))
      .toString(),
    safety: {
      factsVersion: TOKEN_MINT_SAFETY_FACTS_VERSION,
      mintAddress: mintAddress.toBase58(),
      program: isLegacy ? 'LEGACY_SPL' : 'TOKEN_2022',
      decimals: mint.decimals,
      supplyAtomic: mint.supply.toString(),
      mintAuthority,
      freezeAuthority,
      observedAtSlot: options.slot ?? null,
      tlv: survey,
      extensions,
    },
  };
}

export function decodeTokenMintAccount(
  mintAddress: PublicKey,
  account: AccountInfo<Buffer>,
): TokenMintSafetyFacts {
  return decodeTokenMintDetails(mintAddress, account).safety;
}

export async function readTokenMintDetails(
  connection: Pick<Connection, 'getAccountInfo'>,
  mintAddress: PublicKey,
): Promise<TokenMintAccountDetails> {
  const account = await connection.getAccountInfo(mintAddress, 'confirmed');
  if (!account) throw new Error(`token mint ${mintAddress.toBase58()} was not found`);
  return decodeTokenMintDetails(mintAddress, account);
}

export async function readTokenMintSafetyFacts(
  connection: Pick<Connection, 'getAccountInfo'>,
  mintAddress: PublicKey,
): Promise<TokenMintSafetyFacts> {
  const account = await connection.getAccountInfo(mintAddress, 'confirmed');
  if (!account) throw new Error(`token mint ${mintAddress.toBase58()} was not found`);
  return decodeTokenMintAccount(mintAddress, account);
}

/**
 * Reads the mint together with the slot it was observed at, so a later screen
 * can state how fresh its verdict is. The epoch is deliberately absent: no
 * refusal depends on a clock, precisely so a stale one cannot make a live
 * transfer fee look harmless.
 */
export async function readTokenMintDetailsWithContext(
  connection: Pick<Connection, 'getAccountInfoAndContext'>,
  mintAddress: PublicKey,
): Promise<TokenMintAccountDetails> {
  const response = await connection.getAccountInfoAndContext(mintAddress, 'confirmed');
  if (!response.value) throw new Error(`token mint ${mintAddress.toBase58()} was not found`);
  return decodeTokenMintDetails(mintAddress, response.value, { slot: response.context.slot });
}
