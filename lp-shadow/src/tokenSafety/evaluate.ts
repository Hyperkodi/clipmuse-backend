/**
 * Ordered safety evaluation for one token mint.
 *
 * Pure: no clock, no RPC, no Date.now. Everything it judges comes from facts.
 *
 * Two rules shape the ordering.
 *
 * Terminal status is reserved for data we could not read. Once the bytes are
 * untrustworthy, every downstream statement is noise, so a malformed TLV region
 * returns alone. It is deliberately NOT applied to "unsupported" or to any
 * custody fact: a token can trip six independent refusals, and telling the
 * operator only "this build doesn't recognise extension 16" while withholding a
 * live permanent delegate is a worse failure than a long list.
 *
 * Refusals are separated into categories that mean different things to a
 * person. MINT_UNREADABLE and TOKEN_TYPE_UNSUPPORTED are statements about our
 * limitations; TOKEN_CANNOT_BE_POOLED is a structural fact; CUSTODY_RISK_* are
 * the only ones that describe someone else's power over the tokens. The words
 * scam, rug and fraud appear nowhere -- every message describes a capability,
 * never an intent, because the screen proves mechanics and cannot prove motive.
 *
 * Overridable refusals exist because refusing outright would exclude 42.9% of
 * sampled venue TVL, USDC included, over a live freeze authority. A refusal
 * with a real, per-(mint, code) acknowledgement path is honest; a refusal whose
 * override is documented and never implemented is not.
 *
 * Every liveness read uses optional chaining: facts.extensions.* is null
 * whenever the extension is absent, which is the common case on a clean mint.
 */

import {
  TOKEN_MINT_SAFETY_FACTS_VERSION,
  type TokenMintSafetyFacts,
} from './facts.js';

/**
 * The wrapped-SOL mints. Their supply field is structurally unused: wrapped SOL
 * accounts hold lamports directly rather than minting, so the field reads 0 on
 * chain no matter how much is wrapped. Verified against mainnet.
 *
 * This matters because wSOL is the quote leg of every pair we screen. Reading
 * its zero as "nothing to pool" would refuse every analysis, and the refusal is
 * non-overridable, so there would be no way past it. A test pins these against
 * the SDK's NATIVE_MINT and NATIVE_MINT_2022.
 */
export const NATIVE_MINT_ADDRESSES: readonly string[] = Object.freeze([
  'So11111111111111111111111111111111111111112',
  '9pan9bMn5HatX4EJdBwg9VgCa7Uz5HL8N1m5D3NdXejP',
]);

/** Immutable, fully-disclosed fees at or below this are tokenomics, not custody risk. */
export const TOKEN_SAFETY_MAX_FIXED_TRANSFER_FEE_BPS = 500;

export type TokenSafetyRefusalCategory =
  /** The account or its TLV region does not decode. Not a judgement about the token. */
  | 'MINT_UNREADABLE'
  /** Decodes fine; this build cannot evaluate it. Not a judgement about the token. */
  | 'TOKEN_TYPE_UNSUPPORTED'
  /** Structurally or economically impossible to pool, whatever anyone intends. */
  | 'TOKEN_CANNOT_BE_POOLED'
  /** A third party can seize, freeze, tax or block right now. */
  | 'CUSTODY_RISK_ACTIVE'
  /** A third party holds an authority that switches the above on after deposit. */
  | 'CUSTODY_RISK_ARMABLE';

export type TokenSafetyRefusal = {
  code: string;
  category: TokenSafetyRefusalCategory;
  message: string;
  detail: string | null;
  extensionId: number | null;
  /** overridable === true implies category === 'CUSTODY_RISK_ARMABLE'. Not the converse. */
  overridable: boolean;
};

export type TokenSafetyWarning = {
  code: string;
  message: string;
  detail: string | null;
  extensionId: number | null;
};

export type TokenSafetyAcknowledgement = {
  mintAddress: string;
  code: string;
};

