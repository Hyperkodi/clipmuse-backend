/**
 * Bounds-checked walk of a Token-2022 mint TLV extension region.
 *
 * This exists because getExtensionTypes cannot be trusted with hostile bytes.
 * Given a mint that declares PermanentDelegate with length 32 and then supplies
 * no payload at all, getExtensionTypes reports [12] and getPermanentDelegate
 * returns the zero pubkey rather than throwing. Normalise that zero to null --
 * the obvious thing to do -- and a mint whose owner can seize tokens from any
 * holder screens as having no permanent delegate. Verified against the pinned
 * SDK. A partial payload is worse: the getter assembles a key from whatever
 * bytes happen to follow in the buffer.
 *
 * So the region is measured before anything decodes it. Every entry must fit
 * inside the buffer, and any id with a known fixed length must declare exactly
 * that length. A survey that is not wellFormed is a terminal refusal; SDK
 * getters may only run once the bytes have been proven to line up.
 *
 * surveyMintTlv never throws. Malformed input is a finding, not an exception --
 * a screen that crashes on a hostile mint is a screen that fails open.
 */

import { ACCOUNT_EXTENSION_IDS, MINT_EXTENSION_IDS, TLV_FIXED_LENGTHS } from './extensionPolicy.js';

export type TlvEntry = {
  id: number;
  declaredLength: number;
  dataOffset: number;
};

export type TlvStructuralFault =
  | { kind: 'TRUNCATED_HEADER'; offset: number; remaining: number }
  | {
      kind: 'TRUNCATED_ENTRY';
      offset: number;
      id: number;
      declaredLength: number;
      remaining: number;
    }
  | {
      kind: 'LENGTH_MISMATCH';
      offset: number;
      id: number;
      declaredLength: number;
      expectedLength: number;
    };

export type TlvDecodeError = {
  extensionId: number;
  message: string;
};

export type TlvSurvey = {
  wellFormed: boolean;
  structuralFault: TlvStructuralFault | null;
  /** Walk order. Duplicates and id 0 are retained. */
  entries: TlvEntry[];
  rawIds: number[];
  /** rawIds minus every 0, deduplicated, ascending. */
  presentIds: number[];
  duplicateIds: number[];
  /** Present, mint-side, and unrecognised by this build. */
  unknownIds: number[];
  accountSideIds: number[];
  /** Populated by later getter calls, never by the walk itself. */
  decodeErrors: TlvDecodeError[];
};

const TLV_HEADER_BYTES = 4;

/** Legacy SPL mints have no TLV region at all. */
export function emptyTlvSurvey(): TlvSurvey {
  return {
    wellFormed: true,
    structuralFault: null,
    entries: [],
    rawIds: [],
    presentIds: [],
    duplicateIds: [],
    unknownIds: [],
    accountSideIds: [],
    decodeErrors: [],
  };
}

function ascending(values: Iterable<number>): number[] {
  return [...values].sort((left, right) => left - right);
}

function summarize(entries: TlvEntry[], fault: TlvStructuralFault | null): TlvSurvey {
  const rawIds = entries.map((item) => item.id);
  const meaningfulIds = rawIds.filter((id) => id !== 0);
  const seen = new Set<number>();
  const duplicated = new Set<number>();
  for (const id of meaningfulIds) {
    if (seen.has(id)) duplicated.add(id);
    seen.add(id);
  }
  const presentIds = ascending(seen);
  return {
    wellFormed: fault === null,
    structuralFault: fault,
    entries,
    rawIds,
    presentIds,
    duplicateIds: ascending(duplicated),
    unknownIds: presentIds.filter(
      (id) => !MINT_EXTENSION_IDS.has(id) && !ACCOUNT_EXTENSION_IDS.has(id),
    ),
    accountSideIds: presentIds.filter((id) => ACCOUNT_EXTENSION_IDS.has(id)),
    decodeErrors: [],
  };
}

function isAllZero(bytes: Buffer): boolean {
  return bytes.every((byte) => byte === 0);
}

/**
 * Measure the TLV region without decoding any payload. Stops at the first
 * structural fault and reports the entries proven sound up to that point.
 */
export function surveyMintTlv(tlvData: Buffer): TlvSurvey {
  const entries: TlvEntry[] = [];
  let fault: TlvStructuralFault | null = null;
  let offset = 0;

  while (offset < tlvData.length) {
    const remaining = tlvData.length - offset;

    if (remaining < TLV_HEADER_BYTES) {
      // A short all-zero tail is 4-byte alignment padding, not corruption.
      if (isAllZero(tlvData.subarray(offset))) break;
      fault = { kind: 'TRUNCATED_HEADER', offset, remaining };
      break;
    }

    const id = tlvData.readUInt16LE(offset);
    const declaredLength = tlvData.readUInt16LE(offset + 2);

    if (id === 0 && declaredLength === 0) {
      offset += TLV_HEADER_BYTES;
      entries.push({ id: 0, declaredLength: 0, dataOffset: offset });
      continue;
    }

    const payloadRemaining = remaining - TLV_HEADER_BYTES;
    if (declaredLength > payloadRemaining) {
      fault = {
        kind: 'TRUNCATED_ENTRY',
        offset,
        id,
        declaredLength,
        remaining: payloadRemaining,
      };
      break;
    }

    const expectedLength = TLV_FIXED_LENGTHS.get(id);
    if (expectedLength !== undefined && expectedLength !== declaredLength) {
      fault = {
        kind: 'LENGTH_MISMATCH',
        offset,
        id,
        declaredLength,
        expectedLength,
      };
      break;
    }

    entries.push({ id, declaredLength, dataOffset: offset + TLV_HEADER_BYTES });
    offset += TLV_HEADER_BYTES + declaredLength;
  }

  return summarize(entries, fault);
}
