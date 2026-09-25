/**
 * Thin, injected pre-sign readiness facade for capped Devnet Stage 0.
 *
 * The exact original-approved-message checks live in the reusable
 * ApprovedMessageRevalidation component so a future server-only assessment
 * worker can prove the same scope before any run-readiness receipt exists.
 * This facade remains deliberately free of persistence, custody, signing,
 * transaction submission, and state-change capabilities.
 */

import {
  createCappedInitialLiquidityStage0ApprovedMessageRevalidation,
  isCappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort,
  type CappedInitialLiquidityStage0ApprovedMessageRevalidationResult,
  type CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort,
  type CappedInitialLiquidityStage0PreSignReadinessBlocker,
  type CappedInitialLiquidityStage0TrustedPreSignWork,
} from './cappedInitialLiquidityStage0ApprovedMessageRevalidation.js';

export type {
  CappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort,
  CappedInitialLiquidityStage0ApprovedMessageRevalidationProof,
  CappedInitialLiquidityStage0ApprovedMessageRevalidationResult,
  CappedInitialLiquidityStage0IssuedCandidate,
  CappedInitialLiquidityStage0PendingApproval,
  CappedInitialLiquidityStage0PreSignAccountAllocation,
  CappedInitialLiquidityStage0PreSignDurableContext,
  CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort,
  CappedInitialLiquidityStage0PreSignReadinessBlocker,
  CappedInitialLiquidityStage0PreSignRentAccount,
  CappedInitialLiquidityStage0TrustedApprovedMessageWork,
  CappedInitialLiquidityStage0TrustedPreSignWork,
} from './cappedInitialLiquidityStage0ApprovedMessageRevalidation.js';

/**
 * The no-argument source is server-owned. A Telegram, HTTP, or callback
 * caller cannot substitute any field in this exact candidate/approval scope.
 */
export type CappedInitialLiquidityStage0TrustedPreSignWorkSource = Readonly<{
  loadTrustedStage0PreSignWork(): Promise<CappedInitialLiquidityStage0TrustedPreSignWork | null>;
}>;

/**
 * READY is only a sanitized precondition report for a future isolated worker.
 * No field here is an authority, a signing request, a message, an approval
 * identifier, or a transaction.
 */
export type CappedInitialLiquidityStage0PreSignReadinessReport = Readonly<{
  status: 'READY_FOR_FUTURE_SIGNER' | 'BLOCKED';
  executionAuthorization: 'NOT_GRANTED';
  signingAuthorization: 'NOT_GRANTED';
  broadcastAuthorization: 'NOT_GRANTED';
  blockers: readonly CappedInitialLiquidityStage0PreSignReadinessBlocker[];
}>;

export type CappedInitialLiquidityStage0PreSignReadiness = Readonly<{
  assessTrustedPreSignReadiness(): Promise<CappedInitialLiquidityStage0PreSignReadinessReport>;
}>;

type UnknownRecord = Record<string, unknown>;

function isPlainDataRecord(value: unknown): value is UnknownRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  return Reflect.ownKeys(value).every((key) => {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor !== undefined && descriptor.enumerable && 'value' in descriptor;
  });
}

function frozenBlocker(
  code: CappedInitialLiquidityStage0PreSignReadinessBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0PreSignReadinessBlocker {
  return Object.freeze({ code, message });
}

function report(
  blockers: readonly CappedInitialLiquidityStage0PreSignReadinessBlocker[],
): CappedInitialLiquidityStage0PreSignReadinessReport {
  return Object.freeze({
    status: blockers.length === 0 ? 'READY_FOR_FUTURE_SIGNER' : 'BLOCKED',
    executionAuthorization: 'NOT_GRANTED',
    signingAuthorization: 'NOT_GRANTED',
    broadcastAuthorization: 'NOT_GRANTED',
    blockers: Object.freeze([...blockers]),
  });
}

function blocked(
  code: CappedInitialLiquidityStage0PreSignReadinessBlocker['code'],
  message: string,
): CappedInitialLiquidityStage0PreSignReadinessReport {
  return report([frozenBlocker(code, message)]);
}

function isTrustedWorkSource(
  value: unknown,
): value is CappedInitialLiquidityStage0TrustedPreSignWorkSource {
  return isPlainDataRecord(value) && typeof value.loadTrustedStage0PreSignWork === 'function';
}

function reportFromRevalidation(
  result: CappedInitialLiquidityStage0ApprovedMessageRevalidationResult,
): CappedInitialLiquidityStage0PreSignReadinessReport {
  return result.status === 'READY' &&
    result.executionAuthorization === 'NOT_GRANTED' &&
    result.signingAuthorization === 'NOT_GRANTED' &&
    result.broadcastAuthorization === 'NOT_GRANTED' &&
    result.proofDigest !== null &&
    result.revalidatedAtUnixMs !== null &&
    result.blockers.length === 0
    ? report([])
    : result.blockers.length > 0
      ? report(result.blockers)
      : blocked('TRUSTED_WORK_INVALID', 'The trusted Stage 0 work did not produce complete revalidation evidence.');
}

/**
 * Construct the final no-argument readiness boundary. The source and port are
 * validated before any read occurs; the reusable revalidator then preserves
 * the exact original-message checks while this facade discards its evidence.
 */
export function createCappedInitialLiquidityStage0PreSignReadiness(
  source: CappedInitialLiquidityStage0TrustedPreSignWorkSource | unknown,
  revalidation: CappedInitialLiquidityStage0PreSignReadOnlyRevalidationPort | unknown,
): CappedInitialLiquidityStage0PreSignReadiness {
  return Object.freeze({
    async assessTrustedPreSignReadiness() {
      if (!isTrustedWorkSource(source)) {
        return blocked('WORK_SOURCE_INVALID', 'Stage 0 pre-sign readiness requires the trusted no-argument work source.');
      }
      if (!isCappedInitialLiquidityStage0ApprovedMessageReadOnlyRevalidationPort(revalidation)) {
        return blocked('REVALIDATION_PORT_INVALID', 'Stage 0 pre-sign readiness requires the complete read-only revalidation port.');
      }

      let sourceValue: CappedInitialLiquidityStage0TrustedPreSignWork | null;
      try {
        sourceValue = await source.loadTrustedStage0PreSignWork();
      } catch {
        return blocked('TRUSTED_WORK_UNAVAILABLE', 'The trusted Stage 0 pre-sign work is unavailable.');
      }
      if (sourceValue === null) {
        return blocked('TRUSTED_WORK_UNAVAILABLE', 'The trusted Stage 0 pre-sign work is unavailable.');
      }

      const revalidator = createCappedInitialLiquidityStage0ApprovedMessageRevalidation(
        sourceValue,
        revalidation,
      );
      let result: CappedInitialLiquidityStage0ApprovedMessageRevalidationResult;
      try {
        result = await revalidator.revalidateTrustedApprovedMessage();
      } catch {
        return blocked('TRUSTED_WORK_INVALID', 'The trusted Stage 0 pre-sign work could not be revalidated.');
      }
      return reportFromRevalidation(result);
    },
  });
}
