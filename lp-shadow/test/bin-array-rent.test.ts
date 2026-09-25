import { describe, expect, it } from 'vitest';
import {
  BINS_PER_BIN_ARRAY,
  BIN_ARRAY_RENT_LAMPORTS,
  POSITION_RENT_LAMPORTS,
  binArrayIndexForBin,
  binArrayIndicesForRange,
  rangeRentCost,
  selectRentAwareRange,
} from '../src/binArrayRent.js';

describe('bin array geometry', () => {
  it('maps bin ids to arrays by floor division, matching the SDK', () => {
    // Verified against @meteora-ag/dlmm binIdToBinArrayIndex.
    expect(binArrayIndexForBin(0)).toBe(0);
    expect(binArrayIndexForBin(69)).toBe(0);
    expect(binArrayIndexForBin(70)).toBe(1);
    expect(binArrayIndexForBin(139)).toBe(1);
    expect(binArrayIndexForBin(140)).toBe(2);
  });

  it('floors negative bin ids toward negative infinity, not toward zero', () => {
    expect(binArrayIndexForBin(-1)).toBe(-1);
    expect(binArrayIndexForBin(-70)).toBe(-1);
    expect(binArrayIndexForBin(-71)).toBe(-2);
    expect(binArrayIndexForBin(-140)).toBe(-2);
  });

  it('lists every array a range touches, inclusive', () => {
    expect(binArrayIndicesForRange(69, 138)).toEqual([0, 1]);
    expect(binArrayIndicesForRange(70, 139)).toEqual([1]);
    expect(binArrayIndicesForRange(0, 209)).toEqual([0, 1, 2]);
    expect(binArrayIndicesForRange(-71, 0)).toEqual([-2, -1, 0]);
  });

  it('rejects an inverted or non-integer range', () => {
    expect(() => binArrayIndicesForRange(10, 9)).toThrow();
    expect(() => binArrayIndicesForRange(1.5, 9)).toThrow();
  });
});

describe('range rent cost', () => {
  it('charges only for arrays that do not exist yet', () => {
    const cost = rangeRentCost(69, 138, [1]);

    expect(cost.arrayIndices).toEqual([0, 1]);
    expect(cost.newArrayIndices).toEqual([0]);
    expect(cost.sunkRentLamports).toBe(BIN_ARRAY_RENT_LAMPORTS);
    expect(cost.refundableRentLamports).toBe(POSITION_RENT_LAMPORTS);
  });

  it('charges nothing sunk when every array already exists', () => {
    const cost = rangeRentCost(70, 139, [1]);

    expect(cost.newArrayIndices).toEqual([]);
    expect(cost.sunkRentLamports).toBe(0);
  });

  it('charges each missing array once', () => {
    const cost = rangeRentCost(0, 209, []);

    expect(cost.newArrayIndices).toEqual([0, 1, 2]);
    expect(cost.sunkRentLamports).toBe(3 * BIN_ARRAY_RENT_LAMPORTS);
  });

  it('ignores duplicate entries in the existing-array set', () => {
    const cost = rangeRentCost(69, 138, [1, 1, 1]);

    expect(cost.newArrayIndices).toEqual([0]);
  });
});

