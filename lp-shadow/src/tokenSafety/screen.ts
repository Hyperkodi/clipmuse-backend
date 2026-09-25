/**
 * Public entry point for token-mint safety screening.
 *
 * The judgement itself lives in ./evaluate.ts; this module exists so callers
 * keep importing one stable name while the evaluator is free to grow.
 *
 * The signature takes a mode rather than a bare founder address. v1's
 * screenTokenMint(facts, founderAddress) could only express "I launched this
 * token" -- it compared the freeze authority against a founder. Pointed at a
 * token the user merely holds, that comparison is meaningless, which is why
 * the third-party path was never wired up at all.
 */

export {
  TOKEN_SAFETY_MAX_FIXED_TRANSFER_FEE_BPS,
  evaluateTokenMintSafety as screenTokenMint,
  type TokenSafetyAcknowledgement,
  type TokenSafetyRefusal,
  type TokenSafetyRefusalCategory,
  type TokenSafetyResult,
  type TokenSafetyScreenContext,
  type TokenSafetyWarning,
} from './evaluate.js';

export {
  TOKEN_MINT_SAFETY_FACTS_VERSION,
  normalizeAuthority,
  type ExtensionLiveness,
  type MintExtensionEvidence,
  type TokenMintSafetyFacts,
} from './facts.js';
