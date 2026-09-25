/**
 * Bin-array rent accounting and rent-aware range placement.
 *
 * Meteora charges two separate rents for a DLMM position, and only one comes
 * back. The position account itself is refundable on close. Bin arrays are
 * not: they are shared per-pool PDAs that are never closed, so whoever is
 * first to use a stretch of price bins pays for those arrays permanently, and
 * everyone afterwards uses them free.
 *
 * That makes the cost a trending-market tax rather than a flat fee. While
 * price oscillates inside territory the pool has already traded, a rebalancing
 * strategy re-ranges for nothing; when it chases price into virgin bins it
 * burns rent that never returns: which is exactly when the strategy is
 * already losing to the trend.
 *
 * Two levers follow, and both live here:
 *   - Alignment. A range exactly as wide as one array touches a single array
 *     when it starts on a boundary and two when it does not, so aligning can
 *     halve the sunk cost even in completely virgin territory.
 *   - Reuse. Shifting a range by a few bins to land on arrays that already
 *     exist can drop the cost to zero.
 *
 * Both trade price placement for rent, so the caller owns the drift budget and
 * the direction it may drift. This module never picks that trade-off; it
 * reports what each placement costs and honours the budget it is given.
 */

/** Bins per bin array. Mirrors MAX_BIN_ARRAY_SIZE in @meteora-ag/dlmm. */
export const BINS_PER_BIN_ARRAY = 70;

/** Non-refundable. Mirrors BIN_ARRAY_FEE_BN (0.07143744 SOL). */
export const BIN_ARRAY_RENT_LAMPORTS = 71_437_440;

/** Refundable on close. Mirrors POSITION_FEE_BN (0.05740608 SOL). */
export const POSITION_RENT_LAMPORTS = 57_406_080;

/** Which side of the ideal placement a range may be moved to save rent. */
export type RangeDriftDirection = 'BOTH' | 'UP' | 'DOWN';

export type RangeRentCost = {
  /** Every array the range touches, ascending. */
  arrayIndices: number[];
  /** The subset that does not exist yet and must be paid for. */
  newArrayIndices: number[];
  /** Permanently unrecoverable. */
  sunkRentLamports: number;
  /** Returned when the position is closed. */
  refundableRentLamports: number;
};

export type RentAwareRangeInput = {
  /** Where the strategy would put the range if rent were free. */
  idealLowerBinId: number;
  widthBins: number;
  /** Arrays already initialised in this pool. Order and duplicates ignored. */
  existingBinArrayIndices: readonly number[];
  /** How many bins the range may move to save rent. Zero disables shifting. */
  maxDriftBins: number;
  /** Defaults to BOTH. */
  driftDirection?: RangeDriftDirection;
};