export type TokenSafetyScreenContext =
  | {
      mode: 'SELF_LAUNCH';
      founderAddress: string;
      acknowledgedRefusals?: readonly TokenSafetyAcknowledgement[];
    }
  | {
      mode: 'THIRD_PARTY';
      acknowledgedRefusals?: readonly TokenSafetyAcknowledgement[];
    };

export type TokenSafetyResult = {
  screenVersion: 2;
  mode: 'SELF_LAUNCH' | 'THIRD_PARTY';
  mintAddress: string;
  observedAtSlot: number | null;
  allowed: boolean;
  /** Messages only. Shape preserved for the launch-readiness flow. */
  refusals: string[];
  warnings: string[];
  requiresAcknowledgement: boolean;
  refusalDetails: TokenSafetyRefusal[];
  warningDetails: TokenSafetyWarning[];
  primaryCategory: TokenSafetyRefusalCategory | null;
  blockedButOverridable: boolean;
  overridableCodes: string[];
  acknowledgedCodes: string[];
  unknownExtensionIds: number[];
  evaluatedExtensionIds: number[];
};

/** Severity ordering for choosing which refusal leads the report. */
const CATEGORY_RANK: Record<TokenSafetyRefusalCategory, number> = {
  MINT_UNREADABLE: 0,
  CUSTODY_RISK_ACTIVE: 1,
  TOKEN_CANNOT_BE_POOLED: 2,
  CUSTODY_RISK_ARMABLE: 3,
  TOKEN_TYPE_UNSUPPORTED: 4,
};

type Draft = {
  refusals: TokenSafetyRefusal[];
  warnings: TokenSafetyWarning[];
};

function refuse(
  draft: Draft,
  refusal: {
    code: string;
    category: TokenSafetyRefusalCategory;
    message: string;
    detail?: string | null;
    extensionId?: number | null;
    overridable?: boolean;
  },
): void {
  const overridable = refusal.overridable ?? false;
  if (overridable && refusal.category !== 'CUSTODY_RISK_ARMABLE') {
    throw new Error(`overridable refusal ${refusal.code} must be CUSTODY_RISK_ARMABLE`);
  }
  draft.refusals.push({
    code: refusal.code,
    category: refusal.category,
    message: refusal.message,
    detail: refusal.detail ?? null,
    extensionId: refusal.extensionId ?? null,
    overridable,
  });
}

function warn(
  draft: Draft,
  warning: { code: string; message: string; detail?: string | null; extensionId?: number | null },
): void {
  draft.warnings.push({
    code: warning.code,
    message: warning.message,
    detail: warning.detail ?? null,
    extensionId: warning.extensionId ?? null,
  });
}

function finish(
  facts: TokenMintSafetyFacts,
  mode: 'SELF_LAUNCH' | 'THIRD_PARTY',
  draft: Draft,
  acknowledgements: readonly TokenSafetyAcknowledgement[],
): TokenSafetyResult {
  const acknowledgedCodes: string[] = [];
  const remaining: TokenSafetyRefusal[] = [];
  const warnings = [...draft.warnings];

  for (const refusal of draft.refusals) {
    const acknowledged = refusal.overridable && acknowledgements.some(
      (item) => item.mintAddress === facts.mintAddress && item.code === refusal.code,
    );
    if (!acknowledged) {
      remaining.push(refusal);
      continue;
    }
    acknowledgedCodes.push(refusal.code);
    warnings.push({
      code: `${refusal.code}_ACKNOWLEDGED`,
      message: `Acknowledged risk: ${refusal.message}`,
      detail: refusal.detail,
      extensionId: refusal.extensionId,
    });
  }

  // Stable sort: severity first, then the order the evaluator raised them.
  const ordered = remaining
    .map((refusal, index) => ({ refusal, index }))
    .sort((left, right) =>
      CATEGORY_RANK[left.refusal.category] - CATEGORY_RANK[right.refusal.category] ||
      left.index - right.index)
    .map((item) => item.refusal);

  return {
    screenVersion: 2,
    mode,
    mintAddress: facts.mintAddress,
    observedAtSlot: facts.observedAtSlot,
    allowed: ordered.length === 0,
    refusals: ordered.map((item) => item.message),
    warnings: warnings.map((item) => item.message),
    requiresAcknowledgement: ordered.length === 0 && warnings.length > 0,
    refusalDetails: ordered,
    warningDetails: warnings,
    primaryCategory: ordered[0]?.category ?? null,
    blockedButOverridable: ordered.length > 0 && ordered.every((item) => item.overridable),
    overridableCodes: ordered.filter((item) => item.overridable).map((item) => item.code),
    acknowledgedCodes,
    unknownExtensionIds: [...facts.tlv.unknownIds],
    evaluatedExtensionIds: [...facts.tlv.presentIds],
  };
}

