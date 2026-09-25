import { describe, expect, it } from 'vitest';
import { surveyMintTlv, emptyTlvSurvey } from '../src/tokenSafety/tlv.js';

/** Build a TLV header for one entry. */
function header(id: number, declaredLength: number): Buffer {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt16LE(id, 0);
  buffer.writeUInt16LE(declaredLength, 2);
  return buffer;
}

function entry(id: number, payload: Buffer): Buffer {
  return Buffer.concat([header(id, payload.length), payload]);
}

const delegate = entry(12, Buffer.alloc(32, 9));
const closeAuthority = entry(3, Buffer.alloc(32, 4));

describe('mint TLV survey', () => {
  it('reports a clean empty survey for a buffer with no extensions', () => {
    const survey = surveyMintTlv(Buffer.alloc(0));

    expect(survey.wellFormed).toBe(true);
    expect(survey.structuralFault).toBeNull();
    expect(survey.entries).toEqual([]);
    expect(survey.presentIds).toEqual([]);
  });

  it('walks a single well-formed entry', () => {
    const survey = surveyMintTlv(delegate);

    expect(survey.wellFormed).toBe(true);
    expect(survey.entries).toEqual([{ id: 12, declaredLength: 32, dataOffset: 4 }]);
    expect(survey.presentIds).toEqual([12]);
    expect(survey.rawIds).toEqual([12]);
  });

  it('walks several entries in buffer order and reports ids ascending', () => {
    const survey = surveyMintTlv(Buffer.concat([delegate, closeAuthority]));

    expect(survey.wellFormed).toBe(true);
    expect(survey.rawIds).toEqual([12, 3]);
    expect(survey.presentIds).toEqual([3, 12]);
    expect(survey.entries[1]).toEqual({ id: 3, declaredLength: 32, dataOffset: 40 });
  });

  // --- the security cases -------------------------------------------------

  it('refuses a permanent-delegate entry that declares 32 bytes and supplies none', () => {
    // The live bypass: getExtensionTypes reports [12] and getPermanentDelegate
    // returns the zero pubkey, which normalizes to null, which reads as
    // "no permanent delegate". The walk must catch this structurally.
    const survey = surveyMintTlv(header(12, 32));

    expect(survey.wellFormed).toBe(false);
    expect(survey.structuralFault).toEqual({
      kind: 'TRUNCATED_ENTRY',
      offset: 0,
      id: 12,
      declaredLength: 32,
      remaining: 0,
    });
  });

  it('refuses a partially-supplied payload that would be read out of bounds', () => {
    // 10 bytes supplied against a declared 32: the SDK returns a partial key
    // assembled from whatever follows in memory.
    const survey = surveyMintTlv(Buffer.concat([header(12, 32), Buffer.alloc(10, 7)]));

    expect(survey.wellFormed).toBe(false);
    expect(survey.structuralFault?.kind).toBe('TRUNCATED_ENTRY');
  });

  it('refuses a declared length that disagrees with the known fixed length', () => {
    const survey = surveyMintTlv(Buffer.concat([header(12, 16), Buffer.alloc(16, 7)]));

    expect(survey.wellFormed).toBe(false);
    expect(survey.structuralFault).toEqual({
      kind: 'LENGTH_MISMATCH',
      offset: 0,
      id: 12,
      declaredLength: 16,
      expectedLength: 32,
    });
  });

  it('stops at a truncated header with a non-zero tail', () => {
    const survey = surveyMintTlv(Buffer.concat([delegate, Buffer.from([7, 0])]));

    expect(survey.wellFormed).toBe(false);
    expect(survey.structuralFault).toEqual({ kind: 'TRUNCATED_HEADER', offset: 36, remaining: 2 });
  });

  it('accepts a short run of zero padding at the tail as legal', () => {
    const survey = surveyMintTlv(Buffer.concat([delegate, Buffer.alloc(3, 0)]));

    expect(survey.wellFormed).toBe(true);
    expect(survey.presentIds).toEqual([12]);
  });

  // --- bookkeeping --------------------------------------------------------

  it('keeps uninitialized entries in the walk but out of the present set', () => {
    const survey = surveyMintTlv(Buffer.concat([header(0, 0), delegate]));

    expect(survey.rawIds).toEqual([0, 12]);
    expect(survey.presentIds).toEqual([12]);
    expect(survey.entries).toHaveLength(2);
  });

  it('flags a duplicate id, because the getters would read different bytes than the walk', () => {
    const survey = surveyMintTlv(Buffer.concat([delegate, entry(12, Buffer.alloc(32, 1))]));

    expect(survey.duplicateIds).toEqual([12]);
    expect(survey.presentIds).toEqual([12]);
  });

  it('bounds-checks variable-length ids without imposing a fixed length', () => {
    const survey = surveyMintTlv(entry(19, Buffer.alloc(57, 3)));

    expect(survey.wellFormed).toBe(true);
    expect(survey.presentIds).toEqual([19]);
  });

  it('separates account-side ids from genuinely unknown ones', () => {
    const survey = surveyMintTlv(Buffer.concat([
      entry(7, Buffer.alloc(0)),
      entry(999, Buffer.alloc(4, 1)),
    ]));

    expect(survey.accountSideIds).toEqual([7]);
    expect(survey.unknownIds).toEqual([999]);
  });

  it('never throws, whatever the bytes are', () => {
    const cases = [
      Buffer.from([255, 255, 255, 255]),
      Buffer.from([1]),
      Buffer.from([0, 0, 0]),
      Buffer.alloc(200, 255),
      Buffer.concat([header(1, 108), Buffer.alloc(3)]),
    ];

    for (const bytes of cases) {
      expect(() => surveyMintTlv(bytes)).not.toThrow();
    }
  });

  it('exposes a shared empty survey for legacy mints that have no TLV region', () => {
    const survey = emptyTlvSurvey();

    expect(survey.wellFormed).toBe(true);
    expect(survey.entries).toEqual([]);
    expect(survey.decodeErrors).toEqual([]);
  });
});