export type RentAwareRange = RangeRentCost & {
  lowerBinId: number;
  upperBinId: number;
  /** Absolute distance moved from the ideal placement. */
  driftBins: number;
  /** What the ideal placement would have cost. */
  idealSunkRentLamports: number;
  /** idealSunkRentLamports minus sunkRentLamports. Never negative. */
  sunkRentSavedLamports: number;
};

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} must be a safe integer`);
}

/**
 * Floor division, so bin -1 belongs to array -1 and bin -71 to array -2.
 * Truncating toward zero would put bins 0 and -1 in the same array and
 * undercount the rent for any range crossing zero.
 */
export function binArrayIndexForBin(binId: number): number {
  assertSafeInteger(binId, 'bin id');
  return Math.floor(binId / BINS_PER_BIN_ARRAY);
}

export function binArrayIndicesForRange(lowerBinId: number, upperBinId: number): number[] {
  assertSafeInteger(lowerBinId, 'lower bin id');
  assertSafeInteger(upperBinId, 'upper bin id');
  if (upperBinId < lowerBinId) throw new Error('upper bin id must not be below lower bin id');
  const first = binArrayIndexForBin(lowerBinId);
  const last = binArrayIndexForBin(upperBinId);
  const indices: number[] = [];
  for (let index = first; index <= last; index += 1) indices.push(index);
  return indices;
}

function normalizeExisting(existingBinArrayIndices: readonly number[]): Set<number> {
  if (!Array.isArray(existingBinArrayIndices)) {
    throw new Error('existing bin array indices must be an array');
  }
  const existing = new Set<number>();
  for (const index of existingBinArrayIndices) {
    assertSafeInteger(index, 'existing bin array index');
    existing.add(index);
  }
  return existing;
}

export function rangeRentCost(
  lowerBinId: number,
  upperBinId: number,
  existingBinArrayIndices: readonly number[],
): RangeRentCost {
  const existing = normalizeExisting(existingBinArrayIndices);
  const arrayIndices = binArrayIndicesForRange(lowerBinId, upperBinId);
  const newArrayIndices = arrayIndices.filter((index) => !existing.has(index));
  return {
    arrayIndices,
    newArrayIndices,
    sunkRentLamports: newArrayIndices.length * BIN_ARRAY_RENT_LAMPORTS,
    refundableRentLamports: POSITION_RENT_LAMPORTS,
  };
}

function driftBounds(
  maxDriftBins: number,
  driftDirection: RangeDriftDirection,
): { first: number; last: number } {
  switch (driftDirection) {
    case 'UP':
      return { first: 0, last: maxDriftBins };
    case 'DOWN':
      return { first: -maxDriftBins, last: 0 };
    case 'BOTH':
      return { first: -maxDriftBins, last: maxDriftBins };
    default: {
      const unreachable: never = driftDirection;
      throw new Error(`unsupported drift direction: ${String(unreachable)}`);
    }
  }
}

/**
 * Choose the cheapest placement within the caller's drift budget.
 *
 * Candidates are ranked by how many arrays they would have to create, then by
 * how far they move from the ideal, then by shifting down before up so the
 * result is deterministic. The ideal placement's cost is always reported
 * alongside, so a caller can see what the drift actually bought.
 */
export function selectRentAwareRange(input: RentAwareRangeInput): RentAwareRange {
  const {
    idealLowerBinId,
    widthBins,
    existingBinArrayIndices,
    maxDriftBins,
    driftDirection = 'BOTH',
  } = input;

  assertSafeInteger(idealLowerBinId, 'ideal lower bin id');
  assertSafeInteger(widthBins, 'width in bins');
  assertSafeInteger(maxDriftBins, 'max drift in bins');
  if (widthBins <= 0) throw new Error('width in bins must be positive');
  if (maxDriftBins < 0) throw new Error('max drift in bins must not be negative');
  const existing = normalizeExisting(existingBinArrayIndices);

  const costAt = (lowerBinId: number): RangeRentCost =>
    rangeRentCost(lowerBinId, lowerBinId + widthBins - 1, [...existing]);

  const idealCost = costAt(idealLowerBinId);
  const { first, last } = driftBounds(maxDriftBins, driftDirection);

  let bestShift = 0;
  let bestCost = idealCost;
  for (let shift = first; shift <= last; shift += 1) {
    const cost = costAt(idealLowerBinId + shift);
    const better = cost.newArrayIndices.length < bestCost.newArrayIndices.length ||
      (cost.newArrayIndices.length === bestCost.newArrayIndices.length &&
        Math.abs(shift) < Math.abs(bestShift));
    if (better) {
      bestShift = shift;
      bestCost = cost;
    }
  }

  const lowerBinId = idealLowerBinId + bestShift;
  return {
    ...bestCost,
    lowerBinId,
    upperBinId: lowerBinId + widthBins - 1,
    driftBins: Math.abs(bestShift),
    idealSunkRentLamports: idealCost.sunkRentLamports,
    sunkRentSavedLamports: Math.max(0, idealCost.sunkRentLamports - bestCost.sunkRentLamports),
  };
}
