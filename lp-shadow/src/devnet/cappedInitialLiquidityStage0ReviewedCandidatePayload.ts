/**
 * Canonical, JSON-safe storage codec for a server-produced Stage 0 reviewed
 * candidate. It carries no authorization itself: the candidate ledger binds
 * its digest and immutable reviewed scope before an approval can be issued.
 *
 * Bigints appear throughout the Stage 0 plan/review contract, while JSON does
 * not support them. This codec uses one reserved tagged-object representation
 * and canonical key ordering so the persisted bytes have a stable SHA-256.
 */

import { createHash } from 'node:crypto';
import type { CappedInitialLiquidityStage0ApprovalPreparationInput } from './cappedInitialLiquidityStage0ApprovalPreparation.js';

const BIGINT_TAG = '$stage0CandidateBigInt';
const DECIMAL_BIGINT = /^-?(?:0|[1-9][0-9]*)$/;
const FORBIDDEN_KEYS = new Set([BIGINT_TAG, '__proto__', 'constructor', 'prototype']);

type EncodedValue =
  | null
  | boolean
  | string
  | number
  | readonly EncodedValue[]
  | { readonly [key: string]: EncodedValue };

type UnknownRecord = Record<string, unknown>;

function plainRecord(value: unknown): UnknownRecord | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return null;
  return value as UnknownRecord;
}

function ownDataKeys(record: UnknownRecord): string[] | null {
  const keys = Reflect.ownKeys(record);
  if (keys.some((key) => typeof key !== 'string')) return null;
  const names = keys as string[];
  if (names.some((key) => FORBIDDEN_KEYS.has(key))) return null;
  for (const key of names) {
    const descriptor = Object.getOwnPropertyDescriptor(record, key);
    if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) return null;
  }
  return [...names].sort();
}

// `null` is a normal value in the reviewed plan/facts contract (for example
// an optional freeze authority or unknown USD price), so rejection must use a
// distinct sentinel. `undefined` cannot be represented by this codec.
function encode(value: unknown, seen: WeakSet<object>): EncodedValue | undefined {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'bigint') return Object.freeze({ [BIGINT_TAG]: value.toString() });
  if (Array.isArray(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const encoded: EncodedValue[] = [];
    for (const item of value) {
      const nested = encode(item, seen);
      if (nested === undefined) {
        seen.delete(value);
        return undefined;
      }
      encoded.push(nested);
    }
    seen.delete(value);
    return Object.freeze(encoded);
  }
  const record = plainRecord(value);
  if (record === null || seen.has(record)) return undefined;
  const keys = ownDataKeys(record);
  if (keys === null) return undefined;
  seen.add(record);
  const encoded: Record<string, EncodedValue> = Object.create(null) as Record<string, EncodedValue>;
  for (const key of keys) {
    const nested = encode(record[key], seen);
    if (nested === undefined) {
      seen.delete(record);
      return undefined;
    }
    encoded[key] = nested;
  }
  seen.delete(record);
  return Object.freeze(encoded);
}

function decode(value: unknown): unknown | undefined {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (!Array.isArray(value) && typeof value !== 'object') return undefined;
  if (Array.isArray(value)) {
    const decoded: unknown[] = [];
    for (const item of value) {
      const nested = decode(item);
      if (nested === undefined) return undefined;
      decoded.push(nested);
    }
    return decoded;
  }
  const record = plainRecord(value);
  if (record === null) return undefined;
  // The bigint wrapper deliberately uses a reserved field name. Recognize its
  // exact one-key shape before applying the ordinary-object reserved-key ban.
  // (The input reached this point through JSON.parse, but retain descriptor
  // checks so this helper stays defensive if it is reused.)
  const rawKeys = Reflect.ownKeys(record);
  if (rawKeys.length === 1 && rawKeys[0] === BIGINT_TAG) {
    const descriptor = Object.getOwnPropertyDescriptor(record, BIGINT_TAG);
    const decimal = descriptor !== undefined && descriptor.enumerable && 'value' in descriptor
      ? descriptor.value
      : undefined;
    return typeof decimal === 'string' && DECIMAL_BIGINT.test(decimal) ? BigInt(decimal) : undefined;
  }
  const keys = ownDataKeys(record);
  if (keys === null) return undefined;
  const decoded: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    const nested = decode(record[key]);
    if (nested === undefined) return undefined;
    decoded[key] = nested;
  }
  return decoded;
}

/**
 * Produce canonical persisted bytes. This accepts only plain JSON-like data
 * plus bigints; functions, dates, byte arrays, getters, cycles, non-finite
 * numbers, and reserved/tag-colliding field names are rejected.
 */
export function serializeCappedInitialLiquidityStage0ReviewedCandidateInput(
  input: CappedInitialLiquidityStage0ApprovalPreparationInput | unknown,
): string | null {
  const encoded = encode(input, new WeakSet<object>());
  return encoded === undefined ? null : JSON.stringify(encoded);
}

/** SHA-256 over the exact canonical candidate-input serialization. */
export function digestCappedInitialLiquidityStage0ReviewedCandidateInput(
  input: CappedInitialLiquidityStage0ApprovalPreparationInput | unknown,
): string | null {
  const serialized = serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);
  return serialized === null ? null : digestCappedInitialLiquidityStage0ReviewedCandidateSerialization(serialized);
}

/**
 * Hash one already-canonical candidate serialization. Persistence callers use
 * this with the exact bytes they insert, avoiding a second read of a mutable
 * caller object between review preparation and durable storage.
 */
export function digestCappedInitialLiquidityStage0ReviewedCandidateSerialization(
  serialized: string,
): string | null {
  return typeof serialized === 'string' && serialized.length > 0
    ? `sha256:${createHash('sha256').update(serialized).digest('hex')}`
    : null;
}

/**
 * Restore the candidate-input object for server-side re-preparation. The
 * caller must still pass it through the Stage 0 preparation gate; this codec
 * deliberately does not assert that an arbitrary decoded object is reviewed.
 */
export function deserializeCappedInitialLiquidityStage0ReviewedCandidateInput(
  serialized: string,
): CappedInitialLiquidityStage0ApprovalPreparationInput | null {
  if (typeof serialized !== 'string' || serialized.length === 0) return null;
  try {
    const decoded = decode(JSON.parse(serialized));
    if (decoded === undefined) return null;
    const root = plainRecord(decoded);
    if (root === null) return null;
    const keys = Object.keys(root).sort();
    if (
      keys.length !== 3 ||
      keys[0] !== 'observed' ||
      keys[1] !== 'plan' ||
      keys[2] !== 'priorReview'
    ) {
      return null;
    }
    return root as unknown as CappedInitialLiquidityStage0ApprovalPreparationInput;
  } catch {
    return null;
  }
}