export function evaluateTokenMintSafety(
  facts: TokenMintSafetyFacts,
  context: TokenSafetyScreenContext,
): TokenSafetyResult {
  // The cast is required: factsVersion is the literal type 2, so an unguarded
  // comparison is a "no overlap" error under strict TypeScript.
  if ((facts as { factsVersion?: unknown }).factsVersion !== TOKEN_MINT_SAFETY_FACTS_VERSION) {
    throw new Error('token safety facts version mismatch');
  }

  const draft: Draft = { refusals: [], warnings: [] };
  const acknowledgements = context.acknowledgedRefusals ?? [];
  const selfLaunch = context.mode === 'SELF_LAUNCH';
  const { tlv, extensions } = facts;

  // 1-4. Terminal: the bytes cannot be trusted, so nothing after them means anything.
  if (!tlv.wellFormed) {
    const fault = tlv.structuralFault;
    refuse(draft, {
      code: 'TLV_STRUCTURALLY_INVALID',
      category: 'MINT_UNREADABLE',
      message: 'I could not read this mint account - its extension data is malformed.',
      detail: fault === null
        ? null
        : `${fault.kind} at offset ${fault.offset}${'id' in fault ? `, extension ${fault.id}` : ''}`,
    });
    return finish(facts, context.mode, draft, acknowledgements);
  }
  if (tlv.duplicateIds.length > 0) {
    refuse(draft, {
      code: 'DUPLICATE_TLV_ENTRY',
      category: 'MINT_UNREADABLE',
      message: 'I could not read this mint account - it declares the same extension twice.',
      detail: `duplicate extension ids: ${tlv.duplicateIds.join(', ')}`,
    });
    return finish(facts, context.mode, draft, acknowledgements);
  }
  if (tlv.accountSideIds.length > 0) {
    refuse(draft, {
      code: 'MALFORMED_TLV_ACCOUNT_EXTENSION',
      category: 'MINT_UNREADABLE',
      message: 'I could not read this mint account - it carries token-account extensions.',
      detail: `account-side extension ids: ${tlv.accountSideIds.join(', ')}`,
    });
    return finish(facts, context.mode, draft, acknowledgements);
  }
  if (tlv.decodeErrors.length > 0) {
    refuse(draft, {
      code: 'EXTENSION_DECODE_FAILED',
      category: 'MINT_UNREADABLE',
      message: 'I could not read one of this token’s extensions.',
      detail: tlv.decodeErrors.map((item) => `${item.extensionId}: ${item.message}`).join('; '),
    });
    return finish(facts, context.mode, draft, acknowledgements);
  }

  const token2022 = facts.program === 'TOKEN_2022';

  // 5. Non-transferable is permanent and has no authority; presence is the signal.
  if (token2022 && (tlv.presentIds.includes(9) || extensions.nonTransferable === true)) {
    refuse(draft, {
      code: 'NON_TRANSFERABLE',
      category: 'TOKEN_CANNOT_BE_POOLED',
      message: 'Non-transferable tokens cannot be pooled.',
      extensionId: 9,
    });
  }

  // 6. Nothing to pool. The native mint is exempt: its supply field is never
  //    maintained, so zero there means "not tracked", not "empty".
  if (facts.supplyAtomic === '0' && !NATIVE_MINT_ADDRESSES.includes(facts.mintAddress)) {
    refuse(draft, {
      code: 'ZERO_SUPPLY',
      category: 'TOKEN_CANNOT_BE_POOLED',
      message: 'This token has no supply, so there is nothing to put in a pool.',
    });
  }

  // 7. Freeze authority. Founder-relative when the caller launched the token.
  if (selfLaunch) {
    const founderAddress = context.founderAddress;
    if (founderAddress.trim() === '') {
      refuse(draft, {
        code: 'FOUNDER_ADDRESS_UNVERIFIED',
        category: 'CUSTODY_RISK_ARMABLE',
        message:
          'No registered founder address was supplied, so freeze-authority ownership cannot be verified.',
      });
    } else if (facts.freezeAuthority !== null && facts.freezeAuthority !== founderAddress) {
      refuse(draft, {
        code: 'FREEZE_AUTHORITY_FOREIGN',
        category: 'CUSTODY_RISK_ARMABLE',
        message: 'Freeze authority is held by an address other than the registered founder.',
      });
    } else if (facts.freezeAuthority !== null) {
      warn(draft, {
        code: 'FOUNDER_RETAINS_FREEZE_AUTHORITY',
        message: 'You retain freeze authority and can freeze the managed position.',
      });
    }
  } else if (facts.freezeAuthority !== null) {
    refuse(draft, {
      code: 'FREEZE_AUTHORITY_LIVE',
      category: 'CUSTODY_RISK_ARMABLE',
      message:
        'Someone else holds an authority that can freeze your position after you deposit, leaving no way to withdraw.',
      detail: `freeze authority: ${facts.freezeAuthority}`,
      overridable: true,
    });
  }

  if (token2022) {
    // 8. Paused right now.
    if (extensions.pausable?.liveness === 'ACTIVE') {
      refuse(draft, {
        code: 'TOKEN_PAUSED',
        category: 'TOKEN_CANNOT_BE_POOLED',
        message: 'This token cannot be placed in a liquidity pool: transfers are currently paused.',
        extensionId: 26,
      });
    }

    // 9. A permanent delegate can move pooled tokens without any signature.
    if (extensions.permanentDelegate?.liveness === 'ACTIVE') {
      refuse(draft, {
        code: 'PERMANENT_DELEGATE_ACTIVE',
        category: 'CUSTODY_RISK_ACTIVE',
        message: 'Permanent delegate can seize tokens from the project wallet.',
        detail: `delegate: ${extensions.permanentDelegate.delegate ?? 'unknown'}`,
        extensionId: 12,
      });
    }

    // 10-11. Authorities that switch on a block after the deposit lands.
    if (extensions.permissionedBurn?.liveness === 'DORMANT_BUT_ARMABLE') {
      refuse(draft, {
        code: 'PERMISSIONED_BURN_AUTHORITY_LIVE',
        category: 'CUSTODY_RISK_ARMABLE',
        message: 'Someone else holds an authority that can burn these tokens after you deposit.',
        extensionId: 28,
        overridable: true,
      });
    }
    if (extensions.pausable?.liveness === 'DORMANT_BUT_ARMABLE') {
      refuse(draft, {
        code: 'PAUSE_AUTHORITY_LIVE',
        category: 'CUSTODY_RISK_ARMABLE',
        message:
          'Someone else holds an authority that can pause all transfers after you deposit, leaving no way to withdraw.',
        extensionId: 26,
        overridable: true,
      });
    }

    // 12. Default account state is gated on the mint freeze authority.
    const defaultState = extensions.defaultAccountState;
    if (defaultState?.liveness === 'ACTIVE') {
      refuse(draft, {
        code: 'DEFAULT_ACCOUNT_STATE_FROZEN',
        category: 'TOKEN_CANNOT_BE_POOLED',
        message: 'This token cannot be pooled: new token accounts are frozen by default.',
        extensionId: 6,
      });
    } else if (defaultState?.liveness === 'DORMANT_BUT_ARMABLE') {
      refuse(draft, {
        code: 'DEFAULT_ACCOUNT_STATE_ARMABLE',
        category: 'CUSTODY_RISK_ARMABLE',
        message:
          'Someone else can make new token accounts frozen by default after you deposit.',
        extensionId: 6,
        overridable: true,
      });
    } else if (defaultState?.liveness === 'UNKNOWN') {
      refuse(draft, {
        code: 'DEFAULT_ACCOUNT_STATE_UNINITIALIZED',
        category: 'MINT_UNREADABLE',
        message: 'I could not read this token’s default account state.',
        detail: `raw state byte: ${defaultState.state}`,
        extensionId: 6,
      });
    }

    // 13. A hook can be installed later and block the withdrawal.
    if (extensions.transferHook?.liveness === 'ACTIVE') {
      refuse(draft, {
        code: 'TRANSFER_HOOK_ACTIVE',
        category: 'CUSTODY_RISK_ACTIVE',
        message: 'Transfer hook runs arbitrary code on every transfer.',
        detail: `hook program: ${extensions.transferHook.programId ?? 'unknown'}`,
        extensionId: 14,
      });
    } else if (extensions.transferHook?.liveness === 'DORMANT_BUT_ARMABLE') {
      refuse(draft, {
        code: 'TRANSFER_HOOK_ARMABLE',
        category: 'CUSTODY_RISK_ARMABLE',
        message:
          'No transfer hook is installed today, but someone else holds an authority that can install one after you deposit and block your withdrawal.',
        extensionId: 14,
        overridable: true,
      });
    }

    // 14. Transfer fee. An immutable disclosed fee is tokenomics, not custody.
    const transferFee = extensions.transferFee;
    if (transferFee?.liveness === 'ACTIVE') {
      const immutable = transferFee.transferFeeConfigAuthority === null &&
        transferFee.withdrawWithheldAuthority === null;
      if (!immutable) {
        refuse(draft, {
          code: 'TRANSFER_FEE_ACTIVE',
          category: 'CUSTODY_RISK_ACTIVE',
          message: 'Transfer fee makes position amounts unreliable.',
          detail: `${transferFee.effectiveBps} bps, and an authority can still change it`,
          extensionId: 1,
        });
      } else if (transferFee.effectiveBps > TOKEN_SAFETY_MAX_FIXED_TRANSFER_FEE_BPS) {
        refuse(draft, {
          code: 'TRANSFER_FEE_EXCESSIVE',
          category: 'TOKEN_CANNOT_BE_POOLED',
          message: 'This token charges too high a transfer fee to work in a liquidity pool.',
          detail: `${transferFee.effectiveBps} bps`,
          extensionId: 1,
        });
      } else {
        warn(draft, {
          code: 'TRANSFER_FEE_FIXED',
          message: `This token charges a fixed ${transferFee.effectiveBps} bps transfer fee that nobody can change.`,
          extensionId: 1,
        });
      }
    } else if (transferFee?.liveness === 'DORMANT_BUT_ARMABLE') {
      refuse(draft, {
        code: 'TRANSFER_FEE_ARMABLE',
        category: 'CUSTODY_RISK_ARMABLE',
        message:
          'This token charges no transfer fee today, but someone else holds an authority that can raise one after you deposit.',
        extensionId: 1,
        overridable: true,
      });
    }
  }

  // 15. Mint authority. Under SELF_LAUNCH it is the founder we are onboarding.
  if (facts.mintAuthority !== null) {
    if (selfLaunch) {
      warn(draft, {
        code: 'MINT_AUTHORITY_LIVE',
        message: 'Mint authority is still active and can change the circulating supply.',
      });
    } else {
      refuse(draft, {
        code: 'MINT_AUTHORITY_LIVE',
        category: 'CUSTODY_RISK_ARMABLE',
        message:
          'Someone else can mint unlimited new tokens and drain the pool’s SOL in a single transaction.',
        detail: `mint authority: ${facts.mintAuthority}`,
        overridable: true,
      });
    }
  }

  // 16. Extensions this build has never reviewed. A limitation, not an accusation.
  if (token2022 && tlv.unknownIds.length > 0) {
    refuse(draft, {
      code: 'UNKNOWN_MINT_EXTENSION',
      category: 'TOKEN_TYPE_UNSUPPORTED',
      message:
        'I cannot evaluate this token - it uses a Token-2022 extension this build does not recognise. That is a limitation on my side, not a judgement about the token.',
      detail: `unrecognised extension ids: ${tlv.unknownIds.join(', ')}`,
    });
  }

  // 17. Known but undecodable at this SDK pin.
  if (token2022 && tlv.presentIds.includes(24)) {
    refuse(draft, {
      code: 'EXTENSION_NOT_DECODABLE_AT_SDK_PIN',
      category: 'TOKEN_TYPE_UNSUPPORTED',
      message:
        'I cannot evaluate this token - it uses confidential mint/burn, which this build cannot read.',
      extensionId: 24,
    });
  }

  // 18. Warnings, in fixed order.
  if (token2022) {
    if (extensions.mintCloseAuthority?.closeAuthority != null) {
      warn(draft, {
        code: 'MINT_CLOSE_AUTHORITY_PRESENT',
        message: 'Someone else can close this mint account once its supply reaches zero.',
        extensionId: 3,
      });
    }
    if (extensions.transferFee?.withdrawWithheldAuthority != null) {
      warn(draft, {
        code: 'WITHHELD_FEE_AUTHORITY_LIVE',
        message: 'Someone else can collect the transfer fees withheld by this token.',
        extensionId: 1,
      });
    }
    if (extensions.confidentialTransfer !== null) {
      warn(draft, {
        code: 'CONFIDENTIAL_BALANCES_SUPPORTED',
        message: 'This token supports confidential balances, so holdings may not be fully visible.',
        extensionId: 4,
      });
      if (extensions.confidentialTransfer.autoApproveNewAccounts) {
        warn(draft, {
          code: 'CONFIDENTIAL_AUTO_APPROVE',
          message: 'This token automatically approves new confidential accounts.',
          extensionId: 4,
        });
      }
    }
    if (extensions.hasConfidentialTransferFee) {
      warn(draft, {
        code: 'CONFIDENTIAL_FEE_CONFIG_PRESENT',
        message: 'This token carries a confidential transfer-fee configuration.',
        extensionId: 16,
      });
    }
    if (extensions.scaledUiAmount !== null || extensions.interestBearing !== null) {
      warn(draft, {
        code: 'UI_AMOUNT_RESCALED',
        message: 'Displayed balances for this token are rescaled and differ from raw amounts.',
      });
    }
    if (extensions.scaledUiAmount?.scheduledChangePending === true) {
      warn(draft, {
        code: 'UI_AMOUNT_SCHEDULED_CHANGE',
        message: 'This token has a scheduled change to how balances are displayed.',
        extensionId: 25,
      });
    }
    if (extensions.scaledUiAmount?.authority != null) {
      warn(draft, {
        code: 'UI_AMOUNT_AUTHORITY_LIVE',
        message: 'Someone else can rescale how this token’s balances are displayed.',
        extensionId: 25,
      });
    }
    if (extensions.metadataPointer?.authority != null) {
      warn(draft, {
        code: 'METADATA_REPOINTABLE',
        message: 'Someone else can change where this token’s name and symbol come from.',
        extensionId: 18,
      });
    }
    if (extensions.hasTokenMetadata) {
      warn(draft, {
        code: 'LABEL_MUTABLE',
        message: 'This token’s name and symbol are stored on-chain and may change.',
        extensionId: 19,
      });
    }
  }

  return finish(facts, context.mode, draft, acknowledgements);
}