describe('rent-aware range selection', () => {
  const width = BINS_PER_BIN_ARRAY;

  it('keeps the ideal placement when it needs no new arrays', () => {
    const chosen = selectRentAwareRange({
      idealLowerBinId: 70,
      widthBins: width,
      existingBinArrayIndices: [1],
      maxDriftBins: 10,
    });

    expect(chosen.lowerBinId).toBe(70);
    expect(chosen.driftBins).toBe(0);
    expect(chosen.sunkRentLamports).toBe(0);
    expect(chosen.sunkRentSavedLamports).toBe(0);
  });

  it('shifts to land inside an existing array rather than initialise a new one', () => {
    // 69..138 straddles arrays 0 and 1; shifting up one bin fits entirely in array 1.
    const chosen = selectRentAwareRange({
      idealLowerBinId: 69,
      widthBins: width,
      existingBinArrayIndices: [1],
      maxDriftBins: 10,
    });

    expect(chosen.lowerBinId).toBe(70);
    expect(chosen.upperBinId).toBe(139);
    expect(chosen.driftBins).toBe(1);
    expect(chosen.newArrayIndices).toEqual([]);
    expect(chosen.sunkRentLamports).toBe(0);
    expect(chosen.idealSunkRentLamports).toBe(BIN_ARRAY_RENT_LAMPORTS);
    expect(chosen.sunkRentSavedLamports).toBe(BIN_ARRAY_RENT_LAMPORTS);
  });

  it('halves the rent of a full-width position by aligning to an array boundary', () => {
    // A 70-bin range aligned to a boundary touches one array; misaligned, two.
    // This holds even in virgin territory where nothing exists yet.
    const chosen = selectRentAwareRange({
      idealLowerBinId: 69,
      widthBins: width,
      existingBinArrayIndices: [],
      maxDriftBins: 10,
    });

    expect(chosen.lowerBinId).toBe(70);
    expect(chosen.newArrayIndices).toEqual([1]);
    expect(chosen.sunkRentLamports).toBe(BIN_ARRAY_RENT_LAMPORTS);
    expect(chosen.idealSunkRentLamports).toBe(2 * BIN_ARRAY_RENT_LAMPORTS);
    expect(chosen.sunkRentSavedLamports).toBe(BIN_ARRAY_RENT_LAMPORTS);
  });

  it('reports the full honest cost when the drift budget is zero', () => {
    const chosen = selectRentAwareRange({
      idealLowerBinId: 69,
      widthBins: width,
      existingBinArrayIndices: [],
      maxDriftBins: 0,
    });

    expect(chosen.lowerBinId).toBe(69);
    expect(chosen.driftBins).toBe(0);
    expect(chosen.sunkRentLamports).toBe(2 * BIN_ARRAY_RENT_LAMPORTS);
    expect(chosen.sunkRentSavedLamports).toBe(0);
  });

  it('will not shift further than the drift budget allows', () => {
    // Every placement within +/-2 of 65 still straddles arrays 0 and 1.
    const chosen = selectRentAwareRange({
      idealLowerBinId: 65,
      widthBins: width,
      existingBinArrayIndices: [1],
      maxDriftBins: 2,
    });

    expect(chosen.driftBins).toBe(0);
    expect(chosen.lowerBinId).toBe(65);
    expect(chosen.sunkRentLamports).toBe(BIN_ARRAY_RENT_LAMPORTS);
  });

  it('shifts down to a free array when drift is restricted downward', () => {
    const chosen = selectRentAwareRange({
      idealLowerBinId: 5,
      widthBins: width,
      existingBinArrayIndices: [0],
      maxDriftBins: 10,
      driftDirection: 'DOWN',
    });

    expect(chosen.lowerBinId).toBe(0);
    expect(chosen.driftBins).toBe(5);
    expect(chosen.sunkRentLamports).toBe(0);
  });

  it('cannot reach that free array when drift is restricted upward', () => {
    const chosen = selectRentAwareRange({
      idealLowerBinId: 5,
      widthBins: width,
      existingBinArrayIndices: [0],
      maxDriftBins: 10,
      driftDirection: 'UP',
    });

    expect(chosen.lowerBinId).toBe(5);
    expect(chosen.driftBins).toBe(0);
    expect(chosen.sunkRentLamports).toBe(BIN_ARRAY_RENT_LAMPORTS);
  });

  it('prefers the smallest drift among equally cheap placements', () => {
    const chosen = selectRentAwareRange({
      idealLowerBinId: 70,
      widthBins: 69,
      existingBinArrayIndices: [1],
      maxDriftBins: 5,
    });

    expect(chosen.driftBins).toBe(0);
    expect(chosen.sunkRentLamports).toBe(0);
  });

  it('reports the arrays the chosen range will have to create', () => {
    const chosen = selectRentAwareRange({
      idealLowerBinId: 0,
      widthBins: 210,
      existingBinArrayIndices: [1],
      maxDriftBins: 0,
    });

    expect(chosen.arrayIndices).toEqual([0, 1, 2]);
    expect(chosen.newArrayIndices).toEqual([0, 2]);
    expect(chosen.sunkRentLamports).toBe(2 * BIN_ARRAY_RENT_LAMPORTS);
  });

  it('rejects invalid selection input', () => {
    const base = {
      idealLowerBinId: 0,
      widthBins: width,
      existingBinArrayIndices: [] as number[],
      maxDriftBins: 0,
    };

    expect(() => selectRentAwareRange({ ...base, widthBins: 0 })).toThrow();
    expect(() => selectRentAwareRange({ ...base, widthBins: -1 })).toThrow();
    expect(() => selectRentAwareRange({ ...base, maxDriftBins: -1 })).toThrow();
    expect(() => selectRentAwareRange({ ...base, idealLowerBinId: 1.5 })).toThrow();
    expect(() => selectRentAwareRange({ ...base, existingBinArrayIndices: [1.5] })).toThrow();
  });
});
