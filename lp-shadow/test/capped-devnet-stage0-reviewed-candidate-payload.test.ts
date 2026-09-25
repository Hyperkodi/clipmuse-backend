import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  deserializeCappedInitialLiquidityStage0ReviewedCandidateInput,
  digestCappedInitialLiquidityStage0ReviewedCandidateInput,
  serializeCappedInitialLiquidityStage0ReviewedCandidateInput,
} from '../src/devnet/cappedInitialLiquidityStage0ReviewedCandidatePayload.js';

function candidateInput(): Record<string, unknown> {
  return {
    priorReview: {
      z: 9n,
      a: ['alpha', -7n],
    },
    plan: {
      object: { beta: true, alpha: 3n },
      cap: 42n,
    },
    observed: {
      nested: { tiny: 0n },
      active: false,
    },
  };
}

function sameCandidateWithDifferentInsertionOrder(): Record<string, unknown> {
  return {
    observed: {
      active: false,
      nested: { tiny: 0n },
    },
    plan: {
      cap: 42n,
      object: { alpha: 3n, beta: true },
    },
    priorReview: {
      a: ['alpha', -7n],
      z: 9n,
    },
  };
}

function candidateWithPlan(plan: unknown): Record<string, unknown> {
  return { observed: {}, plan, priorReview: {} };
}

function recordWithOwnDataProperty(key: string, value: unknown): Record<string, unknown> {
  const record = Object.create(null) as Record<string, unknown>;
  Object.defineProperty(record, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
  return record;
}

describe('capped Devnet Stage 0 reviewed-candidate payload codec', () => {
  it('canonicalizes bigint-bearing candidate input and produces a stable digest', () => {
    const input = candidateInput();
    const reordered = sameCandidateWithDifferentInsertionOrder();
    const serialized = serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);

    expect(serialized).toBe(
      '{"observed":{"active":false,"nested":{"tiny":{"$stage0CandidateBigInt":"0"}}},"plan":{"cap":{"$stage0CandidateBigInt":"42"},"object":{"alpha":{"$stage0CandidateBigInt":"3"},"beta":true}},"priorReview":{"a":["alpha",{"$stage0CandidateBigInt":"-7"}],"z":{"$stage0CandidateBigInt":"9"}}}',
    );
    expect(serializeCappedInitialLiquidityStage0ReviewedCandidateInput(reordered)).toBe(serialized);

    const expectedDigest = `sha256:${createHash('sha256').update(serialized ?? '').digest('hex')}`;
    expect(digestCappedInitialLiquidityStage0ReviewedCandidateInput(input)).toBe(expectedDigest);
    expect(digestCappedInitialLiquidityStage0ReviewedCandidateInput(reordered)).toBe(expectedDigest);
  });

  it('restores valid tagged bigint values from canonical candidate JSON', () => {
    const input = candidateInput();
    const serialized = serializeCappedInitialLiquidityStage0ReviewedCandidateInput(input);
    if (serialized === null) throw new Error('expected serializable candidate input');

    expect(deserializeCappedInitialLiquidityStage0ReviewedCandidateInput(serialized)).toEqual(input);
  });

  it('rejects reserved-key collisions before candidate input can be serialized', () => {
    const reservedTag = { $stage0CandidateBigInt: '42' };
    const ownProto = recordWithOwnDataProperty('__proto__', { polluted: true });

    for (const plan of [
      reservedTag,
      { constructor: 'reserved' },
      { prototype: 'reserved' },
      ownProto,
    ]) {
      const candidate = candidateWithPlan(plan);
      expect(serializeCappedInitialLiquidityStage0ReviewedCandidateInput(candidate)).toBeNull();
      expect(digestCappedInitialLiquidityStage0ReviewedCandidateInput(candidate)).toBeNull();
    }
  });

  it('rejects malformed bigint tags and reserved keys during deserialization', () => {
    const malformedPayloads = [
      '{"observed":{},"plan":{"amount":{"$stage0CandidateBigInt":"01"}},"priorReview":{}}',
      '{"observed":{},"plan":{"amount":{"$stage0CandidateBigInt":"1.5"}},"priorReview":{}}',
      '{"observed":{},"plan":{"amount":{"$stage0CandidateBigInt":1}},"priorReview":{}}',
      '{"observed":{},"plan":{"amount":{"$stage0CandidateBigInt":"1","extra":true}},"priorReview":{}}',
      '{"observed":{},"plan":{"__proto__":{"polluted":true}},"priorReview":{}}',
      '{"observed":{},"plan":{"constructor":"reserved"},"priorReview":{}}',
      '{"observed":{},"plan":{"prototype":"reserved"},"priorReview":{}}',
    ];

    for (const serialized of malformedPayloads) {
      expect(deserializeCappedInitialLiquidityStage0ReviewedCandidateInput(serialized)).toBeNull();
    }
  });
});
